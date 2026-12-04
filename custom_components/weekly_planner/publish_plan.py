"""Project the existing resolver onto a dated, seven-local-day device plan.

Modes, holidays and live action sources are a caller-supplied snapshot, not a prediction.
Conditions are never read here: a conditional occurrence is published as if it will start,
unless the decision of the day recorded it ``skipped`` (spec § 5.6). The publisher regenerates when that snapshot changes. No actions
are executed here and no input dictionaries or runtime records are modified.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Collection, Mapping
from dataclasses import replace
from datetime import UTC, datetime, timedelta, tzinfo

from .const import DEFAULT_PRIORITY
from .decisions import DecisionKey
from .modes import effective_profile
from .publish_types import DevicePlan, PublishedInterval
from .resolver import (
    NO_HOLIDAY,
    Holiday,
    OccurrenceCache,
    Resolve,
    Segment,
    active_profile,
    is_start_stop,
    occurrences_around,
    resolve_entity,
)
from .timeline import Occurrence, SunProvider, local_datetime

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


def _carve(intervals: list[PublishedInterval], block: PublishedInterval) -> list[PublishedInterval]:
    """Replace the part of the duration intervals under ``block`` by ``block`` (one-shots are kept)."""
    kept: list[PublishedInterval] = []
    for interval in intervals:
        if interval.end is None or interval.end <= block.start or interval.start >= block.end:
            kept.append(interval)
            continue
        if interval.start < block.start:
            kept.append(replace(interval, end=block.start))
        if interval.end > block.end:
            kept.append(replace(interval, start=block.end))
    kept.append(block)
    kept.sort(key=lambda interval: interval.start)
    return kept


def build_device_plan(
    entity_id: str,
    programs: list[dict],
    resolve: Resolve,
    now: datetime,
    tz: tzinfo,
    sun: SunProvider,
    *,
    vacation: bool = False,
    active_profiles: dict[str, str] | None = None,
    holiday: Holiday = NO_HOLIDAY,
    skip_at: Mapping[str, datetime] | None = None,
    suppressed_segments: Mapping[str, tuple] | None = None,
    action_data: ActionData | None = None,
    cache: OccurrenceCache | None = None,
    skipped: Collection[DecisionKey] = frozenset(),
) -> DevicePlan:
    """Resolve full local midnight today through midnight today+7.

    ``active_profiles`` has the engine's effective profile IDs; explicit follows
    IDs are normalized with the existing mode helper too. Disabled programs with
    ``paused_until`` resume at that instant; plain disabled programs stay off.
    Vacation remains in force throughout this snapshot.

    ``skipped`` holds the keys of the occurrences the decision of the day recorded ``skipped``
    (program, slot, local date of the start). Every other occurrence is published, whatever its
    conditions are now: an upcoming one as if it will start, a started one as running. A skipped
    one is absent, and a skipped slot with an end setting publishes no end either.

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

    A slot with an end setting (``end_label``, issue #93) is a block: its setting from its start
    until its end, or until the device's plan changes earlier (the engine then sends that change),
    followed by a one-shot with the end setting at its end. Its start follows the one-shot rules;
    once the start runs, the end is committed like in the engine. Without its start, the end
    still runs unless vacation, a plain disabled program or a higher priority slot stops it.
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
    shots: list[tuple[datetime, dict, dict, Occurrence]] = []
    stops: list[tuple[datetime, datetime, dict, dict, Occurrence]] = []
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
                    shots.append((occ.start, program, slot, occ))
                if eid == entity_id and is_start_stop(slot) and occ.end > start and occ.start < end:
                    stops.append((occ.start, occ.end, program, slot, occ))

    def planned(program: dict, slot: dict, occ: Occurrence) -> bool:
        # As the engine's gate: a slot with no conditions left (removed after a skip) is planned again.
        conditional = bool(program.get("conditions")) or bool(slot.get("conditions"))
        return not conditional or DecisionKey(program["id"], slot["id"], occ.start.astimezone(tz).date()) not in skipped

    def programs_at(moment: datetime) -> list[dict]:
        return [{**p, "enabled": True} if p["id"] in pauses and moment >= pauses[p["id"]] else p
                for p in programs]

    def segment(eid: str, moment: datetime, current: list[dict]) -> Segment:
        return resolve_entity(eid, current, resolve, moment, tz, sun, planned,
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

    def outranked(moment: datetime, program: dict, current: list[dict]) -> bool:
        seg = segment(entity_id, moment, current)
        return bool(seg.in_slot and seg.program_id != program["id"]
                    and by_id[seg.program_id].get("priority", DEFAULT_PRIORITY) < program.get("priority", DEFAULT_PRIORITY))

    def start_action(moment: datetime, program: dict, slot: dict, occ: Occurrence) -> dict | None:
        """The setting a one-shot (or the start of a slot with an end setting) sends, or None."""
        current = programs_at(moment)
        enabled = next(p for p in current if p["id"] == program["id"]).get("enabled", True)
        if vacation or not enabled or not planned(program, slot, occ):
            return None
        action = resolve(program, entity_id, slot.get("label"))
        return None if action is None or outranked(moment, program, current) else action

    for begin, finish, program, slot, occ in stops:
        action = start_action(begin, program, slot, occ)
        if action is not None:
            key = segment(entity_id, begin, programs_at(begin)).key
            stop = next((m for m in ordered if begin < m < finish
                         and segment(entity_id, m, programs_at(m)).key != key), finish)
            # Never empty: occurrences end after the window start and begin before its end.
            intervals = _carve(intervals, PublishedInterval(
                max(begin, start), min(stop, end), _values(entity_id, action, action_data),
                slot.get("label") or "", program["id"], False))
        if not now <= finish < end:
            continue
        current = programs_at(finish)
        live = next(p for p in current if p["id"] == program["id"])
        end_action = resolve(program, entity_id, slot["end_label"])
        if end_action is not None and (action is not None or (
                planned(program, slot, occ) and not vacation and (live.get("enabled", True) or live.get("paused_until"))
                and not outranked(finish, program, current))):
            intervals.append(PublishedInterval(finish, None, _values(entity_id, end_action, action_data),
                                               slot["end_label"], program["id"], False))
    for moment, program, slot, occ in shots:
        action = start_action(moment, program, slot, occ)
        if action is not None:
            intervals.append(PublishedInterval(moment, None, _values(entity_id, action, action_data),
                                               slot.get("label") or "", program["id"], False))
    intervals.sort(key=lambda interval: interval.start)
    return DevicePlan(entity_id, today, tuple(intervals))
