"""Publish each opted-in device's effective plan as a native Home Assistant ``schedule`` (#95).

Weekly Planner stays the only editable source of times. The publisher writes a YAML package owned by
Weekly Planner (``<config>/packages/weekly_planner_schedules.yaml``), then calls ``schedule.reload`` in
system context. Rules (docs/SPEC.md, "Publication de plannings natifs"):

* the file is written atomically (temporary file + rename), only when its content changes, and only
  when it is ours (header marker); a symbolic link or a foreign file at that path is never touched;
* requests are coalesced (``COALESCE_S``); the snapshot is taken on the event loop (with yields), the
  resolver, codec, rendering, fingerprints and file IO run in the executor;
* each device keeps a semantic SHA-256 fingerprint and a revision (``actions: "rev-<n>"``, the IHP refresh
  marker); a revision is reserved (persisted) after the write and before the reload, so a failed reload
  never lets a different content reuse it, while an identical retry stays possible;
* a generation is rejected when a newer request arrived while it was computed, or once the publisher
  stopped: a stale generation never overwrites a newer one;
* unload publishes empty schedules (IHP restores its setpoint); removal deletes the file and reloads.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import tempfile
from collections.abc import Callable, Mapping
from copy import deepcopy
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, tzinfo
from functools import partial
from pathlib import Path
from typing import TYPE_CHECKING, Any

import yaml
from homeassistant.core import CALLBACK_TYPE, Context, HomeAssistant, State, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.event import async_call_later
from homeassistant.setup import async_setup_component
from homeassistant.util import slugify

from . import package_notice
from .actions import call_for, resolve_action
from .conditions import condition_key
from .messages import message
from .native_codec import encode_native_schedule
from .publish_plan import build_device_plan
from .publish_types import DevicePlan
from .resolver import Holiday
from .timeline import SUN_EVENTS
from .validation import service_accepts

if TYPE_CHECKING:
    from .engine import PlannerEngine

_LOGGER = logging.getLogger(__name__)

PACKAGE_NAME = package_notice.PACKAGE_NAME
# First line of every file we write: the ownership marker. A file without it is never overwritten or removed.
HEADER = (
    "# weekly_planner: generated package, do not edit (changes are overwritten).\n"
    "# Edit these schedules in Weekly Planner; remove the publication there to delete them.\n"
)
ICON = "mdi:calendar-clock"
COALESCE_S = 2.0  # requests within this window give one generation
SCHEDULE = "schedule"
RUNTIME_KEY = "published"  # runtime store: entity_id -> {"rev": int, "fingerprint": str}
SLICE_S = 0.01  # the snapshot copy hands the loop back at least this often
BATCH = 25  # devices per executor job: the loop runs between jobs and a stale generation stops early
_LOADER = getattr(yaml, "CSafeLoader", yaml.SafeLoader)


class ForeignPackageError(Exception):
    """The package path is a symbolic link or a file Weekly Planner did not write."""


def package_path(hass: HomeAssistant) -> Path:
    return Path(hass.config.path("packages", f"{PACKAGE_NAME}.yaml"))


def object_id(entity_id: str) -> str:
    """Stable object id of the published schedule: ``climate.office`` -> ``weekly_climate_office``."""
    return f"weekly_{slugify(entity_id)}"


# ------------------------------------------------------------------ file IO (executor)

def read_package(path: Path) -> str | None:
    """Content of our package, None when absent; ForeignPackageError for a link or a foreign file."""
    if path.is_symlink():
        raise ForeignPackageError(str(path))
    try:
        text = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return None
    if not text.startswith(HEADER.splitlines()[0]):
        raise ForeignPackageError(str(path))
    return text


def write_package(path: Path, text: str) -> None:
    """Write atomically: a temporary file in the same folder, flushed, then renamed over the target."""
    if path.is_symlink():
        raise ForeignPackageError(str(path))
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(text)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
    except BaseException:
        Path(temporary).unlink(missing_ok=True)
        raise


def remove_package(path: Path) -> bool:
    """Delete our package (never a link or a foreign file); True when a file was removed."""
    try:
        read = read_package(path)
    except ForeignPackageError:
        _LOGGER.warning("%s was not written by Weekly Planner: left in place", path)
        return False
    if read is None:
        return False
    path.unlink()
    return True


def parse_entries(text: str | None) -> dict[str, dict]:
    """Schedules of our package (``schedule:`` mapping), {} when empty or unreadable."""
    if not text:
        return {}
    try:
        doc = json.loads("".join(line for line in text.splitlines(keepends=True) if not line.startswith("#")))
    except ValueError:
        try:  # a file edited by hand into ordinary YAML
            doc = yaml.load(text, Loader=_LOADER) or {}
        except yaml.YAMLError:
            return {}
    entries = doc.get(SCHEDULE) if isinstance(doc, dict) else None
    return {k: v for k, v in entries.items() if isinstance(v, dict)} if isinstance(entries, dict) else {}


def render(entries: Mapping[str, dict]) -> str:
    """Stable text: same entries, same bytes. JSON is valid YAML: written in C, 20x faster than a YAML dump
    of 200 devices, and indented so a person can still read it."""
    return HEADER + json.dumps({SCHEDULE: dict(entries)}, sort_keys=True, ensure_ascii=False, indent=1) + "\n"


def empty_entries(entries: Mapping[str, dict]) -> dict[str, dict]:
    """The same schedules with no block: their entities stay, always ``off``."""
    days = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
    return {key: {"name": entry.get("name", key), "icon": entry.get("icon", ICON), **{day: [] for day in days}}
            for key, entry in entries.items()}


# ------------------------------------------------------------------ generation (pure, executor)

@dataclass(frozen=True)
class Device:
    name: str
    include_rest: bool


@dataclass(frozen=True)
class Snapshot:
    """Every input of one generation, copied on the event loop: the executor reads nothing live."""

    now: datetime
    tz: tzinfo
    devices: Mapping[str, Device]
    programs: list[dict]
    labels: dict[str, dict]
    descriptions: dict | None
    vacation: bool
    profiles: dict[str, str]
    effective: dict[str, Any]
    holiday: Holiday
    skip_at: dict[str, datetime]
    suppressed: dict[str, tuple]
    states: dict[str, State | None]
    suns: dict[tuple[str, date], datetime | None]


@dataclass
class Generated:
    text: str
    revisions: dict[str, dict[str, Any]]
    errors: list[tuple[str, str]] = field(default_factory=list)
    parts: dict[str, dict | None] = field(default_factory=dict)


def fingerprint(name: str, days: Mapping[str, list]) -> str:
    """Semantic fingerprint of one published device (encoded with revision 0)."""
    raw = json.dumps({"name": name, "days": days}, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode()).hexdigest()


def _action_data(states: Mapping[str, State | None]) -> Callable[[str, dict], Mapping[str, object]]:
    def data(entity_id: str, action: dict) -> Mapping[str, object]:
        try:
            return call_for(entity_id, action, states.get).service_data()
        except HomeAssistantError:
            # An unreadable live source publishes no value for that field, never a stored fallback.
            sources = action.get("data_sources") or {}
            return {key: value for key, value in (action.get("data") or {}).items() if key not in sources}
    return data


def device_plan(snapshot: Snapshot, entity_id: str, cache: Any = None) -> DevicePlan:
    """Effective plan of one device from the snapshot (same resolver as the engine)."""
    def accepts(eid: str, action: dict) -> bool:
        if action.get("kind") != "service":
            return True
        return service_accepts(snapshot.descriptions, action.get("service", ""), action.get("target_entity_id", eid))

    effective = snapshot.effective
    programs = [p for p in snapshot.programs if any(e["entity_id"] == entity_id for e in p["entities"])]
    return build_device_plan(
        entity_id, programs, partial(resolve_action, labels=snapshot.labels, accepts=accepts),
        snapshot.now, snapshot.tz, lambda event, day: snapshot.suns.get((event, day)),
        lambda conds: all(effective.get(condition_key(c)) is True for c in conds),
        vacation=snapshot.vacation, active_profiles=snapshot.profiles, holiday=snapshot.holiday,
        skip_at=snapshot.skip_at, suppressed_segments=snapshot.suppressed,
        action_data=_action_data(snapshot.states), cache=cache,
    )


def plan_devices(snapshot: Snapshot, revisions: Mapping[str, Mapping[str, Any]], entity_ids: list[str],
                 cache: Any) -> Generated:
    """Entries of some devices (``text`` unused); an entry is None when its plan cannot be encoded."""
    parts: dict[str, dict | None] = {}
    new_revisions: dict[str, dict[str, Any]] = {}
    errors: list[tuple[str, str]] = []
    for entity_id in entity_ids:
        device = snapshot.devices[entity_id]
        stored = revisions.get(entity_id) or {}
        try:
            days = encode_native_schedule(device_plan(snapshot, entity_id, cache), timezone=snapshot.tz,
                                          include_rest=device.include_rest, revision=0)
        except ValueError as err:
            errors.append((entity_id, str(err)))
            parts[entity_id] = None
            if stored:
                new_revisions[entity_id] = dict(stored)
            continue
        print_ = fingerprint(device.name, days)
        revision = stored.get("rev", 0) + (stored.get("fingerprint") != print_)
        for blocks in days.values():
            for block in blocks:
                block["data"]["actions"] = f"rev-{revision}"  # fresh dicts: the codec shares nothing
        parts[entity_id] = {"name": device.name, "icon": ICON, **days}
        new_revisions[entity_id] = {"rev": revision, "fingerprint": print_}
    return Generated("", new_revisions, errors, parts)


def assemble(parts: Mapping[str, dict | None], current: str | None) -> str:
    """The package text; a device without a new entry keeps its entry of ``current`` (if any)."""
    previous: dict[str, dict] | None = None  # parsed only when a device needs its former entry
    entries: dict[str, dict] = {}
    for entity_id in sorted(parts):
        key = object_id(entity_id)
        if key in entries:  # two entity ids with the same slug: keep both, deterministically
            key = f"{key}_{hashlib.sha256(entity_id.encode()).hexdigest()[:6]}"
        entry = parts[entity_id]
        if entry is None:
            if previous is None:
                previous = parse_entries(current)
            entry = previous.get(key)
        if entry is not None:
            entries[key] = entry
    return render(entries)


def generate(snapshot: Snapshot, revisions: Mapping[str, Mapping[str, Any]], current: str | None) -> Generated:
    """The whole package in one call (the publisher runs the same steps in batches)."""
    from .resolver import OccurrenceCache

    result = plan_devices(snapshot, revisions, sorted(snapshot.devices), OccurrenceCache())
    result.text = assemble(result.parts, current)
    return result


# ------------------------------------------------------------------ publisher (event loop)

class SchedulePublisher:
    """Coalesces the engine's plan notifications into atomic package writes and system reloads."""

    def __init__(self, hass: HomeAssistant, engine: PlannerEngine) -> None:
        self.hass = hass
        self.engine = engine
        self._generation = 0  # bumped by every request; a generation computed for an older value is dropped
        self._timer: CALLBACK_TYPE | None = None
        self._lock = asyncio.Lock()  # one generation and one write at a time
        self._tasks: set[asyncio.Task] = set()
        self._reload_pending = True  # the first run of this instance reloads once, even with an unchanged file
        self._stopped = False
        self.writes = 0  # files written by this instance (performance and tests)
        self.reloads = 0  # schedule.reload calls by this instance

    # ---------------------------------------------------------------- requests

    @callback
    def request(self) -> None:
        """The effective plan may have changed: regenerate soon (coalesced; nothing before the engine is ready)."""
        if self._stopped:
            return
        self._generation += 1
        if self._timer is None and self.engine.ready:
            self._timer = async_call_later(self.hass, COALESCE_S, self._on_timer)

    @callback
    def _on_timer(self, _now: datetime) -> None:
        self._timer = None
        task = self.hass.async_create_task(self.async_publish(), f"{PACKAGE_NAME} publication")
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    # ---------------------------------------------------------------- publication

    def _devices(self) -> dict[str, Device]:
        managed = self.engine.managed_entities()
        published = self.engine.store.config.get("published_schedules") or {}
        return {eid: Device(self._name(eid), bool(settings.get("include_rest", False)))
                for eid, settings in published.items() if eid in managed}

    def _name(self, entity_id: str) -> str:
        state = self.hass.states.get(entity_id)
        device = (state.attributes.get("friendly_name") if state else None) or entity_id
        return message(self.hass, "schedule_name", device=device)

    async def _snapshot(self, devices: dict[str, Device]) -> Snapshot | None:
        """Copy the inputs on the loop, handing it back between programs (spec § 21)."""
        inputs = self.engine.publication_inputs()
        now = inputs["now"]
        start = asyncio.get_running_loop().time()
        programs = []
        for program in inputs["programs"]:
            if any(e["entity_id"] in devices for e in program["entities"]):
                programs.append(deepcopy(program))
                if asyncio.get_running_loop().time() - start >= SLICE_S:
                    await asyncio.sleep(0)
                    start = asyncio.get_running_loop().time()
                    if self._stopped:
                        return None
        actions = [label["action"] for label in inputs["labels"].values()]
        actions += [a for p in programs for e in p["entities"] for a in (e.get("label_overrides") or {}).values()]
        sources = {source["entity_id"] for action in actions
                   for source in (action.get("data_sources") or {}).values() if source.get("entity_id")}
        today = now.astimezone(inputs["tz"]).date()
        suns = {(event, today + timedelta(days=offset)): self.engine.sun(event, today + timedelta(days=offset))
                for event in SUN_EVENTS for offset in range(-2, 10)}
        return Snapshot(
            now=now, tz=inputs["tz"], devices=devices, programs=programs, labels=deepcopy(inputs["labels"]),
            descriptions=inputs["descriptions"], vacation=inputs["vacation"], profiles=inputs["profiles"],
            effective=inputs["effective"], holiday=inputs["holiday"], skip_at=inputs["skip_at"],
            suppressed=inputs["suppressed"], states={eid: self.hass.states.get(eid) for eid in sorted(sources)},
            suns=suns,
        )

    async def async_publish(self) -> bool:
        """One generation; True when it reached the file (written or already identical)."""
        async with self._lock:
            if self._stopped or not self.engine.ready:
                return False
            generation = self._generation
            path = package_path(self.hass)
            try:
                current = await self.hass.async_add_executor_job(read_package, path)
            except ForeignPackageError:
                package_notice.async_foreign(self.hass, path, True)
                _LOGGER.error("%s is not a Weekly Planner file: native schedules are not published", path)
                return False
            package_notice.async_foreign(self.hass, path, False)
            devices = self._devices()
            if not devices and current is None:
                package_notice.async_packages(self.hass, path, False)  # nothing published: nothing to warn about
                return True
            snapshot = await self._snapshot(devices)
            if snapshot is None:
                return False
            result = await self._async_generate(snapshot, current, generation)
            if result is None or self._stopped or generation != self._generation:
                return False  # stale: a newer request is pending, its generation will publish
            if result.text != current:
                if not await self._async_write(path, result.text):
                    return False
                # Reserve the revisions before the reload: a failed reload never reuses one for other content.
                self.engine.store.runtime[RUNTIME_KEY] = result.revisions
                await self.engine.store.async_flush_runtime()
                self._reload_pending = True
            if self._reload_pending and await self._async_reload():
                self._reload_pending = False
                enabled = await package_notice.async_packages_enabled(self.hass)
                package_notice.async_packages(self.hass, path, None if enabled is None else not enabled)
            return True

    async def _async_generate(self, snapshot: Snapshot, current: str | None, generation: int) -> Generated | None:
        """Plans in executor batches (the loop runs between them); None once overtaken by a newer request."""
        from .resolver import OccurrenceCache

        revisions = dict(self.engine.store.runtime.get(RUNTIME_KEY) or {})
        cache = OccurrenceCache()  # private to this generation, used by one executor job at a time
        result = Generated("", {})
        devices = sorted(snapshot.devices)
        for index in range(0, len(devices), BATCH):
            part = await self.hass.async_add_executor_job(
                plan_devices, snapshot, revisions, devices[index:index + BATCH], cache)
            if self._stopped or generation != self._generation:
                return None
            result.parts.update(part.parts)
            result.revisions.update(part.revisions)
            result.errors += part.errors
        for entity_id, error in result.errors:
            _LOGGER.warning("Native schedule of %s not updated: %s", entity_id, error)
        result.text = await self.hass.async_add_executor_job(assemble, result.parts, current)
        return result

    async def _async_write(self, path: Path, text: str) -> bool:
        try:
            await self.hass.async_add_executor_job(write_package, path, text)
        except ForeignPackageError:
            package_notice.async_foreign(self.hass, path, True)
            return False
        except OSError as err:
            _LOGGER.error("Native schedules not written to %s: %s", path, err)
            return False
        self.writes += 1
        return True

    async def _async_reload(self) -> bool:
        """``schedule.reload`` in system context (no user: allowed for an admin-only service)."""
        try:
            if not self.hass.services.has_service(SCHEDULE, "reload"):
                await async_setup_component(self.hass, SCHEDULE, {})
            await self.hass.services.async_call(SCHEDULE, "reload", blocking=True, context=Context())
        except (HomeAssistantError, OSError) as err:
            _LOGGER.error("schedule.reload failed, native schedules not refreshed: %s", err)
            return False
        self.reloads += 1
        return True

    # ---------------------------------------------------------------- lifecycle

    async def async_stop(self, *, empty: bool = True) -> None:
        """Stop publishing; ``empty``: publish every schedule without blocks (orderly unload)."""
        if self._stopped:
            return
        self._stopped = True
        if self._timer is not None:
            self._timer()
            self._timer = None
        async with self._lock:
            if not empty or self.hass.is_stopping:
                return  # a Home Assistant restart keeps the last week published
            path = package_path(self.hass)
            try:
                current = await self.hass.async_add_executor_job(read_package, path)
            except ForeignPackageError:
                return
            entries = await self.hass.async_add_executor_job(parse_entries, current)
            if not entries:
                return
            text = await self.hass.async_add_executor_job(render, empty_entries(entries))
            if text != current and await self._async_write(path, text):
                await self._async_reload()


async def async_remove_package(hass: HomeAssistant) -> None:
    """Integration removed: delete our package, reload the schedules and drop our notices."""
    path = package_path(hass)
    if await hass.async_add_executor_job(remove_package, path) and hass.services.has_service(SCHEDULE, "reload"):
        try:
            await hass.services.async_call(SCHEDULE, "reload", blocking=True, context=Context())
        except HomeAssistantError as err:
            _LOGGER.error("schedule.reload failed after removing %s: %s", path, err)
    package_notice.async_packages(hass, path, False)
    package_notice.async_foreign(hass, path, False)
