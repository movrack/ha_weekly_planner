"""Project the existing resolver onto a dated, seven-local-day device plan.

Conditions, modes, holidays and live action sources are a caller-supplied snapshot,
not a prediction. The publisher regenerates when that snapshot changes. No actions
are executed here and no input dictionaries or runtime records are modified.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Mapping
from dataclasses import replace
from datetime import UTC, datetime, timedelta, tzinfo

from .const import DEFAULT_PRIORITY
from .modes import effective_profile
from .publish_types import DevicePlan, PublishedInterval
from .resolver import (
    NO_HOLIDAY, ConditionCheck, Holiday, OccurrenceCache, Resolve, Segment,
    active_profile, occurrences_around, resolve_entity,
)
from .timeline import SunProvider, local_datetime

ActionData = Callable[[str, dict], Mapping[str, object]]


def _values(entity_id: str, action: dict, action_data: ActionData | None) -> dict:
    """Copy scalar service fields without interpreting domain or field names."""
    if action.get("kind") != "service":
        return {}
    if action_data is None:
        if action.get("data_sources"):
            raise ValueError("action_data is required to resolve data_sources")
        data = action.get("data") or {}
    else:
        data = action_data(entity_id, action)
    return {key: value for key, value in data.items()
            if isinstance(key, str) and isinstance(value, (bool, int, float, str))
            and not (isinstance(value, float) and not math.isfinite(value))}


def build_device_plan(
    entity_id: str,
    programs: list[dict],
    resolve: Resolve,
    now: datetime,
    tz: tzinfo,
    sun: SunProvider,
    conditions_ok: ConditionCheck,
    *,
    vacation: bool = False,
    active_profiles: dict[str, str] | None = None,
    holiday: Holiday = NO_HOLIDAY,
    skip_at: Mapping[str, datetime] | None = None,
    suppressed_segments: Mapping[str, tuple] | None = None,
    action_data: ActionData | None = None,
    cache: OccurrenceCache | None = None,
) -> DevicePlan:
    """Resolve full local midnight today through midnight today+7.

    ``active_profiles`` has the engine's effective profile IDs; explicit follows
    IDs are normalized with the existing mode helper too. Disabled programs with
    ``paused_until`` resume at that instant; plain disabled programs stay off.
    Vacation remains in force throughout this snapshot.

    Defaults are retained with ``rest_of_time=True``; no action is a gap, never
    an invented value. One-shots remain events (``end=None``), are never replayed
    before ``now``, and use the engine's strict numeric priority rule.

    ``skip_at`` is pending program runtime, not a permanent program filter. Only
    the first actual segment change to that program at/after its skip is skipped
    (all devices changing in that pass); the next segment runs normally. Existing
    ``suppressed_segments`` maps entity IDs to the engine runtime segment tuple.
    The suppressed segment is a gap, since no new setting was requested. Historic
    intervals are resolved from the current snapshot, not execution history.

    ``action_data`` returns the complete service data with live sources resolved
    from the caller's snapshot (for example ``call_for(...).service_data()``).
    Sources without this callback raise rather than publishing fallback values.
    Non-scalar data is omitted because native schedule data accepts scalars only.
    """
    if now.utcoffset() is None:
        raise ValueError("now must be timezone-aware")
    now = now.astimezone(UTC)
    today = now.astimezone(tz).date()
    start = local_datetime(today, 0, 0, tz)[0].astimezone(UTC)
    end = local_datetime(today + timedelta(days=7), 0, 0, tz)[0].astimezone(UTC)
    cache = cache if cache is not None else OccurrenceCache()
    profiles = dict(active_profiles or {})
    for program in programs:
        profiles[program["id"]] = effective_profile(program, active_profile(program, profiles))["id"]
    pauses = {p["id"]: datetime.fromisoformat(p["paused_until"]).astimezone(UTC)
              for p in programs if p.get("paused_until")}
    if any(datetime.fromisoformat(p["paused_until"]).utcoffset() is None
           for p in programs if p.get("paused_until")):
        raise ValueError("paused_until must be timezone-aware")
    skips = dict(skip_at or {})
    if any(moment.utcoffset() is None for moment in skips.values()):
        raise ValueError("skip_at must be timezone-aware")
    boundaries = {start, end, now}
    shots: list[tuple[datetime, dict, dict]] = []
    for moment in pauses.values():
        if start < moment < end:
            boundaries.add(moment)
    # All devices are needed only when a pending skip can be consumed by another
    # device. Their boundaries are still placed by the resolver's shared cache.
    devices = {entity_id}
    if skips:
        devices.update(e["entity_id"] for p in programs for e in p["entities"])
    for program in programs:
        profile = active_profile(program, profiles)
        for eid in devices.intersection(e["entity_id"] for e in program["entities"]):
            for occ, slot in occurrences_around(
                profile, start, tz, sun, range(-1, 7), program_id=program["id"],
                cache=cache, entity_id=eid, holiday=holiday,
            ):
                if not occ.runs:
                    continue
                for edge in (occ.start, occ.end):
                    if edge is not None and start < edge < end:
                        boundaries.add(edge)
                if eid == entity_id and occ.end is None and now <= occ.start < end:
                    shots.append((occ.start, program, slot))

    def programs_at(moment: datetime) -> list[dict]:
        return [{**p, "enabled": True} if p["id"] in pauses and moment >= pauses[p["id"]] else p
                for p in programs]

    def segment(eid: str, moment: datetime, current: list[dict]) -> Segment:
        return resolve_entity(eid, current, resolve, moment, tz, sun, conditions_ok,
                              vacation=vacation, active_profiles=profiles, cache=cache, holiday=holiday)

    intervals: list[PublishedInterval] = []
    suppressed = {eid: tuple(key) for eid, key in (suppressed_segments or {}).items()}
    previous: dict[str, tuple] = {}
    pending = set(skips)
    ordered = sorted(boundaries)
    for index, moment in enumerate(ordered[:-1]):
        current = programs_at(moment)
        segments = {eid: segment(eid, moment, current) for eid in devices}
        if moment >= now:
            # At now compare against the preceding instant, rather than consuming
            # an overdue skip merely because publication started a new pass.
            for eid in devices:
                if eid not in previous:
                    previous[eid] = segment(eid, moment - timedelta(microseconds=1),
                                            programs_at(moment - timedelta(microseconds=1))).key
            consumed = {seg.program_id for eid, seg in segments.items()
                        if seg.key != previous[eid] and seg.program_id in pending
                        and moment >= skips[seg.program_id]}
            for eid, seg in segments.items():
                if suppressed.get(eid) != seg.key:
                    suppressed.pop(eid, None)
                if seg.program_id in consumed and seg.key != previous[eid]:
                    suppressed[eid] = seg.key
            pending.difference_update(consumed)
            previous = {eid: seg.key for eid, seg in segments.items()}
        seg = segments[entity_id]
        if seg.action is None or (moment >= now and suppressed.get(entity_id) == seg.key):
            continue
        interval = PublishedInterval(moment, ordered[index + 1], _values(entity_id, seg.action, action_data),
                                     seg.label or "", seg.program_id or "", not seg.in_slot)
        if (intervals and intervals[-1].end == interval.start
                and replace(intervals[-1], start=interval.start, end=interval.end) == interval):
            intervals[-1] = replace(intervals[-1], end=interval.end)
        else:
            intervals.append(interval)
    by_id = {p["id"]: p for p in programs}
    for moment, program, slot in shots:
        current = programs_at(moment)
        enabled = next(p for p in current if p["id"] == program["id"]).get("enabled", True)
        if vacation or not enabled or not conditions_ok(program.get("conditions", [])) or not conditions_ok(slot.get("conditions", [])):
            continue
        action = resolve(program, entity_id, slot.get("label"))
        if action is None:
            continue
        seg = segment(entity_id, moment, current)
        if (seg.in_slot and seg.program_id != program["id"]
                and by_id[seg.program_id].get("priority", DEFAULT_PRIORITY) < program.get("priority", DEFAULT_PRIORITY)):
            continue
        intervals.append(PublishedInterval(moment, None, _values(entity_id, action, action_data),
                                           slot.get("label") or "", program["id"], False))
    intervals.sort(key=lambda interval: interval.start)
    return DevicePlan(entity_id, today, tuple(intervals))
