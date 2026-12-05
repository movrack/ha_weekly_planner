"""Optional heating anticipation, calculated by IHP and applied only by the planner."""
from __future__ import annotations

import asyncio
import logging
import math
from datetime import datetime, timedelta
from typing import Any

from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from .actions import source_value
from .resolver import Segment, active_profile, occurrences_around

_LOGGER = logging.getLogger(__name__)
IHP = "intelligent_heating_pilot"
SERVICE = "calculate_anticipated_start_time"
POLL = timedelta(minutes=15)
PROJECTION_SPAN = timedelta(hours=24)  # estimates cover the next 24 hours


def _acts_on_its_own(values: dict) -> bool:
    """True when this IHP device can start the heating itself (a second actor on the thermostat).

    A native `schedule.*` helper only lets IHP calculate; it commands the thermostat only when "Drive Native
    Schedules" is on. Any other scheduler, or a wake-up source, applies settings by itself.
    """
    if values.get("wake_up_sources") or values.get("native_schedule_drive"):
        return True
    return any(not str(entity).startswith("schedule.") for entity in values.get("scheduler_entities") or [])


def settings(program: dict, slot: dict, config: dict) -> dict:
    """A slot overrides its program; an absent program choice follows the global switch."""
    return slot.get("anticipation") or program.get("anticipation") or {
        "mode": "automatic" if config.get("enabled", False) else "disabled"}


def temperature(hass: Any, entity_id: str, action: dict) -> float | None:
    """Resolve a numeric target or a published preset temperature without guessing a value."""
    target = action.get("target_entity_id", entity_id)
    if not target.startswith("climate."):
        return None
    data = dict(action.get("data") or {})
    if action.get("kind") == "scene":
        scene = hass.states.get(action.get("scene", ""))
        configured = (scene.attributes.get("entities") or {}).get(target) if scene else None
        if isinstance(configured, dict):
            data = dict(configured)
    try:
        for key, source in (action.get("data_sources") or {}).items():
            data[key] = source_value(source, hass.states.get)
        value = data.get("temperature")
        state = hass.states.get(target)
        if value is None and state and (preset := data.get("preset_mode")):
            attrs = state.attributes
            temps = attrs.get("preset_temperatures") or {}
            value = temps.get(preset, temps.get(f"{preset}_temp"))
            if value is None:
                value = attrs.get(f"{preset}_temp", attrs.get(f"{preset}_temperature"))
            if value is None and attrs.get("preset_mode") == preset:
                value = attrs.get("temperature")
        if isinstance(value, bool):
            return None
        result = float(value)
        return result if math.isfinite(result) else None
    except (TypeError, ValueError, HomeAssistantError):
        return None


