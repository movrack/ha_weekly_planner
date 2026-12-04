"""The ✓/✗ light of conditional slots for the card (spec § 5.6 "Carte", #62 T14).

Read only: it never publishes the package, never runs the engine's recompute and never calls ``on_plan_change``.
A slot of the day shows ``started`` / ``skipped`` (decision taken), ``invalid`` (a list HA cannot evaluate), else
what the conditions say now: ``will_start`` or ``false_now``. A subscription pushes the payload when it changed,
at most once per second, after a change of a conditioned entity, every new decision (the engine's notification) and,
only while a list needs it, every minute.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import timedelta
from typing import Any

from homeassistant.core import CALLBACK_TYPE, HomeAssistant, callback
from homeassistant.helpers.event import async_call_later, async_track_time_interval
from homeassistant.util import dt as dt_util

from .engine import PlannerEngine, has_conditions
from .resolver import active_profile, device_groups_around
from .validation import condition_lists

POLL = timedelta(minutes=1)
MIN_GAP = timedelta(seconds=1)
STATES = ("will_start", "started", "false_now", "skipped", "invalid")


def compute(engine: PlannerEngine, previous: dict | None = None) -> dict[str, Any]:
    """``{date, programs: {pid: {slots: {slot_id: {state, reason?, at}}}}}`` for the local day now.

    ``previous``: the last payload; a slot whose state did not change keeps its ``at`` (so an unchanged light is an
    unchanged payload).
    """
    now = dt_util.utcnow()
    ctx = engine.condition_pass()
    today = now.astimezone(ctx.tz).date()
    noon = now.astimezone(ctx.tz).replace(hour=12, minute=0, second=0, microsecond=0)
    old = (previous or {}).get("programs", {}) if previous and previous.get("date") == today.isoformat() else {}
    programs: dict[str, Any] = {}
    for program in ctx.programs:
        if next(condition_lists(program), None) is None:
            continue
        slots: dict[str, Any] = {}
        profile = active_profile(program, ctx.profiles)
        for timeline in device_groups_around(program, profile, noon, ctx.tz, ctx.sun, (0,),
                                             cache=ctx.occurrences, holiday=ctx.holiday):
            for occ, slot in timeline:
                if slot["id"] in slots or not occ.runs or not has_conditions(program, slot):
                    continue
                light = _light(engine, ctx, program, slot, occ, now)
                if light is None:
                    continue
                kept = old.get(program["id"], {}).get("slots", {}).get(slot["id"])
                if kept and kept["state"] == light["state"] and kept.get("reason") == light.get("reason"):
                    light["at"] = kept["at"]
                slots[slot["id"]] = light
        if slots:
            programs[program["id"]] = {"slots": slots}
    return {"date": today.isoformat(), "programs": programs}


def _light(engine: PlannerEngine, ctx: Any, program: dict, slot: dict, occ: Any, now: Any) -> dict | None:
    decision = ctx.gates.book.get(ctx.gates.key(program, slot, occ.start))
    if decision is not None:
        why = decision.get("reason")
        if decision["outcome"] == "started":
            return {"state": "started", "at": decision["at"]}
        state = "invalid" if (why or {}).get("kind") == "invalid" else "skipped"
        return {"state": state, **({"reason": why} if why else {}), "at": decision["at"]}
    started, why = engine.read_conditions(program, slot)
    if started is None:
        return None  # a list not compiled yet: no light until the next refresh
    if started:
        return {"state": "will_start", "at": now.isoformat()}
    state = "invalid" if (why or {}).get("kind") == "invalid" else "false_now"
    return {"state": state, **({"reason": why} if why else {}), "at": now.isoformat()}


class LightSubscription:
    """One card's subscription: ``push(payload)`` is called with the first payload and then at each change."""

    def __init__(self, hass: HomeAssistant, engine: PlannerEngine, push: Callable[[dict], None]) -> None:
        self.hass = hass
        self.engine = engine
        self._push = push
        self._payload: dict | None = None
        self._last: Any = None
        self._later: CALLBACK_TYPE | None = None
        self._tracked: tuple[int, ...] | None = None
        self._unsubs: list[CALLBACK_TYPE] = []
        self._poll: CALLBACK_TYPE | None = None
        self._retracking = False
        self._closed = False
        self._listener = engine.add_listener(self.refresh)
        self._stop = engine.add_stop_listener(self.close)  # a reload of the entry ends it with its engine

    async def async_start(self) -> None:
        await self._async_track()
        self._send()

    @callback
    def refresh(self) -> None:
        """Something may have changed: push now, or once the second since the last push is over."""
        if self._closed:
            return
        if not self._retracking and self._tracked != self._signature():
            self._retracking = True
            self.hass.async_create_task(self._async_retrack())
        if self._later is not None:
            return
        wait = (self._last + MIN_GAP - dt_util.utcnow()) if self._last is not None else timedelta(0)
        if wait <= timedelta(0):
            self._send()
        else:
            self._later = async_call_later(self.hass, wait.total_seconds(), self._on_later)

    @callback
    def _on_later(self, _now: Any) -> None:
        self._later = None
        if not self._closed:
            self._send()

    @callback
    def _poll_tick(self, _now: Any) -> None:
        self.refresh()

    def _signature(self) -> tuple[int, ...]:
        return tuple(id(item) for item in self.engine.conditions.lists())

    async def _async_retrack(self) -> None:
        try:
            await self._async_track()
        finally:
            self._retracking = False

    async def _async_track(self) -> None:
        """Follow the conditioned entities of the lists now compiled; poll only if one of them needs it."""
        self._untrack()
        compiled = self.engine.conditions.lists()
        self._tracked = tuple(id(item) for item in compiled)
        unsubs = [await item.async_track_changes(self.refresh) for item in compiled]
        if self._closed:
            for unsub in unsubs:
                unsub()
            return
        self._unsubs = unsubs
        if any(item.needs_polling for item in compiled):
            self._poll = async_track_time_interval(self.hass, self._poll_tick, POLL)

    def _untrack(self) -> None:
        for unsub in self._unsubs:
            unsub()
        self._unsubs = []
        if self._poll is not None:
            self._poll()
            self._poll = None

    def _send(self) -> None:
        self._last = dt_util.utcnow()
        payload = compute(self.engine, self._payload)
        if payload != self._payload:
            self._payload = payload
            self._push(payload)

    @callback
    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        self._listener()
        self._stop()
        self._untrack()
        if self._later is not None:
            self._later()
            self._later = None
