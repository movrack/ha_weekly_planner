"""The planner engine: turns segments into actions.

Rules: docs/SPEC.md § 5. The engine acts only on segment transitions (start or end of a slot, decision of the
day of a conditional slot, program or vacation change) and does not watch what a device becomes afterwards.
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections import deque
from collections.abc import Awaitable, Callable, Iterator
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from functools import partial
from typing import Any

from homeassistant.components import persistent_notification
from homeassistant.const import EVENT_HOMEASSISTANT_STARTED
from homeassistant.core import CALLBACK_TYPE, Event, HomeAssistant, State, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.event import (
    async_call_later,
    async_track_point_in_utc_time,
    async_track_state_change_event,
    async_track_time_interval,
)
from homeassistant.helpers.service import async_get_all_descriptions
from homeassistant.helpers.sun import get_astral_event_date
from homeassistant.util import dt as dt_util

from .actions import call_for, resolve_action
from .anticipation import Anticipation
from .condition_notice import async_invalid_conditions
from .const import (
    CONF_HOLIDAY_ENTITY,
    CONF_HOLIDAY_INVERT,
    CONF_REAPPLY_DEFAULT,
    DEFAULT_PRIORITY,
    DEFAULT_REAPPLY,
    DOMAIN,
    HOLIDAY_DEBOUNCE_S,
    HOLIDAY_SETTLE_S,
    VERIFY_MAX_TRIES,
    VERIFY_MIN_INTERVAL_S,
    VERIFY_SETTLE_S,
    VERIFY_TOLERANCE,
)
from .decisions import DecisionBook, DecisionKey, Piece, inherit_after_edit
from .decisions import key as decision_key
from .ha_conditions import ConditionRegistry, list_hash
from .messages import async_reason, message, validation_error
from .modes import (
    MAX_RENAMES,
    NO_PROFILE,
    apply_default_mode,
    delete_profile,
    detach_followers,
    mode_proposals,
    orphan_modes,
    profile_for_mode,
    rename_profile,
    set_follow,
    unambiguous_rename,
)
from .registry import async_check_missing, async_track_registry
from .resolver import (
    NO_HOLIDAY,
    Holiday,
    OccurrenceCache,
    Segment,
    SlotGate,
    active_profile,
    default_label,
    device_groups_around,
    has_holiday,
    holiday_setting,
    is_start_stop,
    next_transition,
    occurrences_around,
    resolve_entity,
)
from .resync import ONE_SHOT_WINDOW, RecorderManualChanges, expected_state, settle_manual_change
from .store import PlannerStore
from .timeline import Occurrence, local_datetime
from .validation import condition_lists, service_accepts

_LOGGER = logging.getLogger(__name__)

STABILIZATION = timedelta(seconds=30)
RESYNC_SPACING_S = 2.0  # pause between two commands of a resynchronisation (cloud devices refuse bursts)
RESYNC_CALL_TIMEOUT_S = 30.0  # longest wait for one command before moving on
CONDITION_POLL = timedelta(minutes=1)  # re-read of the conditions HA cannot follow (time, sun, template, ``for:``)
RETRY_STEPS = (1, 2, 5, 10, 15)  # minutes after a failed service call, then give up
UNAVAILABLE = ("unavailable", "unknown")
# Their state is the time of the last activation: ``unknown`` until the first one, and they can be activated.
STATELESS_DOMAINS = ("button", "input_button", "scene")


def blocking_states(action: dict, target: str) -> tuple[str, ...]:
    """States of the actual target that keep a command from being sent."""
    if action.get("target_entity_id") or target.split(".")[0] in STATELESS_DOMAINS:
        return ("unavailable",)
    return UNAVAILABLE
CONDITION_GAP = timedelta(seconds=1)  # condition changes are read at most this often (a chatty sensor, spec § 21)
CONDITION_WAIT_MAX = timedelta(minutes=10)  # longest startup wait of a first condition read (spec § 5.6)
FOR_MARGIN = timedelta(seconds=1)
# When Home Assistant started, as this process saw it: the startup wait follows HA's start, never a reload (Q4).
HA_STARTED_AT = f"{DOMAIN}_ha_started_at"

# Reasons that only re-apply when the program asks for it (spec § 5.5). "modification" is narrowed (D2,
# #34): a save re-sends only to devices whose effective segment or target changed, see _process_entity.
REAPPLY_REASONS = frozenset({"startup", "enable", "modification", "profile", "vacation_off"})

# A long recompute hands the event loop back at least this often (spec § 21): Home Assistant must
# never be held by one of our callbacks for more than a few tens of milliseconds.
YIELD_SLICE_S = 0.01


def checked_values(data: dict[str, Any], state: State | None) -> dict[str, Any]:
    """Keys of the service data that are also attributes of the entity: what a call can be checked on.

    Generic on purpose (no domain or service list): ``preset_mode``, ``temperature``, ``brightness``...
    Only scalar values are compared; anything else (lists, dicts, ``*_pct``) is left unchecked.
    """
    if state is None:
        return {}
    return {key: value for key, value in data.items()
            if key in state.attributes and isinstance(value, (str, int, float))}


def same_value(requested: Any, actual: Any) -> bool:
    """Numbers are equal within ``VERIFY_TOLERANCE``; anything else must be the same text."""
    if isinstance(requested, bool) or isinstance(actual, bool):
        return requested == actual
    try:
        if isinstance(requested, (int, float)) or isinstance(actual, (int, float)):
            return abs(float(requested) - float(actual)) <= VERIFY_TOLERANCE
    except (TypeError, ValueError):
        return False
    return str(requested) == str(actual)


def has_conditions(program: dict, slot: dict) -> bool:
    """Does the slot read conditions (the program's list or its own) when it starts (spec § 5.6)?"""
    return bool(program.get("conditions")) or bool(slot.get("conditions"))


class Gates:
    """The decision of the day of conditional slots as the pure modules see it (spec § 5.6, #62).

    The key of an occurrence is (program, slot id, local date of its start), one for every device.
    """

    __slots__ = ("book", "tz")

    def __init__(self, runtime: dict, tz: Any) -> None:
        self.book = DecisionBook(runtime)
        self.tz = tz

    def key(self, program: dict, slot: dict, start: datetime) -> DecisionKey:
        return decision_key(program["id"], slot["id"], start.astimezone(self.tz).date())

    def outcome(self, program: dict, slot: dict, occ: Occurrence) -> str | None:
        return self.book.outcome(self.key(program, slot, occ.start))

    def running(self, program: dict, slot: dict, occ: Occurrence) -> bool:
        """The engine's gate: no conditions, or the occurrence started (undecided or skipped: not running)."""
        return not has_conditions(program, slot) or self.outcome(program, slot, occ) == "started"

    def planned(self, program: dict, slot: dict, occ: Occurrence) -> bool:
        """The gate of what is to come: every occurrence that is not skipped."""
        return not has_conditions(program, slot) or self.outcome(program, slot, occ) != "skipped"

    def skipped(self, program: dict, slot: dict, occ: Occurrence) -> bool:
        return has_conditions(program, slot) and self.outcome(program, slot, occ) == "skipped"


class _Pass:
    """Inputs of one engine pass, read once, and the caches shared by all its lookups.

    Created at the start of a recompute, a notification or a standalone lookup, and dropped at its
    end, so nothing is reused across time or configuration changes. A recompute decides every entity
    from this one view even when it yields between entities, exactly as the former single-block
    recompute did: changes arriving meanwhile are handled by the next pass.
    """

    __slots__ = (
        "_by_id",
        "_lookups",
        "_owners",
        "_sun",
        "_suns",
        "actions",
        "descriptions",
        "effective",
        "gates",
        "holiday",
        "labels",
        "occurrences",
        "profiles",
        "programs",
        "tz",
        "vacation",
    )

    def __init__(self, engine: PlannerEngine, occurrences: OccurrenceCache | None = None) -> None:
        store = engine.store
        self.programs: list[dict] = list(store.programs)
        self._by_id: dict[str, dict] | None = None
        self._owners: dict[str, list[dict]] | None = None
        self._lookups = 0
        self.labels = engine.labels
        self.profiles = engine._profiles()
        self.vacation = store.config.get("vacation", False)
        self.effective = dict(engine.condition_values)
        self.descriptions = engine.descriptions
        self.occurrences = occurrences or OccurrenceCache()
        self.actions: dict[tuple, dict | None] = {}
        self.tz = engine.tz
        self.gates = Gates(store.runtime, self.tz)  # read live: the decision phase of the pass records into it
        self.holiday: Holiday = engine.holiday_view()  # which dates are days off for this pass (issue #54)
        self._sun = engine.sun
        self._suns: dict[tuple[str, date], datetime | None] = {}  # every program shares the sun times

    @property
    def by_id(self) -> dict[str, dict]:
        if self._by_id is None:
            self._by_id = {p["id"]: p for p in self.programs}
        return self._by_id

    @property
    def owners(self) -> dict[str, list[dict]]:
        """Entity -> its programs, in configuration order (every managed entity is a key)."""
        if self._owners is None:
            owners: dict[str, list[dict]] = {}
            for program in self.programs:
                for entity in program["entities"]:
                    listed = owners.setdefault(entity["entity_id"], [])
                    if not listed or listed[-1] is not program:
                        listed.append(program)
            self._owners = owners
        return self._owners

    def programs_of(self, entity_id: str) -> list[dict]:
        """Programs of an entity; a pass with a few lookups only scans, a longer one indexes once."""
        if self._owners is None and self._lookups < 4:
            self._lookups += 1
            return [p for p in self.programs if any(e["entity_id"] == entity_id for e in p["entities"])]
        return self.owners.get(entity_id, [])

    def sun(self, event: str, day: date) -> datetime | None:
        key = (event, day)
        try:
            return self._suns[key]
        except KeyError:
            moment = self._suns[key] = self._sun(event, day)
            return moment

    def still_current(self, engine: PlannerEngine) -> bool:
        """Do the inputs read by a program status still match this pass (nothing replaced since)?"""
        programs = engine.store.programs
        return (
            len(programs) == len(self.programs) and all(a is b for a, b in zip(programs, self.programs, strict=True))
            and engine.labels == self.labels and engine.store.config.get("vacation", False) == self.vacation
            and engine._profiles() == self.profiles and engine.condition_values == self.effective
            and engine.descriptions is self.descriptions and engine.holiday_view() == self.holiday
        )

    def accepts(self, entity_id: str, action: dict) -> bool:
        """Same rule as :meth:`PlannerEngine.accepts`, on the descriptions of this pass."""
        if action.get("kind") != "service":
            return True
        return service_accepts(self.descriptions, action.get("service", ""), action.get("target_entity_id", entity_id))

    def resolve(self, program: dict, entity_id: str, label_id: str | None) -> dict | None:
        """:meth:`PlannerEngine.resolve`, computed once per (program, entity, label) in this pass."""
        key = (id(program), entity_id, label_id)  # programs stay referenced by ``self.programs``
        try:
            return self.actions[key]
        except KeyError:
            action = self.actions[key] = resolve_action(program, entity_id, label_id, self.labels, self.accepts)
            return action


MAX_PAUSE_DAYS = 365  # a timed pause lasts 1 to 365 whole days


class PlannerEngine:
    """Owns timers, listeners and per-entity runtime state."""

    def __init__(
        self, hass: HomeAssistant, store: PlannerStore, options: dict[str, Any], entry_id: str = ""
    ) -> None:
        self.hass = hass
        self.entry_id = entry_id
        self.store = store
        self.options = options
        self.anticipation = Anticipation(self)
        # Program and slot conditions run by Home Assistant's checkers (spec § 5.6, #62); their truth now, per list.
        self.conditions = ConditionRegistry(hass)
        self.condition_values: dict[str, bool] = {}
        self._condition_unsubs: list[CALLBACK_TYPE] = []
        self._condition_poll: CALLBACK_TYPE | None = None
        # Startup wait of the first read (spec § 5.6): when the engine started, and the wake-up of the nearest wait.
        self._started_at: datetime = dt_util.utcnow()
        self._wait_timer: CALLBACK_TYPE | None = None
        self._condition_read_at: datetime | None = None  # last read of a condition change, and the read waiting
        self._condition_later: CALLBACK_TYPE | None = None
        # What the startup wait keeps undecided: per program, the tick its due events wait from; the events decided
        # after their time (sent by the next one-shot pass); the programs whose running occurrence waits (their
        # devices get nothing meanwhile) and the reason of a recompute they missed (a startup re-applies).
        self._awaited: dict[str, datetime] = {}
        self._late: set[DecisionKey] = set()
        self._undecided: set[str] = set()
        self._missed_reasons: dict[str, str] = {}
        self._unsubs: list[CALLBACK_TYPE] = []  # state listeners, rebuilt on config changes
        self._static_unsubs: list[CALLBACK_TYPE] = []  # lifecycle listeners
        self._timer: CALLBACK_TYPE | None = None
        self._tasks: dict[str, asyncio.Task] = {}
        self._action_generations: dict[str, int] = {}
        self._ready = False
        self._listeners: list[Callable[[], None]] = []
        self._stop_listeners: list[Callable[[], None]] = []  # called once when the engine stops (entry unload)
        self._mode: str | None = None  # active global mode (selector option name); None: no selector or none known
        self._orphan_key: tuple | None = None  # last orphan set given to the repair issue (no spam)
        self._mode_lost = False  # the selector is unusable now (logged once per loss)
        self._mode_changed: set[str] = set()  # programs whose profile changed since the last recompute
        self._last_profiles: dict[str, str] = {}
        self._notification_view: dict | None = None
        self._status_memo: dict[str, dict] = {}  # program_status, valid during one notification only
        self._notifying = False
        self._notifications = 0  # publications so far: a pre-computed status is dropped if one came between
        self._pass: _Pass | None = None  # shared inputs and caches of the synchronous pass in progress
        # Serialises recomputes and commands: a recompute may now yield between entities, and
        # nothing else may change the runtime state it is deciding from meanwhile.
        self._lock = asyncio.Lock()
        self._stopped = False
        self._deferred_states: deque[tuple[Event, datetime]] = deque()  # arrived during a pass
        self._slice_start = 0.0  # perf_counter() when the recompute last took the loop
        self._pause_timers: dict[str, tuple[str, CALLBACK_TYPE]] = {}  # program -> (paused_until, resume timer)
        self._verify_timers: dict[str, CALLBACK_TYPE] = {}  # owner -> settle check of its last send
        self._verifying: dict[str, set[str]] = {}  # watched entity -> owners with a pending verification
        self.history: Any = RecorderManualChanges(hass)  # manual changes of a device, replaceable (tests)
        self.descriptions: dict | None = None  # service descriptions, to know which entity a service suits
        # Day off (issue #54): configuration seen last, debounce of a change of the flag, the local date whose
        # flag was taken (start of the day), and the programs held while a new day waits for the entity.
        self._holiday_key: tuple[str | None, bool] = (None, False)
        self._holiday_timer: CALLBACK_TYPE | None = None
        self._holiday_started: date | None = None
        self._held: dict[str, datetime] = {}  # held program -> last tick before the hold (its one-shots)
        # Native schedule publication (#95): called after every publication of the plan and when a live data
        # source changes; the publisher coalesces these calls. Entities read by ``data_sources``.
        self.on_plan_change: Callable[[], None] | None = None
        self.publisher: Any = None
        self._source_entities: set[str] = set()

    # ------------------------------------------------------------------ lifecycle

    async def async_start(self) -> None:
        self._started_at = self.hass.data.setdefault(HA_STARTED_AT, dt_util.utcnow())
        for owner, rt in self.store.runtime["entities"].items():
            verify = rt.get("verify")
            if verify and not verify["checked"]:  # a restart cut the settle check short
                rt.pop("verify")
            elif verify:
                self._verifying.setdefault(verify["entity_id"], set()).add(owner)
        for prt in self.store.runtime["programs"].values():
            prt.pop("active_profile", None)  # per-program modes no longer exist
        self._mode = self._remembered_mode()  # until the selector is read: last valid mode, else default
        self._holiday_key = self._holiday_config()
        self._last_profiles = self._profiles()
        self._subscribe()
        await self._async_sync_conditions()
        self._sync_pauses()
        self._static_unsubs.append(async_track_registry(self.hass, self))
        if self.hass.is_running:
            async_check_missing(self.hass, self)  # also covers weekly_planner.reload
            self._schedule_startup()
        else:
            unsub_started: CALLBACK_TYPE | None = None

            @callback
            def on_started(_event: Event) -> None:
                # a one-shot listener is gone once fired: removing it again makes HA log an error
                if unsub_started in self._static_unsubs:
                    self._static_unsubs.remove(unsub_started)
                self._schedule_startup()

            unsub_started = self.hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STARTED, on_started)
            self._static_unsubs.append(unsub_started)

    @callback
    def _schedule_startup(self) -> None:
        self._static_unsubs.append(
            async_track_point_in_utc_time(self.hass, self._async_startup, dt_util.utcnow() + STABILIZATION)
        )

    async def _async_startup(self, _now: datetime | None = None) -> None:
        async with self._lock:
            self._ready = True
            await self.async_load_descriptions()
            async_check_missing(self.hass, self)
            self._refresh_conditions()
            self._sync_mode()
            self._holiday_start_of_day(dt_util.utcnow(), startup=True)
            await self._async_recompute("startup")

    async def async_stop(self) -> None:
        self._stopped = True  # a recompute paused between entities stops there
        for listener in list(self._stop_listeners):
            listener()
        self._stop_listeners.clear()
        for unsub in self._unsubs + self._static_unsubs:
            unsub()
        self._unsubs.clear()
        self._static_unsubs.clear()
        self._stop_condition_tracking()
        if self._condition_later is not None:
            self._condition_later()
            self._condition_later = None
        self.conditions.async_unload()
        self._arm_condition_wait([])
        if self._timer:
            self._timer()
            self._timer = None
        self._cancel_holiday_timer()
        for task in self._tasks.values():
            task.cancel()
        self._tasks.clear()
        for cancel in self._verify_timers.values():
            cancel()
        self._verify_timers.clear()
        for _until, cancel in self._pause_timers.values():
            cancel()
        self._pause_timers.clear()
        self._persist()

    def add_listener(self, listener: Callable[[], None]) -> Callable[[], None]:
        self._listeners.append(listener)
        return lambda: self._listeners.remove(listener)

    def add_stop_listener(self, listener: Callable[[], None]) -> Callable[[], None]:
        """``listener`` is called when the engine stops (a reload of the entry); returns its removal."""
        self._stop_listeners.append(listener)

        def remove() -> None:
            if listener in self._stop_listeners:
                self._stop_listeners.remove(listener)

        return remove

    def _notify_listeners(self, occurrences: OccurrenceCache | None = None,
                          statuses: dict[str, dict] | None = None) -> None:
        """Publish to every listener in one synchronous block.

        ``statuses``: program statuses already computed for this publication (see
        :meth:`_async_publish`); the others are computed on demand, once each.
        """
        self._notifications += 1
        self._notifying = True
        self._notification_view = None
        self._status_memo = dict(statuses) if statuses else {}
        try:
            with self.shared_pass(occurrences):
                for listener in list(self._listeners):
                    listener()
        finally:
            self._notifying = False
            self._notification_view = None
            self._status_memo = {}
        if self.on_plan_change is not None:
            self.on_plan_change()  # edits, modes, conditions, pause, day off, skip, midnight: regenerate (#95)

    @contextmanager
    def shared_pass(self, occurrences: OccurrenceCache | None = None) -> Iterator[_Pass]:
        """Scope of a synchronous pass: lookups inside share one input view and its caches.

        Re-entrant; never held across an ``await``. ``occurrences`` lets a notification reuse the
        occurrences its recompute just computed (they do not depend on the current time).
        """
        if self._pass is not None:
            yield self._pass
            return
        self._pass = _Pass(self, occurrences)
        try:
            yield self._pass
        finally:
            self._pass = None

    def shared_notification_view(self, build: Callable[[], dict]) -> dict:
        """Share derived websocket data only during one synchronous publication."""
        if not self._notifying:
            return build()
        if self._notification_view is None:
            self._notification_view = build()
        return self._notification_view

    # ------------------------------------------------------------------ helpers

    @property
    def ready(self) -> bool:
        """Started (after the stabilization delay) and not stopped: the plan is known."""
        return self._ready and not self._stopped

    def publication_inputs(self) -> dict[str, Any]:
        """Live inputs of the effective plan, read at one instant (the publisher copies what it keeps)."""
        now = dt_util.utcnow()
        runtime = self.store.runtime
        skip_at = {pid: moment for pid, prt in runtime["programs"].items()
                   if (moment := self.store.parse(prt.get("skip_at"))) is not None}
        suppressed = {eid: tuple(rt["segment"]) for eid, rt in runtime["entities"].items()
                      if rt.get("suppressed") and rt.get("segment")}
        return {
            "now": now, "tz": self.tz, "programs": list(self.store.programs), "labels": self.labels,
            "descriptions": self.descriptions, "vacation": self.store.config.get("vacation", False),
            "profiles": self._profiles(), "skipped": DecisionBook(runtime).skipped_keys(),
            "holiday": self.holiday_view(now), "skip_at": skip_at, "suppressed": suppressed,
        }

    @property
    def reapply_default(self) -> bool:
        """Global option: whether a program saved without ``reapply`` re-sends its action."""
        return bool(self.options.get(CONF_REAPPLY_DEFAULT, DEFAULT_REAPPLY))

    @property
    def tz(self):
        return dt_util.get_default_time_zone()

    def sun(self, event: str, day: date) -> datetime | None:
        return get_astral_event_date(self.hass, event, day)

    @property
    def labels(self) -> dict[str, dict]:
        return {label["id"]: label for label in self.store.config.get("labels", [])}

    def accepts(self, entity_id: str, action: dict) -> bool:
        """Does the action suit the entity? Scenes always do; a service must target its domain."""
        if action.get("kind") != "service":
            return True
        return service_accepts(self.descriptions, action.get("service", ""), action.get("target_entity_id", entity_id))

    def resolve(self, program: dict, entity_id: str, label_id: str | None) -> dict | None:
        """Action of a label for an entity of a program (docs/SPEC.md § 6)."""
        return resolve_action(program, entity_id, label_id, self.labels, self.accepts)

    async def async_load_descriptions(self) -> None:
        try:
            self.descriptions = await async_get_all_descriptions(self.hass)
        except Exception:  # noqa: BLE001 - without descriptions every service is accepted
            self.descriptions = None

    def managed_entities(self) -> set[str]:
        return {e["entity_id"] for p in self.store.programs for e in p["entities"]}

    def _profiles(self) -> dict[str, str]:
        """Profile id each program follows now (``NO_PROFILE`` when it has none for the active mode)."""
        mode = self._mode
        return {p["id"]: profile_for_mode(p, mode) for p in self.store.programs}

    def segment(self, entity_id: str, at: datetime | None = None) -> Segment:
        at = at or dt_util.utcnow()
        if self._pass is not None:
            return self._segment_in(self._pass, entity_id, at)
        # A single lookup: nothing to share, read the inputs directly.
        return resolve_entity(
            entity_id, self.store.programs, self.resolve, at, self.tz, self.sun, Gates(self.store.runtime, self.tz).running,
            vacation=self.store.config.get("vacation", False), active_profiles=self._profiles(),
            holiday=self.holiday_view(),
        )

    def _segment_in(self, ctx: _Pass, entity_id: str, at: datetime, gate: SlotGate | None = None) -> Segment:
        """Segment at ``at``; ``gate`` defaults to the engine's (running: no conditions or started)."""
        # Only the programs of the entity: resolve_entity ignores the others anyway.
        return resolve_entity(
            entity_id, ctx.programs_of(entity_id), ctx.resolve, at, ctx.tz, ctx.sun, gate or ctx.gates.running,
            vacation=ctx.vacation, active_profiles=ctx.profiles, cache=ctx.occurrences, holiday=ctx.holiday,
        )

    def rt(self, entity_id: str) -> dict[str, Any]:
        return self.store.entity_runtime(entity_id)

    def _persist(self) -> None:
        self.store.save_runtime()

    def active_profile_id(self, program_id: str) -> str | None:
        """Id of the profile the program follows now; None without program or without schedules for the mode."""
        program = self.store.program(program_id)
        if not program:
            return None
        return active_profile(program, self._profiles())["id"] or None

    def program_status(self, program_id: str) -> dict[str, Any]:
        """What a program does now (switch attributes, card summary)."""
        # Switch attributes and the websocket snapshot ask for the same status during one
        # synchronous notification, where nothing can change: compute it once.
        if self._notifying and program_id in self._status_memo:
            return self._status_memo[program_id]
        with self.shared_pass() as ctx:
            status = self._program_status(ctx, program_id)
        if self._notifying:
            self._status_memo[program_id] = status
        return status

    def _program_status(self, ctx: _Pass, program_id: str) -> dict[str, Any]:
        program = ctx.by_id.get(program_id)
        if not program:
            return {}
        now = dt_util.utcnow()
        current: dict[str, Any] = {}
        for entity in program["entities"]:
            eid = entity["entity_id"]
            seg = self.rt(eid).get("segment") or []
            if seg and seg[0] == "slot" and seg[1] == program_id:
                current[eid] = seg[2]
        nxt = next_transition([program], now, ctx.tz, ctx.sun, active_profiles=ctx.profiles, cache=ctx.occurrences,
                              holiday=ctx.holiday)
        prt = self.store.runtime["programs"].get(program_id, {})
        # Day off (issue #54): what replaces today in this program, only while today is a day off and the
        # active mode has a setting: {"copy": weekday} (0 = Monday) or {"own": true}.
        setting = holiday_setting(active_profile(program, ctx.profiles)) if ctx.holiday.day is not None else None
        skip_at = prt.get("skip_at")
        verification = {entity["entity_id"]: v for entity in program["entities"]
                        if (v := self.rt(entity["entity_id"]).get("verification"))}
        return {
            "program_id": program_id,
            "anticipation": [r for r in self.anticipation.records if r["program_id"] == program_id],
            "no_schedule_for_mode": ctx.profiles.get(program_id) == NO_PROFILE,
            **({"verification": verification} if verification else {}),
            **({"paused_until": program["paused_until"]} if program.get("paused_until") else {}),
            **({"holiday": {"copy": setting["copy"]} if "copy" in setting else {"own": True}} if setting else {}),
            "current_slots": current,
            "committed_ends": self.committed_ends(program_id),
            "next_change": nxt.isoformat() if nxt else None,
            "skip_next": skip_at,
            "skip_next_targets": self._skip_targets(ctx, program, skip_at),
            "next_actions": {
                e["entity_id"]: action for e in program["entities"]
                if (action := self._next_action_in(ctx, e["entity_id"], now))
            },
        }

    def _skip_targets(self, ctx: _Pass, program: dict, skip_at: str | None) -> list[dict[str, Any]]:
        """Devices of the program whose own timeline has an edge at the skipped moment, and what they
        would have received then: ``[{"entity_id", "action", "label"}]`` (the card names them).

        ``skip_at`` is the next edge of the union of the device timelines, so it may concern a single
        device of the program. The skip itself is consumed by the program's first segment change at or
        after that moment (unchanged rule).
        """
        moment = self.store.parse(skip_at) if skip_at else None
        if moment is None:
            return []
        profile = active_profile(program, ctx.profiles)
        targets: list[dict[str, Any]] = []
        for entity in program["entities"]:
            eid = entity["entity_id"]
            timeline = occurrences_around(profile, moment, ctx.tz, ctx.sun, days=(-1, 0), program_id=program["id"],
                                          cache=ctx.occurrences, entity_id=eid, holiday=ctx.holiday)
            if not any(occ.runs and moment in (occ.start, occ.end) for occ, _slot in timeline):
                continue
            seg = self._segment_in(ctx, eid, moment, ctx.gates.planned)
            targets.append({"entity_id": eid, "action": seg.action, "label": seg.label})
        return targets

    def _next_action_in(self, ctx: _Pass, entity_id: str, now: datetime) -> dict[str, Any] | None:
        """Next thing the plan does to an entity: ``{"at": iso, "action": {...}, "label": id}``.

        Looks at the next days of the enabled programs: a slot gives its action at its start and,
        when it has an end, the default action at its end. An occurrence skipped by condition gives nothing; one
        still to be decided counts as starting (spec § 5.6).
        """
        if ctx.vacation:
            return None
        previous_key = self._segment_in(ctx, entity_id, now).key
        edges: dict[datetime, dict] = {}
        for program in ctx.programs_of(entity_id):
            if not program.get("enabled", True):
                continue
            profile = active_profile(program, ctx.profiles)
            found = occurrences_around(profile, now, ctx.tz, ctx.sun, days=range(-1, 8),
                                       program_id=program["id"], cache=ctx.occurrences, entity_id=entity_id,
                                       holiday=ctx.holiday)
            for occ, slot in found:
                if not occ.runs or ctx.gates.skipped(program, slot, occ):
                    continue
                action = ctx.resolve(program, entity_id, slot.get("label"))
                if is_start_stop(slot):  # two events (issue #93): its setting, then the end setting
                    end_action = ctx.resolve(program, entity_id, slot["end_label"])
                    if action is not None and occ.start > now:
                        edges[occ.start] = {"oneshot": True, "action": action, "label": slot.get("label")}
                    if end_action is not None and occ.end > now:
                        edges.setdefault(occ.end, {"oneshot": True, "action": end_action, "label": slot["end_label"]})
                    continue
                if action is None:
                    continue
                if occ.start > now:
                    edges[occ.start] = {"oneshot": occ.end is None, "action": action, "label": slot.get("label")}
                if occ.end is not None and occ.end > now:
                    edges.setdefault(occ.end, {"oneshot": False, "action": None, "label": None})
        for end in self.store.runtime.get("ends") or []:  # committed ends (issue #93), whatever the mode
            moment = self.store.parse(end.get("at"))
            if end["entity_id"] == entity_id and moment is not None and moment > now:
                edges[moment] = {"oneshot": True, "action": end["action"], "label": end["label"]}
        for moment in sorted(edges):
            seg = self._segment_in(ctx, entity_id, moment, ctx.gates.planned)
            edge = edges[moment]
            action = edge["action"] if edge["oneshot"] else seg.action
            changed = seg.key != previous_key
            previous_key = seg.key
            if action is not None and (edge["oneshot"] or changed):
                return {"at": moment.isoformat(), "action": action,
                        "label": edge["label"] if edge["oneshot"] else seg.label}
        return None

    # ------------------------------------------------------------------ subscriptions

    def _subscribe(self) -> None:
        for unsub in self._unsubs:
            unsub()
        self._unsubs.clear()
        watched = set(self.managed_entities())
        actions = [label["action"] for label in self.labels.values()]
        actions += [action for program in self.store.programs for entity in program["entities"]
                    for action in entity.get("label_overrides", {}).values()]
        watched |= {action["target_entity_id"] for action in actions if action.get("target_entity_id")}
        # Live data sources only refresh the published schedules (#95), never reapply an action.
        self._source_entities = {source["entity_id"] for action in actions
                                 for source in (action.get("data_sources") or {}).values() if source.get("entity_id")}
        watched |= self._source_entities
        if selector := self.store.config.get("mode_selector"):
            watched.add(selector)
        if holiday := self._holiday_config()[0]:
            watched.add(holiday)
        watched |= {e.entity_id for e in er.async_get(self.hass).entities.values()
                    if e.platform == "intelligent_heating_pilot" and e.domain == "switch"}
        if watched:
            self._unsubs.append(async_track_state_change_event(self.hass, sorted(watched), self._on_state))

    async def _async_sync_conditions(self, *, recompile: bool = False) -> None:
        """Compile the condition lists of the programs, unload those gone or edited, follow their changes, and keep
        the Repairs notice of the invalid ones up to date (load, save, import, removal: spec § 5.6)."""
        await self.conditions.async_sync(self.store.programs, recompile=recompile)
        async_invalid_conditions(self.hass, self.store.programs, self.conditions.invalid())
        self._stop_condition_tracking()
        compiled = self.conditions.lists()
        self._condition_unsubs = [await item.async_track_changes(self._on_condition_change) for item in compiled]
        if any(item.needs_polling for item in compiled):
            self._condition_poll = async_track_time_interval(self.hass, self._on_condition_poll, CONDITION_POLL)
        self._refresh_conditions()

    def _stop_condition_tracking(self) -> None:
        for unsub in self._condition_unsubs:
            unsub()
        self._condition_unsubs = []
        if self._condition_poll is not None:
            self._condition_poll()
            self._condition_poll = None

    def _refresh_conditions(self) -> bool:
        """Read every condition list now, for the readers that look ahead of a start (anticipation, publication,
        resynchronisation; replaced by #62 T9 to T11). True if a value changed."""
        values = {list_hash(item.raw): item.evaluate()[0] for item in self.conditions.lists()}
        changed = values != self.condition_values
        self.condition_values = values
        return changed

    @callback
    def _on_condition_change(self) -> None:
        """Read now, or once the second since the last read is over: a burst of changes is one read."""
        if not self._ready or self._stopped or self._condition_later is not None:
            return
        now = dt_util.utcnow()
        wait = self._condition_read_at + CONDITION_GAP - now if self._condition_read_at is not None else timedelta(0)
        if wait > timedelta(0):
            self._condition_later = async_call_later(self.hass, wait.total_seconds(), self._on_condition_later)
            return
        self._condition_read_at = now
        self.hass.async_create_task(self._async_locked(self._async_condition_changed))

    @callback
    def _on_condition_later(self, _now: datetime) -> None:
        self._condition_later = None
        self._on_condition_change()

    @callback
    def _on_condition_poll(self, _now: datetime) -> None:
        self._on_condition_change()

    async def _async_condition_changed(self) -> None:
        """A condition entity changed: never a full pass (spec § 5.6). Only the occurrences due and still undecided
        are read; a new decision then recomputes."""
        self._refresh_conditions()
        if not self._ready or self._stopped:
            return
        # The wake-up of the startup wait (_arm_condition_wait) comes here too: the decision phase only.
        if self._decide(_Pass(self), dt_util.utcnow(), held=set(self._held), events=False):
            await self._async_recompute("decision")

    def _decide(self, ctx: _Pass, now: datetime, *, held: set[str] | frozenset[str] = frozenset(),
                since: dict[str, datetime] | None = None, excluded: set[str] | frozenset[str] = frozenset(),
                events: bool = True, remember: bool = True) -> int:
        """Decision phase (spec § 5.6): read once the conditions of every occurrence whose start applies now and
        record ``started`` or ``skipped``; returns how many decisions were taken.

        Every program decides whatever its priority (a losing program resumes with its decision). Nothing is
        decided during Vacation, for a disabled or paused program, or for one held by the day-off wait (it decides
        once released). Occurrences with an end are due while they run (a program enabled mid-slot reads then);
        one-shots and start / stop starts are due when their start time came since the last tick (``since``: the
        programs released from a wait, from their own tick), not for the programs in ``excluded`` (a mode change
        does not replay their one-shots), and not at all when ``events`` is false.

        An occurrence the startup wait keeps undecided stays pending (``remember``; a resynchronisation, which looks
        24 h back, does not): an event is read once its wait is over, from the tick it first waited from, and goes
        out late; a running occurrence holds the devices of its program until decided (nothing, then its setting).
        """
        book = ctx.gates.book
        book.purge(now.astimezone(ctx.tz).date())  # keep today and the 2 days before (a slot may cross midnight)
        waits: list[datetime] = []  # wake-ups of the reads that wait for the startup (spec § 5.6)
        if ctx.vacation:
            self._arm_condition_wait(waits)
            if remember:
                self._undecided = set()
            return 0
        undecided: set[str] = set()
        last = self.store.parse(self.store.runtime.get("last_tick")) if events else None
        since = since or {}
        decided = 0
        # The anticipated start of an occurrence: the earliest effective start of its devices (spec § 5.6); a start
        # anticipated the day before also needs tomorrow's occurrences.
        anticipated: dict[tuple[str, str, datetime], datetime] = {}
        for record in self.anticipation.records:
            at, start = dt_util.parse_datetime(record["at"]), dt_util.parse_datetime(record["start"])
            if at and start:
                k = (record["program_id"], record["slot_id"], at)
                anticipated[k] = min(start, anticipated.get(k, start))
        days = (-1, 0, 1) if anticipated else (-1, 0)
        for program in ctx.programs:
            pid = program["id"]
            if pid in held:
                continue  # its pending events keep waiting with it
            if not program.get("enabled", True) or next(condition_lists(program), None) is None:
                if remember:
                    self._awaited.pop(pid, None)
                continue
            after = min(since.get(pid, last), last) if last is not None and pid not in excluded else None
            awaited = self._awaited.pop(pid, None) if remember else None
            if awaited is not None:
                after = awaited if after is None else min(after, awaited)
            pending = False
            profile = active_profile(program, ctx.profiles)
            for timeline in device_groups_around(program, profile, now, ctx.tz, ctx.sun, days,
                                                 cache=ctx.occurrences, holiday=ctx.holiday):
                for occ, slot in timeline:
                    if not occ.runs or not has_conditions(program, slot):
                        continue
                    start = min(anticipated.get((pid, slot["id"], occ.start), occ.start), occ.start)
                    event = occ.end is None or is_start_stop(slot)
                    if event:
                        due = after is not None and after < start <= now
                    else:
                        due = start <= now < occ.end
                    k = ctx.gates.key(program, slot, occ.start)
                    if not due or book.outcome(k) is not None:
                        continue
                    until = self._condition_wait_until(program, slot, now)
                    started, why = self._read_conditions(program, slot) if until is None else (None, None)
                    if started is None:  # waiting (not started, not skipped) or a list not compiled yet
                        if until is not None:
                            waits.append(until)
                        if event:
                            pending = True
                        else:
                            undecided.add(pid)
                        continue
                    book.record(k, "started" if started else "skipped", now, why)
                    decided += 1
                    if event and awaited is not None and remember:
                        self._late.add(k)
            if pending and remember and after is not None:
                self._awaited[pid] = after
        if remember:
            self._undecided = undecided
        self._arm_condition_wait(waits)
        return decided

    def _condition_wait_until(self, program: dict, slot: dict, now: datetime) -> datetime | None:
        """Startup wait of a first read (spec § 5.6): None when it can read now, else when to look again. It reads
        once every cited entity is neither ``unavailable`` nor ``unknown`` (nor missing) and the longest ``for:`` of
        its lists has elapsed since the engine started, at most CONDITION_WAIT_MAX after that start."""
        limit = self._started_at + CONDITION_WAIT_MAX
        if now >= limit:
            return None
        lists = [self.conditions.get(program["id"], slot_id, raw)
                 for slot_id, raw in ((None, program.get("conditions")), (slot["id"], slot.get("conditions"))) if raw]
        lists = [item for item in lists if item is not None]
        for item in lists:
            for entity_id in item.entities:
                state = self.hass.states.get(entity_id)
                if state is None or state.state in UNAVAILABLE:
                    return limit  # an entity change resumes the decision sooner
        longest = max((item.max_for for item in lists), default=timedelta(0))
        # HA's ``for:`` holds only strictly after its duration: an entity on since the start reads true a second later.
        ready = self._started_at + longest + (FOR_MARGIN if longest else timedelta(0))
        return min(ready, limit) if now < ready else None

    def _arm_condition_wait(self, waits: list[datetime]) -> None:
        """Wake-up "condition wait": the nearest of the waiting reads; replaces the previous one."""
        if self._wait_timer:
            self._wait_timer()
            self._wait_timer = None
        if waits and not self._stopped:
            self._wait_timer = async_track_point_in_utc_time(self.hass, self._on_condition_wait, min(waits))

    @callback
    def _on_condition_wait(self, _now: datetime) -> None:
        self._wait_timer = None
        self._on_condition_change()

    def condition_pass(self) -> _Pass:
        """A view of the inputs for the readers outside the engine (the lights of the card, #62)."""
        return _Pass(self)

    def read_conditions(self, program: dict, slot: dict) -> tuple[bool | None, dict | None]:
        """``_read_conditions`` for the readers outside the engine: reads, records nothing."""
        return self._read_conditions(program, slot)

    def _read_conditions(self, program: dict, slot: dict) -> tuple[bool | None, dict | None]:
        """The program's list then the slot's (both must hold): (True, None), (False, reason of the first false
        or invalid condition, with ``list`` = ``program`` or ``slot``), or (None, None) when a list is not compiled."""
        for level, slot_id, raw in (("program", None, program.get("conditions")),
                                    ("slot", slot["id"], slot.get("conditions"))):
            if not raw:
                continue
            compiled = self.conditions.get(program["id"], slot_id, raw)
            if compiled is None:
                return None, None
            ok, why = compiled.evaluate()
            if not ok:
                return False, {**(why or {}), "list": level}
        return True, None

    @callback
    def _on_state(self, event: Event) -> None:
        if not self._ready:
            return
        if self.on_plan_change is not None and event.data["entity_id"] in self._source_entities:
            self.on_plan_change()
        now = dt_util.utcnow()
        if self._lock.locked() or self._deferred_states:
            # A pass is deciding from its own view of the inputs: handle this change right after it,
            # in arrival order, exactly as when a pass was one synchronous block.
            if not self._deferred_states:
                self.hass.async_create_task(self._async_drain_states())
            self._deferred_states.append((event, now))
            return
        for job in self._state_jobs(event, now):
            self.hass.async_create_task(self._async_locked(job))

    async def _async_locked(self, job: Callable[[], Awaitable[None]]) -> None:
        async with self._lock:
            await job()

    async def _async_drain_states(self) -> None:
        """Handle the state changes that arrived during a pass, one after the other."""
        async with self._lock:
            while self._deferred_states and not self._stopped:
                event, now = self._deferred_states.popleft()
                for job in self._state_jobs(event, now):
                    await job()
            self._deferred_states.clear()

    def _state_jobs(self, event: Event, now: datetime) -> Iterator[Callable[[], Awaitable[None]]]:
        """What a state change does, in order; each job runs with the engine lock held.

        Synchronous effects (condition values, timer) happen between the jobs, where the caller
        resumes the generator: right after the previous job was started (or awaited, once deferred).
        """
        entity_id = event.data["entity_id"]
        new: State | None = event.data.get("new_state")
        old: State | None = event.data.get("old_state")
        if entity_id == self.store.config.get("mode_selector") and (
                old is None or new is None or old.state != new.state
                or old.attributes.get("options") != new.attributes.get("options")):
            yield self._async_mode_changed_locked
        if entity_id == self._holiday_config()[0]:
            yield self._async_holiday_event
        self.anticipation.manual_change(entity_id, old, new, now)
        if entity_id.startswith("switch.") and (entry := er.async_get(self.hass).async_get(entity_id)) and entry.platform == "intelligent_heating_pilot":
            yield partial(self._async_recompute, "anticipation")
        if self._verifying and (owners := self._verifying.get(entity_id)):  # no cost without a pending check
            for owner in sorted(owners):
                yield partial(self._async_verify_event, owner, new, now)
        # Recover only pending owners whose actual target became commandable.
        # Ordinary state changes (including a button's last-press timestamp) never reapply.
        if new is None or (old is not None and old.state not in UNAVAILABLE):
            return
        for owner in self.managed_entities():
            rt = self.rt(owner)
            action = rt.get("target") or {}
            explicit = action.get("target_entity_id")
            unavailable = blocking_states(action, explicit or owner)
            if (
                (explicit or owner) == entity_id and rt.get("pending")
                and new.state not in unavailable
                and (old is None or old.state in unavailable)
            ):
                yield partial(self.async_apply, owner, "back_online")

    # ------------------------------------------------------------------ recompute

    async def async_recompute(self, reason: str, program_id: str | None = None, *,
                              profile_program_ids: set[str] | None = None) -> None:
        """Re-evaluate every managed entity and act on segment changes."""
        if not self._ready:
            return
        async with self._lock:
            await self._async_recompute(reason, program_id, profile_program_ids=profile_program_ids)

    async def _async_recompute(self, reason: str, program_id: str | None = None, *,
                               profile_program_ids: set[str] | None = None) -> None:
        """Body of :meth:`async_recompute`; the caller holds ``self._lock``.

        Decides from one view of the inputs taken at the start (:class:`_Pass`), in the same order
        and with the same rules as a single synchronous block, but hands the event loop back every
        ``YIELD_SLICE_S`` between entities (spec § 21).
        """
        if not self._ready or self._stopped:
            return
        self._slice_start = time.perf_counter()
        now = dt_util.utcnow()
        self._refresh_conditions()
        self._holiday_start_of_day(now)  # a new day takes its day-off flag once the entity settled
        waiting = self._holiday_settles_at(now) is not None
        affected = profile_program_ids if profile_program_ids is not None else ({program_id} if program_id else set())
        # A mode change never replays the one-shots of the programs it switched (see _sync_mode).
        excluded = set(affected) | self._mode_changed if reason == "profile" else set(self._mode_changed)
        self._mode_changed = set()
        ctx = _Pass(self)
        # Day off (issue #54): just after midnight, the programs with a day-off setting send nothing until the
        # entity settled (at most HOLIDAY_SETTLE_S); then their orders and one-shots of the wait go out at once.
        held = self._holiday_programs(ctx) if waiting else set()
        await self.anticipation.refresh(ctx, now, reason)
        last_tick = self.store.parse(self.store.runtime.get("last_tick")) or now
        for pid in held:
            self._held.setdefault(pid, last_tick)
        released = {pid: since for pid, since in self._held.items() if pid not in held}
        for pid in released:
            del self._held[pid]
        # Decision of the day (spec § 5.6), before the segments and the one-shots that depend on it.
        self._decide(ctx, now, held=held, since=released, excluded=excluded)
        held_entities = {e["entity_id"] for p in ctx.programs if p["id"] in held for e in p["entities"]}
        # A running occurrence waiting for its first read (spec § 5.6): its devices get nothing until it is decided.
        undecided = {e["entity_id"] for p in ctx.programs if p["id"] in self._undecided for e in p["entities"]}
        entities = sorted(ctx.owners)  # every managed entity
        segments: dict[str, Segment] = {}
        for entity_id in entities:
            segments[entity_id] = self.anticipation.overlay(ctx, entity_id, self._segment_in(ctx, entity_id, now), now)
            if not await self._pause():
                return
        completed_anticipations = {eid for eid in entities
            if (previous := self.rt(eid).get("segment")) and previous[0] in ("anticipation", "anticipation_manual")
            and not segments[eid].key[0].startswith("anticipation")
            and any(occ.start == now and (occ.end is None or is_start_stop(slot))
                for program in ctx.programs for occ, slot in occurrences_around(
                    active_profile(program, ctx.profiles), now, ctx.tz, ctx.sun,
                    program_id=program["id"], cache=ctx.occurrences, entity_id=eid, holiday=ctx.holiday))}
        await self._fire_one_shots(now, excluded | held, ctx=ctx, segments=segments, since=released)
        for entity_id in entities:
            if entity_id in held_entities:
                continue  # decided again when the wait ends
            if entity_id in undecided:
                if reason in REAPPLY_REASONS:
                    self._missed_reasons.setdefault(entity_id, reason)
                continue
            if entity_id in completed_anticipations:
                self._enter_segment(entity_id, segments[entity_id], list(segments[entity_id].key), now)
                continue  # normal one-shot just applied; do not undo it with the rest-of-time setting
            await self._process_entity(entity_id, self._missed_reasons.pop(entity_id, reason), now, affected,
                                       segments[entity_id], ctx.by_id)
            if not await self._pause():
                return
        self.store.runtime["last_tick"] = now.isoformat()
        self._persist()
        self._arm_timer(ctx.occurrences)
        await self._async_publish(ctx.occurrences)

    async def _async_publish(self, occurrences: OccurrenceCache) -> None:
        """Notify listeners, computing the program statuses (switch attributes) between yields first.

        The statuses are only used if nothing they read changed meanwhile and no other publication
        happened; otherwise the notification computes them itself, as before.
        """
        published = self._notifications
        ctx = _Pass(self, occurrences)
        statuses: dict[str, dict] = {}
        for program in ctx.programs:
            statuses[program["id"]] = self._program_status(ctx, program["id"])
            if not await self._pause():
                return
        current = published == self._notifications and ctx.still_current(self)
        self._notify_listeners(occurrences, statuses if current else None)

    async def _pause(self) -> bool:
        """Yield to the event loop once the current slice is used up; False once the engine stopped."""
        if time.perf_counter() - self._slice_start >= YIELD_SLICE_S:
            await asyncio.sleep(0)
            self._slice_start = time.perf_counter()
        return not self._stopped

    async def _process_entity(self, entity_id: str, reason: str, now: datetime, profile_program_ids: set[str],
                              seg: Segment | None = None, programs: dict[str, dict] | None = None) -> None:
        rt = self.rt(entity_id)
        if seg is None:
            seg = self.segment(entity_id, now)
        key = list(seg.key)
        changed = rt.get("segment") != key
        if not changed and reason not in REAPPLY_REASONS:
            return
        if reason == "modification" and not changed and rt.get("target") == seg.action:
            # D2 (#34): a save re-sends only to devices whose effective timeline changed at this instant
            # (segment identity or target). The device timelines are trimmed per device, so editing the
            # cover's slot leaves the thermostat's segment and target identical: no command, and its
            # manual change is kept. A change later in the day is applied at its own edge anyway.
            return

        if reason == "profile" and profile_program_ids and not changed and seg.program_id not in profile_program_ids:
            return  # a mode change only re-applies the programs it switched
        if programs is None:
            program = self.store.program(seg.program_id) if seg.program_id else None
        else:
            program = programs.get(seg.program_id) if seg.program_id else None
        reapply = program.get("reapply", True) if program else True
        skip = self._consume_skip(seg.program_id, now) if changed else False
        missed_end = self._missed_end(rt, seg)
        self._enter_segment(entity_id, seg, key, now)
        if skip:
            rt["suppressed"] = True
            return
        if reason in REAPPLY_REASONS and not reapply and not missed_end:
            rt["suppressed"] = True
            return
        await self.async_apply(entity_id, reason)

    def _missed_end(self, rt: dict, seg: Segment) -> bool:
        """A slot ended while Home Assistant was down: its end always runs (spec § 5.5)."""
        previous = rt.get("segment")
        return bool(previous and previous[0] == "slot" and not seg.in_slot and previous != list(seg.key))

    def _enter_segment(self, entity_id: str, seg: Segment, key: list, now: datetime) -> None:
        rt = self.rt(entity_id)
        previous_key = rt.get("segment")
        if previous_key != key or rt.get("target") != seg.action:
            self._cancel_task(entity_id)
            self._clear_verify(entity_id)
            # also journal a new target in the same segment (default or slot edited)
            self.store.record_segment({
                "at": now.isoformat(), "entity_id": entity_id, "segment": key,
                "program_id": seg.program_id, "slot_id": seg.slot_id, "action": seg.action,
            })
        rt["segment"] = key
        rt["target"] = seg.action
        rt.pop("suppressed", None)

    def _consume_skip(self, program_id: str | None, now: datetime) -> bool:
        if not program_id:
            return False
        prt = self.store.runtime["programs"].get(program_id, {})
        skip_at = self.store.parse(prt.get("skip_at"))
        if skip_at and now >= skip_at:
            prt["skip_consumed"] = True
            return True
        return False

    async def _fire_one_shots(self, now: datetime, excluded: set[str] | None = None, *,
                              ctx: _Pass | None = None, segments: dict[str, Segment] | None = None,
                              since: dict[str, datetime] | None = None) -> None:
        """Run the slots without an end whose time came since the last tick (spec § 5.2), and both events of
        the start / stop slots (issue #93).

        ``segments`` are the segments of this recompute at ``now`` (the same values a fresh
        lookup gives: sending an action changes none of their inputs). ``since``: programs whose
        one-shots waited (day-off settle, issue #54) and the tick they wait from.

        Start / stop slots: a pause and a disabled program block the start only; the end goes out at its time in
        a timed pause too. A conditional start needs its decision ``started``; an occurrence skipped by condition
        sends neither its start nor its end (spec § 5.6). Once a start went out, its end is committed in the runtime
        (``ends``) and goes out at its time whatever happens meanwhile (mode change, edit, program disabled,
        global suspension, restart).
        """
        last = self.store.parse(self.store.runtime.get("last_tick"))
        ctx = ctx or _Pass(self)
        late, self._late = self._late, set()  # decided after their time by the startup wait: due now
        if last is None:
            return
        excluded = excluded or set()
        since = since or {}
        # (moment, device, action, end to commit or None); sorted by time before sending (stable)
        due: list[tuple[datetime, str, dict, dict | None]] = []
        committed = self._due_ends(now)
        sent_ends = {(c["program_id"], c["slot_id"], c["at"], c["entity_id"]) for c in committed}
        due += [(self.store.parse(c["at"]) or now, c["entity_id"], c["action"], None) for c in committed]
        if ctx.vacation:
            await self._send_due(due)
            return

        def due_for(program: dict, eid: str, slot: dict, moment: datetime, event: str, occ) -> None:
            label_id = slot.get("end_label") if event == "end" else slot.get("label")
            if event == "end" and (program["id"], slot["id"], occ.end.isoformat(), eid) in sent_ends:
                return  # its committed copy just went out
            action = ctx.resolve(program, eid, label_id)
            if action is None:
                return
            seg = segments[eid] if segments is not None else self._segment_in(ctx, eid, now)
            higher = seg.in_slot and seg.program_id != program["id"] and self._priority(seg.program_id, ctx.by_id) < program.get("priority", DEFAULT_PRIORITY)
            if higher:  # skipped under a higher priority slot (Q-L)
                return
            end = None
            if event == "start" and is_start_stop(slot) and occ.end > now:
                end_action = ctx.resolve(program, eid, slot["end_label"])
                if end_action is not None:
                    end = {"program_id": program["id"], "slot_id": slot["id"], "entity_id": eid,
                           "at": occ.end.isoformat(), "label": slot["end_label"], "action": end_action}
            due.append((moment, eid, action, end))

        resumed = {pid: self.store.parse(at) for pid, at in (self.store.runtime.get("resumed") or {}).items()}

        def events(program: dict, occ, slot: dict, after: datetime, starts: bool) -> list[tuple[datetime, str]]:
            if not occ.runs or ctx.gates.skipped(program, slot, occ):
                return []
            if (since_resume := resumed.get(program["id"])) and occ.start < since_resume:
                starts = False
            found = []
            overdue = (late and occ.start <= now and (occ.end is None or occ.end > now)
                       and ctx.gates.key(program, slot, occ.start) in late)
            if (starts and (occ.end is None or is_start_stop(slot)) and (after < occ.start <= now or overdue)
                    and ctx.gates.running(program, slot, occ)):
                found.append((occ.start, "start"))
            if is_start_stop(slot) and after < occ.end <= now:
                found.append((occ.end, "end"))
            return found

        local_day = now.astimezone(ctx.tz).date()
        for program in ctx.programs:
            enabled = program.get("enabled", True)
            if program["id"] in excluded or not (enabled or program.get("paused_until")):
                continue
            profile = active_profile(program, ctx.profiles)
            eids = [entity["entity_id"] for entity in program["entities"]]
            after = min(since.get(program["id"], last), last)
            for delta in (-1, 0, 1):
                day = ctx.occurrences.entry(profile, local_day + timedelta(days=delta), ctx.tz, ctx.sun, program["id"],
                                            ctx.holiday)
                if not day.lists:  # one timeline for every device: same order as before lists existed
                    for occ, slot in day.all():
                        for moment, event in events(program, occ, slot, after, enabled):
                            for eid in eids:
                                due_for(program, eid, slot, moment, event, occ)
                    continue
                # Per-device timelines (#34): a one-shot of the cover inside a thermostat slot runs for
                # the cover, a one-shot never reaches a device it does not apply to.
                found = [(moment, index, eid, slot, event, occ) for index, eid in enumerate(eids)
                         for occ, slot in day.device(eid) for moment, event in events(program, occ, slot, after, enabled)]
                found.sort(key=lambda item: (item[0], item[1]))  # by time, then program order of devices
                for moment, _index, eid, slot, event, occ in found:
                    due_for(program, eid, slot, moment, event, occ)
        await self._send_due(due)
        for pid in [pid for pid in resumed if pid not in excluded]:
            self.store.runtime["resumed"].pop(pid, None)
        for prt in self.store.runtime["programs"].values():
            if prt.pop("skip_consumed", False):
                prt.pop("skip_at", None)

    async def _send_due(self, due: list[tuple[datetime, str, dict, dict | None]]) -> None:
        """Send the events of a tick in time order; a start / stop start commits its end once sent."""
        for _moment, eid, action, end in sorted(due, key=lambda item: item[0]):
            if end is not None and end not in self.store.runtime.setdefault("ends", []):
                self.store.runtime["ends"].append(end)
            await self._async_send(eid, action, "one_shot", oneshot=True)

    def _due_ends(self, now: datetime) -> list[dict]:
        """Committed ends (issue #93) whose time came: taken out of the runtime, to be sent now."""
        ends = self.store.runtime.get("ends") or []
        due = [end for end in ends if (self.store.parse(end.get("at")) or now) <= now]
        if due:
            self.store.runtime["ends"] = [end for end in ends if end not in due]
        return due

    def committed_ends(self, program_id: str | None = None) -> list[dict]:
        """Ends waiting to go out (issue #93), without their action: ``{entity_id, at, label, slot_id}``."""
        return [{"entity_id": e["entity_id"], "at": e["at"], "label": e["label"], "slot_id": e["slot_id"]}
                for e in self.store.runtime.get("ends") or [] if program_id is None or e["program_id"] == program_id]

    def _priority(self, program_id: str | None, programs: dict[str, dict] | None = None) -> int:
        if programs is not None:
            program = programs.get(program_id) if program_id else None
        else:
            program = self.store.program(program_id) if program_id else None
        return program.get("priority", DEFAULT_PRIORITY) if program else DEFAULT_PRIORITY

    # ------------------------------------------------------------------ timer

    @callback
    def _arm_timer(self, occurrences: OccurrenceCache | None = None) -> None:
        if self._timer:
            self._timer()
            self._timer = None
        if self._stopped:
            return
        now = dt_util.utcnow()
        candidates = [
            next_transition(self.store.programs, now, self.tz, self.sun, active_profiles=self._profiles(),
                            cache=occurrences, holiday=self.holiday_view(now)),
            self.anticipation.next_transition(now),
            self._next_local_midnight(now),
            self._holiday_settles_at(now),
        ]
        candidates += [self.store.parse(end.get("at")) for end in self.store.runtime.get("ends") or []]
        for rt in self.store.runtime["entities"].values():
            candidates.append(self.store.parse(rt.get("retry_at")))
            candidates.append(self.store.parse(rt.get("notify_at")))
        moments = [c for c in candidates if c is not None]
        if not moments:
            return
        wake = max(min(moments), now + timedelta(seconds=1))
        self._timer = async_track_point_in_utc_time(self.hass, self._async_on_timer, wake)

    def _next_local_midnight(self, now: datetime) -> datetime:
        local = now.astimezone(self.tz)
        tomorrow = (local + timedelta(days=1)).date()
        return datetime(tomorrow.year, tomorrow.month, tomorrow.day, tzinfo=self.tz).astimezone(dt_util.UTC)

    async def _async_on_timer(self, _now: datetime) -> None:
        self._timer = None
        async with self._lock:
            now = dt_util.utcnow()
            for entity_id, rt in list(self.store.runtime["entities"].items()):
                retry_at = self.store.parse(rt.get("retry_at"))
                if retry_at and now >= retry_at:
                    rt.pop("retry_at", None)
                    await self._async_retry(entity_id)
                notify_at = self.store.parse(rt.get("notify_at"))
                if notify_at and now >= notify_at:
                    rt.pop("notify_at", None)
                    if rt.get("pending"):
                        self._notify_unavailable(entity_id)
            await self._async_recompute("timer")

    # ------------------------------------------------------------------ actions

    async def async_apply(self, entity_id: str, reason: str) -> None:
        """Send the action of the entity's current segment (single task in flight per entity)."""
        action = self.rt(entity_id).get("target")
        if action is None:
            return
        await self._async_send(entity_id, action, reason)

    def _cancel_task(self, entity_id: str) -> None:
        self._action_generations[entity_id] = self._action_generations.get(entity_id, 0) + 1
        if task := self._tasks.pop(entity_id, None):
            task.cancel()

    async def _async_send(self, entity_id: str, action: dict, reason: str, oneshot: bool = False) -> None:
        rt = self.rt(entity_id)
        self._cancel_task(entity_id)
        target_entity_id = action.get("target_entity_id", entity_id)
        state = self.hass.states.get(target_entity_id)
        unavailable = blocking_states(action, target_entity_id)
        if state is None or state.state in unavailable:
            if not oneshot:
                rt["pending"] = True
                self._schedule_notify(entity_id)
            self._log(entity_id, "waiting_unavailable", {"reason": reason})
            return
        segment = rt.get("segment")
        generation = self._action_generations[entity_id]
        task = self.hass.async_create_task(
            self._async_send_call(entity_id, action, reason, segment, oneshot, generation)
        )
        # HA may eagerly complete the coroutine before async_create_task returns.
        if not task.done():
            self._tasks[entity_id] = task

    async def _async_send_call(
        self, entity_id: str, action: dict, reason: str, segment: Any, oneshot: bool,
        generation: int | None = None,
    ) -> None:
        rt = self.rt(entity_id)
        if generation is None:
            generation = self._action_generations.get(entity_id, 0)
        try:
            if not oneshot and rt.get("segment") != segment:
                return  # segment changed meanwhile: this action is stale (spec § 5.1)
            call = call_for(entity_id, action, self.hass.states.get)
            # Home Assistant adds the target to the data it receives: journal a separate copy.
            applied_action = ({**{key: value for key, value in action.items() if key != "data_sources"},
                               "data": call.service_data()}
                              if action["kind"] == "service" and action.get("data_sources") else action)
            before = None if oneshot or not call.target_entity_id else self.hass.states.get(call.target_entity_id)
            requested = checked_values(call.service_data(), before)
            seen = {key: before.attributes[key] for key in requested}
            await self.hass.services.async_call(
                call.domain, call.service, call.service_data(), blocking=True,
                target={"entity_id": call.target_entity_id} if call.as_target else None,
            )
            if self._action_generations.get(entity_id, 0) != generation:
                return  # a cancellation-resistant service completed for an obsolete task
            if segment and segment[0] == "anticipation":
                for record in self.anticipation.records:
                    if record["entity_id"] == entity_id and record["program_id"] == segment[1] and record["slot_id"] == segment[2] and record["at"] == segment[3]:
                        record.setdefault("actual_start", dt_util.utcnow().isoformat())
                        if record.get("end_label") and record.get("end"):
                            program = self.store.program(record["program_id"])
                            end_action = self.resolve(program, entity_id, record["end_label"]) if program else None
                            end = {"program_id": record["program_id"], "slot_id": record["slot_id"],
                                   "entity_id": entity_id, "at": record["end"],
                                   "label": record["end_label"], "action": end_action}
                            if end_action and end not in self.store.runtime.setdefault("ends", []):
                                self.store.runtime["ends"].append(end)
                        self.store.save_runtime()
        except asyncio.CancelledError:
            raise
        except ServiceValidationError as err:
            if self._action_generations.get(entity_id, 0) != generation:
                return
            # The device refuses this action: retrying cannot help.
            _LOGGER.warning("Action %s refused by %s: %s", action, entity_id, err)
            rt.pop("service_retry", None)
            rt.pop("retry_at", None)
            self._notify_failure(entity_id, action, await async_reason(self.hass, err))
            self._persist()
            return
        except Exception as err:  # noqa: BLE001 - other failures are retried with a backoff
            if self._action_generations.get(entity_id, 0) != generation:
                return
            _LOGGER.warning("Applying %s to %s failed: %s", action, entity_id, err)
            self._schedule_retry(entity_id, action, reason, segment, oneshot)
            return
        finally:
            if self._tasks.get(entity_id) is asyncio.current_task():
                self._tasks.pop(entity_id, None)
        rt.pop("pending", None)
        rt.pop("notify_at", None)
        rt.pop("service_retry", None)
        persistent_notification.async_dismiss(self.hass, f"{DOMAIN}_{entity_id}_failed")
        if reason not in ("retry", "verify_retry"):  # one logbook entry per decision, not per attempt
            self._log(entity_id, "applied", {"action": applied_action, "reason": reason})
        self.store.record_segment({
            "at": dt_util.utcnow().isoformat(), "entity_id": entity_id, "sent": True,
            "action": applied_action, "reason": reason,
        })
        self._start_verify(entity_id, call.target_entity_id, action, segment, requested, seen, reason)
        self._persist()

    # ------------------------------------------------------------------ verify and retry (spec § 5.8)

    def _clear_verify(self, owner: str, status: str | None = None) -> None:
        """Forget the pending check of an owner; ``status`` stays visible (ok after a recovery, manual)."""
        if cancel := self._verify_timers.pop(owner, None):
            cancel()
        rt = self.rt(owner)
        if verify := rt.pop("verify", None):
            owners = self._verifying.get(verify["entity_id"])
            if owners:
                owners.discard(owner)
                if not owners:
                    del self._verifying[verify["entity_id"]]
        if status:
            rt["verification"] = status
        else:
            rt.pop("verification", None)

    def _start_verify(self, owner: str, entity_id: str, action: dict, segment: Any, requested: dict,
                      seen: dict, reason: str) -> None:
        previous = self.rt(owner).get("verify")
        tries = previous["tries"] if previous and reason == "verify_retry" else 0
        last_try = previous["last_try"] if previous and reason == "verify_retry" else None
        self._clear_verify(owner, "pending" if reason == "verify_retry" else None)
        if not requested:
            self._clear_verify(owner)
            return  # nothing in the action can be read back (scene, open/close...): never verified
        self.rt(owner)["verify"] = {
            "entity_id": entity_id, "segment": segment, "action": action, "requested": requested,
            "seen": seen, "tries": tries, "last_try": last_try, "checked": False,
        }
        self._verifying.setdefault(entity_id, set()).add(owner)
        self._verify_timers[owner] = async_track_point_in_utc_time(
            self.hass, partial(self._on_verify_settle, owner, segment),
            dt_util.utcnow() + timedelta(seconds=VERIFY_SETTLE_S))

    def _verify_outcome(self, owner: str, state: State | None) -> str | None:
        """ok / manual / None (still not applied), or "stale" when the decision it checks is gone."""
        rt = self.rt(owner)
        verify = rt.get("verify")
        if (not verify or rt.get("segment") != verify["segment"] or rt.get("target") != verify["action"]
                or rt.get("suppressed")):
            return "stale"
        if state is None or state.state in UNAVAILABLE:
            return None
        attributes = state.attributes
        if all(same_value(value, attributes.get(key)) for key, value in verify["requested"].items()):
            return "ok"
        if any(not same_value(value, attributes.get(key)) and not same_value(verify["seen"].get(key), attributes.get(key))
               for key, value in verify["requested"].items()):
            return "manual"  # it moved elsewhere by itself: someone else decided, do not force
        return None

    @callback
    def _on_verify_settle(self, owner: str, segment: Any, _now: datetime) -> None:
        """One check, a few seconds after a successful call."""
        self._verify_timers.pop(owner, None)
        rt = self.rt(owner)
        verify = rt.get("verify")
        if self._stopped or not verify or verify["segment"] != segment:
            return
        verify["checked"] = True
        outcome = self._verify_outcome(owner, self.hass.states.get(verify["entity_id"]))
        if outcome is None:
            state = self.hass.states.get(verify["entity_id"])
            if state is not None:
                verify["seen"] = {key: state.attributes.get(key) for key in verify["requested"]}
            rt["verification"] = "pending"
            _LOGGER.warning("%s did not take %s (%s): will retry when it changes", owner, verify["requested"],
                            verify["entity_id"])
            self._log(owner, "unverified", {"requested": verify["requested"], "seen": verify["seen"]})
            self._persist()
            self._notify_listeners()
        else:
            self._finish_verify(owner, outcome, was_pending=rt.get("verification") == "pending")

    def _finish_verify(self, owner: str, outcome: str, *, was_pending: bool) -> None:
        if outcome == "stale":
            self._clear_verify(owner)
        elif outcome == "manual":
            self._clear_verify(owner, "manual")
        else:  # ok: only worth showing after a recovery
            self._clear_verify(owner, "ok" if was_pending else None)
        self._persist()
        self._notify_listeners()

    async def _async_verify_event(self, owner: str, state: State | None, now: datetime) -> None:
        """A watched entity changed while its last call is unverified: finish, drop or re-send."""
        rt = self.rt(owner)
        verify = rt.get("verify")
        if not verify or not verify["checked"]:
            return  # the settle check has not run yet
        outcome = self._verify_outcome(owner, state)
        if outcome is not None:
            self._finish_verify(owner, outcome, was_pending=True)
            return
        last_try = self.store.parse(verify["last_try"])
        if (verify["tries"] >= VERIFY_MAX_TRIES
                or (last_try and (now - last_try).total_seconds() < VERIFY_MIN_INTERVAL_S)):
            return
        verify["tries"] += 1
        verify["last_try"] = now.isoformat()
        await self._async_send(owner, rt["target"], "verify_retry")

    def _schedule_retry(self, entity_id: str, action: dict, reason: str, segment: Any, oneshot: bool) -> None:
        """A service call failed: try again after 1, 2, 5, 10, 15 min, then give up."""
        rt = self.rt(entity_id)
        attempt = rt.get("service_retry", {}).get("attempt", 0) if reason == "retry" else 0
        if attempt >= len(RETRY_STEPS):
            rt.pop("service_retry", None)
            rt.pop("retry_at", None)
            self._notify_failure(entity_id, action)
        else:
            rt["service_retry"] = {"action": action, "attempt": attempt + 1, "segment": segment, "oneshot": oneshot}
            rt["retry_at"] = (dt_util.utcnow() + timedelta(minutes=RETRY_STEPS[attempt])).isoformat()
        self._persist()
        self._arm_timer()

    async def _async_retry(self, entity_id: str) -> None:
        rt = self.rt(entity_id)
        retry = rt.get("service_retry")
        if not retry:
            return
        if not retry.get("oneshot") and rt.get("segment") != retry.get("segment"):
            rt.pop("service_retry", None)  # the segment changed: this action is stale
            return
        await self._async_send(entity_id, retry["action"], "retry", oneshot=bool(retry.get("oneshot")))

    def _schedule_notify(self, entity_id: str) -> None:
        rt = self.rt(entity_id)
        if not rt.get("notify_at"):
            delay = timedelta(minutes=self.options.get("notify_delay_min", 30))
            rt["notify_at"] = (dt_util.utcnow() + delay).isoformat()

    def _notify_unavailable(self, entity_id: str) -> None:
        action = self.rt(entity_id).get("target") or {}
        target_entity_id = action.get("target_entity_id", entity_id)
        persistent_notification.async_create(
            self.hass, message(self.hass, "unavailable", entity=target_entity_id),
            title="Weekly Planner", notification_id=f"{DOMAIN}_{entity_id}_failed")
        self._log(entity_id, "failed", {"action": self.rt(entity_id).get("target")})

    def _notify_failure(self, entity_id: str, action: dict, reason: str | None = None) -> None:
        persistent_notification.async_create(
            self.hass,
            message(self.hass, "failed", entity=entity_id, action=action.get("service") or action.get("scene"))
            + (f" {reason}" if reason else ""),
            title="Weekly Planner",
            notification_id=f"{DOMAIN}_{entity_id}_failed",
        )
        self._log(entity_id, "failed", {"action": action})

    # ------------------------------------------------------------------ commands

    async def async_apply_now(self, program_id: str) -> dict[str, Any]:
        """Send what the devices of one program should be doing now (resynchronisation, spec § 5.8)."""
        return await self.async_resync(program_id)

    async def async_plan_resync(self, program_id: str | None = None) -> list[dict[str, Any]]:
        """What a resynchronisation would send (``send`` true) or leave alone (with a ``reason``), nothing is sent.

        One entry per device of the program (every program with ``program_id`` None), highest priority
        program first. The same definition of the expected state serves the configuration step and the
        ``apply_now`` service (see ``resync.expected_state``).
        """
        now = dt_util.utcnow()
        programs = self.store.programs
        profiles = self._profiles()
        vacation = bool(self.store.config.get("vacation"))
        cache = OccurrenceCache()
        # An undecided running slot (or a one-shot of the last 24 h) is read once now and recorded; a decided one
        # keeps its decision, so a skipped slot is never replayed (spec § 5.6).
        if self._decide(_Pass(self), now, held=set(self._held), since={p["id"]: now - ONE_SHOT_WINDOW for p in programs},
                        remember=False):
            self.store.save_runtime()
        gate = Gates(self.store.runtime, self.tz).running
        items: list[dict[str, Any]] = []
        seen: set[str] = set()
        sent_calls: set[tuple] = set()
        for program in sorted(programs, key=lambda p: (p.get("priority", DEFAULT_PRIORITY), p.get("created_at", ""))):
            for entity in program["entities"]:
                eid = entity["entity_id"]
                if eid in seen:
                    continue
                if program_id is not None and not any(
                        p["id"] == program_id and any(e["entity_id"] == eid for e in p["entities"]) for p in programs):
                    continue
                seen.add(eid)
                decision = expected_state(eid, programs, self.resolve, now, self.tz, self.sun,
                                          gate, vacation=vacation, active_profiles=profiles, cache=cache,
                                          holiday=self.holiday_view(now))
                decision = await settle_manual_change(decision, eid, now, self.history)
                item: dict[str, Any] = {"entity_id": eid, "send": False, "reason": decision.reason}
                expected = decision.expected
                if expected is not None:
                    item.update(program_id=expected.program_id, slot_id=expected.slot_id, label=expected.label,
                                kind=expected.kind, action=expected.action,
                                start=expected.start.isoformat() if expected.start else None)
                    target = expected.action.get("target_entity_id", eid)
                    state = self.hass.states.get(target)
                    unavailable = blocking_states(expected.action, target)
                    if program_id is not None and expected.program_id != program_id:
                        item["reason"] = "other_program"
                    elif state is None or state.state in unavailable:
                        item["reason"] = "unavailable"
                    else:
                        key = self._command_key(eid, expected.action)
                        if key in sent_calls:  # never the same command twice to the same device in a batch
                            item["reason"] = "duplicate"
                        else:
                            sent_calls.add(key)
                            item["send"] = True
                items.append(item)
        return items

    def _command_key(self, entity_id: str, action: dict) -> tuple:
        try:
            call = call_for(entity_id, action, self.hass.states.get)
            return (call.target_entity_id, call.domain, call.service, repr(sorted(call.service_data().items())))
        except Exception:  # noqa: BLE001 - an action that cannot be built is compared as it is
            return (entity_id, repr(sorted(action.items(), key=lambda kv: kv[0])))

    async def async_resync(self, program_id: str | None = None) -> dict[str, Any]:
        """Plan, then send one command per device, spaced; returns ``{"sent": [...], "skipped": [...]}``."""
        plan = await self.async_plan_resync(program_id)
        sent: list[str] = []
        for item in (i for i in plan if i["send"]):
            if sent:
                await asyncio.sleep(RESYNC_SPACING_S)
            async with self._lock:
                await self._async_resync_one(item)
            sent.append(item["entity_id"])
        return {"sent": sent,
                "skipped": [{"entity_id": i["entity_id"], "reason": i["reason"]} for i in plan if not i["send"]]}

    async def _async_resync_one(self, item: dict[str, Any]) -> None:
        eid, action = item["entity_id"], item["action"]
        if item["kind"] == "one_shot":  # an event: no segment change, never pending, never verified
            await self._async_send(eid, action, "resync", oneshot=True)
        else:  # the running schedule or default: the entity enters its current segment and verifies as usual
            seg = self.segment(eid)
            self._enter_segment(eid, seg, list(seg.key), dt_util.utcnow())
            await self._async_send(eid, action, "resync")
        task = self._tasks.get(eid)
        if task is not None:
            await asyncio.wait({task}, timeout=RESYNC_CALL_TIMEOUT_S)

    def skip_next(self, program_id: str, cancel: bool = False) -> None:
        prt = self.store.runtime["programs"].setdefault(program_id, {})
        if cancel:
            prt.pop("skip_at", None)
        else:
            program = self.store.program(program_id)
            nxt = next_transition([program], dt_util.utcnow(), self.tz, self.sun,
                                  active_profiles=self._profiles(), holiday=self.holiday_view()) if program else None
            if nxt:
                prt["skip_at"] = nxt.isoformat()
        self._persist()
        self._notify_listeners()

    async def async_set_enabled(self, program_id: str, enabled: bool) -> None:
        async with self._lock:
            await self._async_set_enabled(program_id, enabled)

    async def _async_set_enabled(self, program_id: str, enabled: bool, *, keep_pause: bool = False) -> None:
        """Enable or suspend one program; a manual change ends any timed pause (``keep_pause``: it starts one)."""
        program = self.store.program(program_id)
        if not program:
            return
        program_paused_until = program.get("paused_until")
        paused = program_paused_until is not None
        if not keep_pause:
            program.pop("paused_until", None)
        if program.get("enabled", True) == enabled:
            if paused and not keep_pause:
                self.store.save_config()
                self._sync_pauses()
                self._notify_listeners()
            return
        entities = [e["entity_id"] for e in program["entities"]]
        defaults = {eid: self.resolve(program, eid, default_label(program, eid)) for eid in entities}
        program["enabled"] = enabled
        if enabled:  # one-shots missed while suspended are never replayed: starts count from the resume on
            now = dt_util.utcnow()
            until = dt_util.parse_datetime(program_paused_until) if program_paused_until else None
            self.store.runtime.setdefault("resumed", {})[program_id] = min(until or now, now).isoformat()
        self.store.save_config()
        self._sync_pauses()
        if not self._ready:
            # Publish configuration immediately, but keep device actions behind startup stabilization.
            self._notify_listeners()
            return
        if enabled:
            await self._async_recompute("enable")
            return
        # deactivation: the program's own default applies once to entities it frees (Q-J)
        now = dt_util.utcnow()
        for eid in entities:
            seg = self.segment(eid, now)
            if seg.key[0] == "free":
                self._enter_segment(eid, seg, list(seg.key), now)
                if defaults[eid]:
                    self.rt(eid)["target"] = defaults[eid]
                    await self.async_apply(eid, "disable")
                    self.rt(eid)["target"] = None
        await self._async_recompute("disable")

    async def async_pause(self, program_id: str, days: int | None, hours: int | None = None) -> None:
        """Suspend one program for ``days`` x 24 h + ``hours`` from now (neither given: cancel its pause and resume it now)."""
        for value in (days, hours):
            if value is not None and (isinstance(value, bool) or not isinstance(value, int) or value < 0):
                raise validation_error("pause_range", max_days=str(MAX_PAUSE_DAYS))
        total = (days or 0) * 24 + (hours or 0) if (days is not None or hours is not None) else None
        if total is not None and not 1 <= total <= MAX_PAUSE_DAYS * 24:
            raise validation_error("pause_range", max_days=str(MAX_PAUSE_DAYS))
        async with self._lock:
            program = self.store.program(program_id)
            if not program:
                raise validation_error("unknown_program")
            if total is None:
                if program.get("paused_until"):  # only a pause is cancelled; a plain suspension stays
                    await self._async_set_enabled(program_id, True)
                return
            program["paused_until"] = (dt_util.utcnow() + timedelta(hours=total)).isoformat()
            if program.get("enabled", True):
                await self._async_set_enabled(program_id, False, keep_pause=True)  # default applied once
            else:
                self.store.save_config()
                self._sync_pauses()
                self._notify_listeners()

    @callback
    def _sync_pauses(self) -> None:
        """One timer per paused program, at its stored resume time (a past time fires at once)."""
        wanted = {p["id"]: p["paused_until"] for p in self.store.programs if p.get("paused_until")}
        for pid in [pid for pid, (until, _) in self._pause_timers.items() if wanted.get(pid) != until]:
            self._pause_timers.pop(pid)[1]()
        if self._stopped:
            return
        for pid, until in wanted.items():
            if pid not in self._pause_timers:
                self._pause_timers[pid] = (until, async_track_point_in_utc_time(
                    self.hass, partial(self._on_pause_end, pid, until), dt_util.parse_datetime(until)))

    @callback
    def _on_pause_end(self, program_id: str, until: str, _now: datetime) -> None:
        self._pause_timers.pop(program_id, None)
        self.hass.async_create_task(self._async_end_pause(program_id, until))

    async def _async_end_pause(self, program_id: str, until: str) -> None:
        async with self._lock:
            program = self.store.program(program_id)
            if program and program.get("paused_until") == until:  # not changed or cancelled meanwhile
                await self._async_set_enabled(program_id, True)

    async def async_set_vacation(self, on: bool) -> None:
        async with self._lock:
            await self._async_set_vacation(on)

    async def _async_set_vacation(self, on: bool) -> None:
        if bool(self.store.config.get("vacation")) == on:
            return
        if on:
            now = dt_util.utcnow()
            plan = {}
            for eid in sorted(self.managed_entities()):
                owners = sorted((p for p in self.store.programs if p.get("enabled", True)
                                 and any(e["entity_id"] == eid for e in p["entities"])),
                                key=lambda p: (p.get("priority", DEFAULT_PRIORITY), p.get("created_at", "")))
                if owners:
                    plan[eid] = self.resolve(owners[0], eid, default_label(owners[0], eid))
            self.store.config["vacation"] = True
            self.store.save_config()
            for eid, action in plan.items():
                seg = self.segment(eid, now)
                self._enter_segment(eid, seg, list(seg.key), now)
                if action:
                    self.rt(eid)["target"] = action
                    await self.async_apply(eid, "vacation")
            await self._async_recompute("vacation_on")
        else:
            self.store.config["vacation"] = False
            self.store.save_config()
            await self._async_recompute("vacation_off")

    # ------------------------------------------------------------------ global mode

    def mode_options(self) -> list[str]:
        """Options of the selector (its ``options`` attribute); empty without selector or state."""
        selector = self.store.config.get("mode_selector")
        state = self.hass.states.get(selector) if selector else None
        options = state.attributes.get("options") if state else None
        return [o for o in options if isinstance(o, str)] if isinstance(options, list) else []

    @property
    def active_mode(self) -> str | None:
        """Name of the active global mode; None without selector, or when no mode is known and no default is set."""
        return self._mode

    @property
    def mode_available(self) -> bool:
        """A selector is configured and its state is usable now."""
        return bool(self.store.config.get("mode_selector")) and not self._mode_lost

    def _remembered_mode(self) -> str | None:
        config = self.store.config
        if not config.get("mode_selector"):
            return None
        return self.store.runtime.get("last_mode") or config.get("default_mode")

    def _sync_mode(self) -> set[str]:
        """Read the selector and set the active mode; returns the programs whose profile changed.

        Selector state -> mode name. An unavailable, unknown or unmapped state (not one of the selector
        options) keeps the last valid mode (``last_mode`` in the runtime, so it survives a restart); with
        none known the ``default_mode`` is used. One log line when the selector is lost, one when it returns.
        """
        config, runtime = self.store.config, self.store.runtime
        selector = config.get("mode_selector")
        if not selector:
            self._mode, self._mode_lost = None, False
            if [runtime.pop(key, None) for key in ("last_mode", "mode_options_seen", "mode_renames", "mode_follow_lost")] != [None] * 4:
                self.store.save_runtime()
        else:
            state = self.hass.states.get(selector)
            raw = state.state if state else None
            options = state.attributes.get("options") if state else None
            self._track_options(options)
            valid = (raw is not None and raw not in UNAVAILABLE
                     and (not isinstance(options, list) or raw in options))
            if valid:
                if self._mode_lost:
                    _LOGGER.info("Mode selector %s is back, mode %s", selector, raw)
                    self._mode_lost = False
                if runtime.get("last_mode") != raw:
                    runtime["last_mode"] = raw
                    self.store.save_runtime()
                self._mode = raw
            else:
                if not self._mode_lost:
                    self._mode_lost = True
                    _LOGGER.warning("Mode selector %s has no usable state (%s), keeping mode %s",
                                    selector, raw, self._remembered_mode())
                self._mode = self._remembered_mode()
        new = self._profiles()
        changed = {pid for pid, profile in new.items() if pid in self._last_profiles and self._last_profiles[pid] != profile}
        self._last_profiles = new
        self._mode_changed |= changed
        self._sync_orphan_issue()
        return changed

    def _track_options(self, options: Any) -> None:
        """Remember the selector options; an unambiguous rename moves the schedules to the new name.

        Only one option renamed (see ``unambiguous_rename``) is followed; every other change is left alone:
        the profiles that match no option stay, inactive, and a correspondence is proposed to the user.
        """
        if not isinstance(options, list) or not options or not all(isinstance(o, str) for o in options):
            return
        runtime = self.store.runtime
        seen = runtime.get("mode_options_seen")
        if seen == options:
            return
        runtime["mode_options_seen"] = list(options)
        self.store.save_runtime()
        if not isinstance(seen, list) or self.store.read_only:
            return
        found = unambiguous_rename(seen, options, self.store.programs)
        if found is None:
            return
        old, new = found
        renamed, _skipped = rename_profile(self.store.programs, old, new)
        self._rename_bookkeeping(old, new)
        records = runtime.setdefault("mode_renames", [])
        records.append({"old": old, "new": new, "at": dt_util.utcnow().isoformat()})
        del records[:-MAX_RENAMES]
        self.store.save_config()
        _LOGGER.info("Mode %s was renamed %s: the schedules of %d program(s) moved with it", old, new, len(renamed))

    def _rename_bookkeeping(self, old: str, new: str) -> None:
        """The default mode and the remembered mode follow a renamed mode."""
        config, runtime = self.store.config, self.store.runtime
        if config.get("default_mode") == old:
            config["default_mode"] = new
        if runtime.get("last_mode") == old:
            runtime["last_mode"] = new

    def mode_orphans(self) -> list[str]:
        """Modes of the programs that match no option of the selector; empty while its options are unknown."""
        if not self.mode_available:
            return []
        return orphan_modes(self.store.programs, self.mode_options())

    def mode_proposals(self) -> list[dict]:
        if not self.mode_available:
            return []
        return mode_proposals(self.store.programs, self.mode_options())

    def mode_renames(self) -> list[dict]:
        return list(self.store.runtime.get("mode_renames", []))

    def mode_follow_lost(self) -> list[dict]:
        """Modes that stopped following a mode that went away (they kept a copy of its last schedules)."""
        return list(self.store.runtime.get("mode_follow_lost", []))

    async def async_set_mode_follow(self, program_id: str, mode: str, follows: str | None) -> dict | None:
        """Make ``mode`` follow ``follows`` in a program, or (``None``) stop following with a copy of the schedules
        of the source (docs/adr/0002). Returns the saved program, None for an unknown program; ``ValueError`` when refused."""
        async with self._lock:
            program = self.store.program(program_id)
            if program is None:
                return None
            options = self.mode_options()
            if options and mode not in options and not any(p["name"] == mode for p in program["profiles"]):
                raise ValueError(f"'{mode}' is not a mode of the selector")
            saved = set_follow(program, mode, follows)
            saved["revision"] = program.get("revision", 0) + 1
            self.store.programs[self.store.programs.index(program)] = saved
            self.store.save_config()
            # Only the active mode's own effective schedules can change what the devices must do now.
            await self._async_config_changed(reapply=mode == self._mode)
            return saved

    def _sync_orphan_issue(self) -> None:
        """Repair issue ``mode_option_missing``: created or updated only when the orphan list changes."""
        orphans = self.mode_orphans()
        proposals = self.mode_proposals()
        key = (tuple(orphans), tuple(proposals[0]["candidates"]) if proposals else ())
        if key == self._orphan_key:
            return
        self._orphan_key = key
        if not orphans:
            ir.async_delete_issue(self.hass, DOMAIN, "mode_option_missing")
            return
        ir.async_create_issue(
            self.hass, DOMAIN, "mode_option_missing", is_fixable=False, severity=ir.IssueSeverity.WARNING,
            translation_key="mode_option_missing",
            translation_placeholders={"modes": ", ".join(orphans), "options": ", ".join(key[1]) or "-"},
        )

    async def async_resolve_mode(self, old: str, new: str | None) -> tuple[list[str], list[str]]:
        """Match mode ``old`` (no option) to option ``new``, or delete it everywhere (``new`` None).

        Returns ``(program ids changed, program ids skipped)``.
        """
        async with self._lock:
            if new is None:
                lost = detach_followers(self.store.programs, old)  # the modes that followed it keep a copy
                if lost:
                    records = self.store.runtime.setdefault("mode_follow_lost", [])
                    records.append({"source": old, "modes": sorted({item["mode"] for item in lost}),
                                    "programs": sorted({item["program_id"] for item in lost}),
                                    "at": dt_util.utcnow().isoformat()})
                    del records[:-MAX_RENAMES]
                    self.store.save_runtime()
                done, skipped = delete_profile(self.store.programs, old)
                done = sorted(set(done) | {item["program_id"] for item in lost})
            else:
                done, skipped = rename_profile(self.store.programs, old, new)
                if done:
                    self._rename_bookkeeping(old, new)
            if done:
                self.store.save_config()
            await self._async_config_changed(reapply=False)
            return done, skipped

    async def async_undo_mode_rename(self, new: str) -> dict | None:
        """Reverse the latest recorded rename to ``new``; None when there is none."""
        async with self._lock:
            records = self.store.runtime.get("mode_renames", [])
            record = next((r for r in reversed(records) if r["new"] == new), None)
            if record is None:
                return None
            records.remove(record)
            rename_profile(self.store.programs, new, record["old"])
            if self.store.config.get("default_mode") == new:
                self.store.config["default_mode"] = record["old"]
            if self.store.runtime.get("last_mode") == new:
                self.store.runtime["last_mode"] = record["old"]
            self.store.save_runtime()
            self.store.save_config()
            await self._async_config_changed(reapply=False)
            return record

    async def async_dismiss_mode_rename(self, new: str) -> bool:
        """Forget the rename records to ``new`` (the notice goes away for everybody, the rename stays); False when none."""
        async with self._lock:
            records = self.store.runtime.get("mode_renames", [])
            kept = [r for r in records if r["new"] != new]
            if len(kept) == len(records):
                return False
            self.store.runtime["mode_renames"] = kept
            self.store.save_runtime()
            self._notify_listeners()
            return True

    async def _async_mode_changed_locked(self) -> None:
        """The selector changed state or options; the caller holds the engine lock."""
        changed = self._sync_mode()
        if changed:
            if self._ready:
                await self._async_recompute("profile", profile_program_ids=changed)
            else:
                self._persist()
                self._notify_listeners()
        else:
            self._notify_listeners()

    async def async_set_mode_config(self, selector: str | None, default_mode: str | None) -> list[str]:
        """Set the selector and the default mode; returns the programs whose default profile was renamed.

        With both set, each program's default profile takes the default mode name unless a profile
        already has it (``apply_default_mode``). The mode change is applied like any mode change.
        """
        async with self._lock:
            config = self.store.config
            if config.get("mode_selector") != selector:
                for key in ("last_mode", "mode_options_seen", "mode_renames", "mode_follow_lost"):
                    self.store.runtime.pop(key, None)  # remembered for the former selector
                self.store.save_runtime()
            config["mode_selector"], config["default_mode"] = selector, default_mode
            renamed = apply_default_mode(self.store.programs, default_mode, self.mode_options()) if selector else []
            self.store.save_config()
            await self._async_config_changed(reapply=False)
            return renamed

    def inherit_decisions(self, old: dict, new: dict) -> int:
        """After a program edit, the new slot ids take the decision of the day of the occurrence they were cut from
        (spec § 5.6); a moved or edited slot keeps its id, so its decision stays. Returns the pieces that inherited."""
        ctx = _Pass(self)
        book = ctx.gates.book
        found = 0
        for day in book.decided_days(old["id"]):
            noon = local_datetime(day, 12, 0, ctx.tz)[0]
            placed = []
            for program in (old, new):
                profile = active_profile(program, ctx.profiles)
                placed.append([Piece(occ.slot_id, occ.start, occ.end) for occ, _slot in occurrences_around(
                    profile, noon, ctx.tz, ctx.sun, (0,), program_id=program["id"], holiday=ctx.holiday) if occ.runs])
            found += inherit_after_edit(book, old["id"], day, placed[0], placed[1], ctx.tz)
        if found:
            self.store.save_runtime()
        return found

    async def async_entity_removed(self) -> None:
        """An entity left the registry: the condition lists are built again (one may be invalid now)."""
        async with self._lock:
            await self._async_sync_conditions(recompile=True)
            await self._async_recompute("modification")

    async def async_config_changed(self, *, reapply: bool = True, metadata_only: bool = False) -> None:
        async with self._lock:
            if metadata_only:
                self._notify_listeners()
                return
            await self._async_config_changed(reapply=reapply)

    async def _async_config_changed(self, *, reapply: bool = True) -> None:
        """Programs edited: re-subscribe and re-evaluate (spec § 5.5)."""
        self._release_removed()
        await self.async_load_descriptions()
        self._subscribe()
        await self._async_sync_conditions()
        self._sync_pauses()
        if self._ready:
            async_check_missing(self.hass, self)  # programs/entities edited: refresh the repair issue
        holiday_changed = self._sync_holiday_config()
        changed = self._sync_mode()
        if not reapply and (changed or holiday_changed):
            await self._async_recompute("profile", profile_program_ids=set(changed) | holiday_changed)
        else:
            self._mode_changed |= holiday_changed  # the one-shots of the former day are not replayed
            await self._async_recompute("modification" if reapply else "inactive_mode_edit")

    def _release_removed(self) -> None:
        """Forget the runtime state of entities that are no longer in any program."""
        managed = self.managed_entities()
        for entity_id in [e for e in self.store.runtime["entities"] if e not in managed]:
            self.store.runtime["entities"].pop(entity_id)
            self._cancel_task(entity_id)

    async def async_remove_program_entities(self, program: dict) -> None:
        """Remove the switch of a deleted program from the registry."""
        registry = er.async_get(self.hass)
        entity_id = registry.async_get_entity_id("switch", DOMAIN, f"{self.entry_id}_program_{program['id']}")
        if entity_id:
            registry.async_remove(entity_id)

    # ------------------------------------------------------------------ day off (issue #54)

    def _holiday_config(self) -> tuple[str | None, bool]:
        """(day-off entity or None, invert): chosen once for the house in the integration settings."""
        config = self.store.config
        return config.get(CONF_HOLIDAY_ENTITY) or None, bool(config.get(CONF_HOLIDAY_INVERT, False))

    def _local_midnight(self, day: date) -> datetime:
        return local_datetime(day, 0, 0, self.tz)[0].astimezone(dt_util.UTC)

    def holiday_view(self, now: datetime | None = None) -> Holiday:
        """Which dates are days off for the schedules: today when the flag stored for today is on, and
        yesterday when it was a day off (its slots stop at midnight). Tomorrow is always a normal day."""
        if not self._holiday_config()[0]:
            return NO_HOLIDAY
        today = (now or dt_util.utcnow()).astimezone(self.tz).date()
        record = self.store.runtime.get("holiday") or {}
        day = today if record.get("date") == today.isoformat() and record.get("on") else None
        yesterday = today - timedelta(days=1)
        previous = record if record.get("date") == yesterday.isoformat() else (record.get("previous") or {})
        after = yesterday if previous.get("date") == yesterday.isoformat() and previous.get("on") else None
        if day is None and after is None:
            return NO_HOLIDAY
        return Holiday(day, after)

    @property
    def holiday_today(self) -> bool:
        """Today is a day off for the house (the entity said so, after its debounce or settle)."""
        return self.holiday_view().day is not None

    def _holiday_programs(self, ctx: _Pass | None = None) -> set[str]:
        """Programs whose active mode has a day-off setting: the only ones a day off changes."""
        programs = ctx.programs if ctx is not None else self.store.programs
        profiles = ctx.profiles if ctx is not None else self._profiles()
        return {p["id"] for p in programs if has_holiday(active_profile(p, profiles))}

    def _holiday_raw(self) -> bool | None:
        """The flag the entity gives now (``on`` = day off, unless inverted); None when it is unavailable,
        unknown or missing: the value already known for today is then kept."""
        entity, invert = self._holiday_config()
        state = self.hass.states.get(entity) if entity else None
        if state is None or state.state not in ("on", "off"):
            return None
        return (state.state == "on") != invert

    def _holiday_known(self, today: date) -> bool | None:
        """The flag stored for ``today``; None when there is none yet (a normal day applies)."""
        record = self.store.runtime.get("holiday") or {}
        return bool(record.get("on")) if record.get("date") == today.isoformat() else None

    def _store_holiday(self, today: date, on: bool) -> None:
        """Persist the flag of ``today`` with its date; the last flag of an earlier day becomes ``previous``."""
        record = self.store.runtime.get("holiday") or {}
        if record.get("date") == today.isoformat():
            if record.get("on") == on:
                return
            previous = record.get("previous")
        else:
            previous = {"date": record["date"], "on": bool(record.get("on"))} if record.get("date") else None
        self.store.runtime["holiday"] = {"date": today.isoformat(), "on": on, **({"previous": previous} if previous else {})}
        self.store.save_runtime()

    def _holiday_settles_at(self, now: datetime) -> datetime | None:
        """While a new day waits for the entity: when the wait ends; None when nothing waits.

        A day waits when it has no flag yet, its start was not taken, and it is less than HOLIDAY_SETTLE_S
        after local midnight. The entity settles once it changed (or reported) after midnight and then stayed
        HOLIDAY_DEBOUNCE_S unchanged.
        """
        entity = self._holiday_config()[0]
        if not entity:
            return None
        today = now.astimezone(self.tz).date()
        if self._holiday_started == today or self._holiday_known(today) is not None:
            return None
        midnight = self._local_midnight(today)
        limit = midnight + timedelta(seconds=HOLIDAY_SETTLE_S)
        if now >= limit:
            return None
        state = self.hass.states.get(entity)
        if state is not None:
            spoke = max(state.last_updated, getattr(state, "last_reported", None) or state.last_updated)
            if spoke >= midnight:
                settled = spoke + timedelta(seconds=HOLIDAY_DEBOUNCE_S)
                return None if now >= settled else min(settled, limit)
        return limit

    def _holiday_start_of_day(self, now: datetime, *, startup: bool = False) -> None:
        """Take the flag of a new day once the entity had its chance to speak after midnight.

        ``startup``: the entity's valid state replaces the flag stored for today (the 30 s stabilisation has
        passed). An unavailable, unknown or missing entity keeps the flag stored for today; without one, the
        day is a normal day.
        """
        entity = self._holiday_config()[0]
        if not entity:
            self._holiday_started = None
            if self.store.runtime.pop("holiday", None) is not None:
                self.store.save_runtime()
            return
        today = now.astimezone(self.tz).date()
        if (self._holiday_started == today and not startup) or self._holiday_settles_at(now) is not None:
            return
        self._holiday_started = today
        raw = self._holiday_raw()
        if raw is None:
            return
        known = self._holiday_known(today)
        if known is None:
            self._store_holiday(today, raw)  # first value of the day
        elif startup and raw != known and self._holiday_timer is None:
            # A valid reading can be wrong just after a restart (a template whose source is not loaded yet):
            # it changes today's stored flag only after the same 30 s debounce as a change during the day.
            self._holiday_timer = async_track_point_in_utc_time(
                self.hass, self._on_holiday_debounce, now + timedelta(seconds=HOLIDAY_DEBOUNCE_S))

    def _cancel_holiday_timer(self) -> None:
        if self._holiday_timer is not None:
            self._holiday_timer()
            self._holiday_timer = None

    async def _async_holiday_event(self) -> None:
        """The day-off entity changed (the caller holds the engine lock).

        Only the boolean counts (off -> unavailable is no change). A change waits HOLIDAY_DEBOUNCE_S and a
        flip back inside that time is ignored. Before the start of a new day, the wait of the day decides.
        """
        now = dt_util.utcnow()
        today = now.astimezone(self.tz).date()
        if self._holiday_settles_at(now) is not None:
            self._arm_timer()  # the end of the wait moves with the entity
            return
        if self._holiday_started != today:
            await self._async_recompute("timer")  # the wait just ended: start the day now
            return
        raw = self._holiday_raw()
        if raw is None:
            return  # unavailable or unknown: the flag of today is kept
        known = self._holiday_known(today)
        if raw == bool(known):
            self._cancel_holiday_timer()  # back to the applied value: the change is ignored
            if known is None:
                self._store_holiday(today, raw)  # first valid reading of the day: nothing to change
            return
        if self._holiday_timer is None:
            self._holiday_timer = async_track_point_in_utc_time(
                self.hass, self._on_holiday_debounce, now + timedelta(seconds=HOLIDAY_DEBOUNCE_S))

    @callback
    def _on_holiday_debounce(self, _now: datetime) -> None:
        self._holiday_timer = None
        if not self._stopped:
            self.hass.async_create_task(self._async_locked(self._async_holiday_settled))

    async def _async_holiday_settled(self) -> None:
        """The flag stayed changed for HOLIDAY_DEBOUNCE_S: today becomes (or stops being) a day off."""
        now = dt_util.utcnow()
        today = now.astimezone(self.tz).date()
        if self._stopped or self._holiday_started != today:
            return  # a new day began meanwhile: it takes its own flag
        raw = self._holiday_raw()
        if raw is None or raw == bool(self._holiday_known(today)):
            return
        self._store_holiday(today, raw)
        _LOGGER.info("Day off today: %s", raw)
        await self._async_holiday_changed()

    async def _async_holiday_changed(self) -> None:
        """Today's flag changed during the day: like a mode change of the programs with a day-off setting
        (current state recomputed, ``reapply`` respected, past one-shots not replayed, pending skip cleared)."""
        programs = self._holiday_programs()
        for pid in programs:
            if prt := self.store.runtime["programs"].get(pid):
                prt.pop("skip_at", None)  # it aimed at a change of the former day
        if programs and self._ready:
            await self._async_recompute("profile", profile_program_ids=programs)
            return
        self._persist()
        self._arm_timer()
        self._notify_listeners()

    def note_holiday_rename(self, old: str, new: str) -> None:
        """The day-off entity was renamed in the registry: same entity, its stored flags stay valid."""
        if self._holiday_key[0] == old:
            self._holiday_key = (new, self._holiday_key[1])

    def _forget_today(self) -> None:
        """Drop the flag stored for today only; yesterday's flag (its slots stop at midnight) is kept."""
        record = self.store.runtime.get("holiday")
        today = dt_util.utcnow().astimezone(self.tz).date().isoformat()
        if not record or record.get("date") != today:
            return
        previous = record.get("previous")
        if previous:
            self.store.runtime["holiday"] = {"date": previous["date"], "on": bool(previous.get("on"))}
        else:
            self.store.runtime.pop("holiday")
        self.store.save_runtime()

    def _sync_holiday_config(self) -> set[str]:
        """Another day-off entity or inversion was chosen: today's flag is read from it again; yesterday's
        flag is kept. (A rename of the same entity is not a change, see ``note_holiday_rename``.)

        Returns the programs whose day changes now (handled like a mode change by the caller).
        """
        key = self._holiday_config()
        if key == self._holiday_key:
            return set()
        before = self.holiday_view()
        self._holiday_key = key
        self._cancel_holiday_timer()
        self._forget_today()
        self._holiday_started = None
        if self._ready:
            self._holiday_start_of_day(dt_util.utcnow(), startup=True)
        if self.holiday_view() == before:
            return set()
        programs = self._holiday_programs()
        for pid in programs:
            if prt := self.store.runtime["programs"].get(pid):
                prt.pop("skip_at", None)
        return programs

    async def async_set_holiday_config(self, entity: str | None, invert: bool) -> None:
        """Set the day-off entity of the house and its inversion (integration settings, administrators)."""
        async with self._lock:
            if self._holiday_config() == (entity, invert):
                return
            self.store.config[CONF_HOLIDAY_ENTITY] = entity
            self.store.config[CONF_HOLIDAY_INVERT] = invert
            self.store.save_config()
            await self._async_config_changed(reapply=False)

    # ------------------------------------------------------------------ logbook

    def _log(self, entity_id: str, what: str, data: dict) -> None:
        self.hass.bus.async_fire(f"{DOMAIN}_event", {"entity_id": entity_id, "event": what, **data})