class Anticipation:
    """Per-device predictions kept in runtime, with no calls outside the IHP calculation service."""

    def __init__(self, engine: Any) -> None:
        self.engine = engine
        self.next_poll: datetime | None = None
        self.window: datetime | None = None
        self._acting: set[str] = set()
        # Estimates for starts outside the firm window: memory only, never applied, recalculated every POLL.
        self.projections: list[dict] = []
        self._asked: dict[str, dict] = {}

    @property
    def config(self) -> dict:
        return self.engine.store.config.get("anticipation") or {}

    @property
    def records(self) -> list[dict]:
        return self.engine.store.runtime.setdefault("anticipation", [])

    def devices(self) -> list[dict]:
        """Discover IHP sensors and their configured thermostat (options override entry data)."""
        registry = er.async_get(self.engine.hass)
        result = []
        for entry in self.engine.hass.config_entries.async_entries(IHP):
            values = {**entry.data, **entry.options}
            thermostat = values.get("vtherm_entity_id") or values.get("climate_entity_id")
            if not thermostat:
                continue  # central configuration has no thermostat
            sensors = sorted(e.entity_id for e in registry.entities.values()
                             if e.config_entry_id == entry.entry_id and e.domain == "sensor" and not e.disabled)
            if sensors:
                result.append({"entity_id": sensors[0], "thermostat": thermostat,
                               "enabled": values.get("ihp_enabled", True), "name": entry.title,
                               "preset_temperatures": values.get("preset_temperatures", {}),
                               "conflicting_sources": _acts_on_its_own(values)})
        return result

    def view(self) -> dict:
        return {"config": self.config, "ihp_available": self.engine.hass.services.has_service(IHP, SERVICE),
                "devices": self.devices(), "predictions": [dict(r) for r in self.records] + [dict(r) for r in self.projections]}

    def _device(self, thermostat: str) -> dict | None:
        mapping = self.config.get("ihp_devices") or {}
        choices = getattr(self, "_devices", None)
        if choices is None:
            choices = self.devices()
        if thermostat in mapping:
            return next((d for d in choices if d["entity_id"] == mapping[thermostat]
                         and d["thermostat"] == thermostat), None)
        return next((d for d in choices if d["thermostat"] == thermostat), None)

    async def refresh(self, ctx: Any, now: datetime, reason: str) -> None:
        old = {r["id"]: r for r in self.records}
        self.window = None
        records = []
        configured = self.config.get("enabled", False) or any(
            p.get("anticipation", {}).get("mode") in ("fixed", "automatic")
            or any(s.get("anticipation", {}).get("mode") in ("fixed", "automatic")
                   for profile in p["profiles"] for day in profile["days"] for s in day)
            for p in ctx.programs)
        if not configured:
            self.engine.store.runtime["anticipation"] = []
            self.projections = []
            self._asked = {}
            self.next_poll = None
            return
        found = self.devices()
        self._acting = {d["thermostat"] for d in found if d.get("enabled", True) and d.get("conflicting_sources")}
        self._devices = found if self.config.get("enabled", False) else []
        projections: list[dict] = []
        asks: list[tuple[dict, dict, float]] = []
        live: set[str] = set()
        for program in ctx.programs:
            if not await self.engine._pause():
                return
            if ctx.vacation or not program.get("enabled", True):
                continue
            profile = active_profile(program, ctx.profiles)
            for entity in program["entities"]:
                eid = entity["entity_id"]
                if not eid.startswith("climate."):
                    continue
                for occ, slot in occurrences_around(profile, now, ctx.tz, ctx.sun, days=(-1, 0, 1),
                        program_id=program["id"], cache=ctx.occurrences, entity_id=eid, holiday=ctx.holiday):
                    if not occ.runs or occ.start <= now or ctx.gates.skipped(program, slot, occ):
                        continue  # a skipped occurrence has no anticipation, estimate or IHP call (spec § 5.6)
                    choice = settings(program, slot, self.config)
                    mode = choice["mode"]
                    if mode == "disabled" or (mode == "automatic" and not self.config.get("enabled", False)):
                        continue
                    action = ctx.resolve(program, eid, slot.get("label"))
                    if action is None or action.get("target_entity_id", eid) in self._acting:
                        continue  # an IHP device that drives this thermostat is the only actor: never a second one
                    identity = "|".join((program["id"], profile["id"], eid, slot["id"], occ.start.isoformat()))
                    previous = old.get(identity)
                    minutes = choice.get("minutes", 0)
                    maximum = self.config.get("max_lead_minutes", 60)
                    horizon = max(minutes, maximum if mode == "automatic" else 0)
                    far = occ.start - now > timedelta(minutes=horizon)
                    if far:
                        opening = occ.start - timedelta(minutes=horizon)
                        self.window = min(self.window, opening) if self.window else opening
                        if occ.start - now > PROJECTION_SPAN:
                            continue
                    record = {"id": identity, "entity_id": eid, "program_id": program["id"],
                              "profile_id": profile["id"], "slot_id": slot["id"], "label": slot.get("label"),
                              "at": occ.start.isoformat(), "start": occ.start.isoformat(), "source": "fixed",
                              "active": False, "action": action, "end": occ.end.isoformat() if occ.end else None,
                              "end_label": slot.get("end_label"), "oneshot": occ.end is None or slot.get("end_label") is not None}
                    if far:
                        self._project(dict(record, projected=True), mode, minutes, now, occ.start,
                                      projections, asks, live)
                        continue
                    if previous:
                        for key in ("actual_start", "manual_until"):
                            if key in previous:
                                record[key] = previous[key]
                    if mode == "automatic":
                        target, device = self._target(eid, action)
                        # Explicit switch-off is an opt-out, not an unavailable calculation.
                        if device is not None and (not device["enabled"] or device.get("conflicting_sources")):
                            continue
                        if (previous and reason not in ("startup", "modification", "profile")
                                and self.next_poll and now < self.next_poll):
                            record.update({k: previous[k] for k in ("start", "source", "confidence_level") if k in previous})
                            records.append(record)
                            continue
                        answer = await self._ask(device, target, occ.start, eid) if target is not None else None
                        found = self._ihp_start(answer, occ.start, maximum)
                        if found:
                            record.update(start=found[0].astimezone(dt_util.UTC).isoformat(), source="ihp",
                                          confidence_level=found[1])
                        else:
                            if not previous or previous.get("source") != "fixed":
                                _LOGGER.warning("IHP fallback for %s at %s", eid, occ.start)
                            record["start"] = (occ.start - timedelta(minutes=minutes)).isoformat()
                    else:
                        record["start"] = (occ.start - timedelta(minutes=minutes)).isoformat()
                    records.append(record)
        completed = [dict(r, active=False, completed=True) for r in old.values()
                     if r.get("actual_start") and dt_util.parse_datetime(r["at"]) <= now
                     and now - dt_util.parse_datetime(r["at"]) < timedelta(days=1)]
        # Ask IHP for the estimates together: one call per start, at most POLL apart, never longer than the timeout.
        if asks:
            answers = await asyncio.gather(*(self._ask(device, target, record["at_dt"], record["entity_id"])
                                              for record, device, target in asks))
            for (record, _device, target), answer in zip(asks, answers, strict=True):
                at = record.pop("at_dt")
                found = self._ihp_start(answer, at, self.config.get("max_lead_minutes", 60))
                self._asked[record["id"]] = {"at": now, "target": target,
                                             "start": found[0].astimezone(dt_util.UTC).isoformat() if found else None,
                                             "confidence": found[1] if found else None}
                if found:
                    self._apply_cached(record, self._asked[record["id"]])
                    projections.append(record)
        self._asked = {k: v for k, v in self._asked.items() if k in live}
        self.projections = sorted(projections, key=lambda r: (r["at"], r["id"]))
        self.engine.store.runtime["anticipation"] = records + completed
        if (records or projections) and (self.next_poll is None or now >= self.next_poll):
            self.next_poll = now + POLL
        elif not records and not projections:
            self.next_poll = None

    def _target(self, eid: str, action: dict) -> tuple[float | None, dict | None]:
        """Requested temperature (numeric, scene or preset) and the IHP device of the thermostat."""
        target = temperature(self.engine.hass, eid, action)
        device = self._device(action.get("target_entity_id", eid))
        if target is None and device and (preset := (action.get("data") or {}).get("preset_mode")):
            target = device.get("preset_temperatures", {}).get(preset)
        return target, device

    async def _ask(self, device: dict | None, target: float | None, at: datetime, eid: str) -> Any:
        """The IHP answer for one start, or None: unknown target, no device, no service, silence or error."""
        if target is None or not device or not self.engine.hass.services.has_service(IHP, SERVICE):
            return None
        try:
            return await asyncio.wait_for(self.engine.hass.services.async_call(
                IHP, SERVICE, {"entity_id": device["entity_id"], "target_time": at, "target_temp": target},
                blocking=True, return_response=True), timeout=3)
        except Exception as err:  # noqa: BLE001  # optional integration must never stop the planner
            _LOGGER.warning("IHP calculation unavailable for %s: %s", eid, err)
            return None

    @staticmethod
    def _ihp_start(answer: Any, at: datetime, maximum: int) -> tuple[datetime, Any] | None:
        """The early start of an IHP answer, capped by the maximum anticipation and never after the normal start."""
        if not isinstance(answer, dict):
            return None
        calculated = dt_util.parse_datetime(str(answer.get("anticipated_start_time", "")))
        if not calculated or not calculated.tzinfo:
            return None
        return max(at - timedelta(minutes=maximum), min(calculated, at)), answer.get("confidence_level")

    @staticmethod
    def _apply_cached(record: dict, cached: dict) -> None:
        record.update(start=cached["start"], source="ihp", confidence_level=cached["confidence"])

    def _project(self, record: dict, mode: str, minutes: int, now: datetime, at: datetime,
                 projections: list[dict], asks: list, live: set[str]) -> None:
        """An estimate for a start still outside its firm window. It is shown, never applied."""
        if mode == "fixed":  # known in advance: no calculation needed
            if minutes > 0:
                record["start"] = (at - timedelta(minutes=minutes)).isoformat()
                projections.append(record)
            return
        target, device = self._target(record["entity_id"], record["action"])
        if (target is None or device is None or not device["enabled"] or device.get("conflicting_sources")
                or not self.engine.hass.services.has_service(IHP, SERVICE)):
            return
        live.add(record["id"])
        cached = self._asked.get(record["id"])
        if cached and cached["target"] == target and now - cached["at"] < POLL:
            if cached["start"]:
                self._apply_cached(record, cached)
                projections.append(record)
            return
        asks.append((dict(record, at_dt=at), device, target))

    def overlay(self, ctx: Any, entity_id: str, normal: Segment, now: datetime) -> Segment:
        hold = self.engine.rt(entity_id).get("anticipation_manual")
        if hold:
            until = dt_util.parse_datetime(hold["until"])
            owner = ctx.by_id.get(hold["program_id"])
            normal_owner = ctx.by_id.get(normal.program_id)
            higher = normal_owner and owner and normal_owner.get("priority", 100) < owner.get("priority", 100)
            if until and now < until and not higher:
                return Segment(("anticipation_manual", entity_id, hold["until"]), hold["program_id"], None, None)
            if not until or now >= until:
                self.engine.rt(entity_id).pop("anticipation_manual", None)
        eligible = []
        for record in self.records:
            if record["entity_id"] != entity_id:
                continue
            start = dt_util.parse_datetime(record["start"])
            at = dt_util.parse_datetime(record["at"])
            if not start or not at or not start <= now < at:
                continue
            program = ctx.by_id[record["program_id"]]
            profile = active_profile(program, ctx.profiles)
            found = next(((o, s) for o, s in occurrences_around(profile, at, ctx.tz, ctx.sun,
                program_id=program["id"], cache=ctx.occurrences, entity_id=entity_id, holiday=ctx.holiday)
                if s["id"] == record["slot_id"] and o.start == at), None)
            # The decision was read at the anticipated start (spec § 5.6): undecided (waiting) or skipped, no early start.
            if not found or not ctx.gates.running(program, found[1], found[0]):
                continue
            if normal.program_id and normal.program_id != program["id"]:
                owner = ctx.by_id[normal.program_id]
                if (owner.get("priority", 100), owner.get("created_at", "")) < (program.get("priority", 100), program.get("created_at", "")):
                    continue
            eligible.append(record)
        if not eligible:
            return normal
        priority = min((ctx.by_id[r["program_id"]].get("priority", 100),
                        ctx.by_id[r["program_id"]].get("created_at", "")) for r in eligible)
        eligible = [r for r in eligible if (ctx.by_id[r["program_id"]].get("priority", 100),
                    ctx.by_id[r["program_id"]].get("created_at", "")) == priority]
        record = max(eligible, key=lambda r: (r["start"], r["at"], r["id"]))
        record["active"] = True
        if record.get("manual_until"):
            return Segment(("anticipation_manual", record["id"]), record["program_id"], record["slot_id"], None)
        return Segment(("anticipation", record["program_id"], record["slot_id"], record["at"]),
                       record["program_id"], record["slot_id"], record["action"], record["label"],
                       dt_util.parse_datetime(record["start"]), dt_util.parse_datetime(record["at"]))

    def next_transition(self, now: datetime) -> datetime | None:
        candidates = [t for t in (self.next_poll, self.window) if t and t > now]
        for record in self.records:
            for key in ("start", "at"):
                moment = dt_util.parse_datetime(record[key])
                if moment and moment > now:
                    candidates.append(moment)
        # Wake when the next anticipation window opens, not just at the normal slot.
        return min(candidates) if candidates else None

    def manual_change(self, entity_id: str, old: Any, new: Any, now: datetime) -> None:
        if old is None or new is None:
            return
        if entity_id in self.engine._tasks:
            return  # response to a planner call still in flight
        changed = old.state != new.state or any(old.attributes.get(k) != new.attributes.get(k)
                                                for k in ("temperature", "preset_mode"))
        if not changed:
            return
        for record in self.records:
            if record["entity_id"] != entity_id or not record.get("active"):
                continue
            # Device acknowledgements of the planner's requested target are not manual overrides.
            action = record["action"]
            data = action.get("data") or {}
            state_matches = old.state == new.state or data.get("hvac_mode") == new.state
            if state_matches and data and all(new.attributes.get(k, new.state if k == "hvac_mode" else None) == v
                            for k, v in data.items()):
                continue
            record["manual_until"] = record["at"]
            self.engine.rt(entity_id)["anticipation_manual"] = {"until": record["at"], "program_id": record["program_id"]}
            self.engine.store.save_runtime()
