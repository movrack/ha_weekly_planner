"""Convert an effective dated plan into native schedule weekday lists.

Native schedules use wall times, without a date or a DST fold flag. Ordinary
fall-back ranges consequently apply in both folds. A fold-specific transition
that reverses or overlaps wall ranges cannot be represented and is rejected.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime, time, timedelta, tzinfo
from itertools import pairwise
from math import isfinite
from typing import TypedDict

from .publish_types import DevicePlan, PublishedInterval

_DAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")


Scalar = bool | int | float | str
NativeBlock = TypedDict("NativeBlock", {"from": str, "to": str, "data": dict[str, Scalar]})


def _data(interval: PublishedInterval, revision: int) -> dict[str, Scalar]:
    """Copy generic scalar values; reserved publication metadata always wins."""
    values = dict(interval.values)
    values.update(
        weekly_planner_program=interval.program_id,
        weekly_planner_setting=interval.setting_id,
        actions=f"rev-{revision}",
    )
    for key, value in values.items():
        if not isinstance(key, str) or not isinstance(value, (bool, int, float, str)):
            # ValueError on purpose: every unpublishable plan fails the same way for the publisher.
            raise ValueError("native schedule data must contain string keys and scalar values")  # noqa: TRY004
        if isinstance(value, float) and not isfinite(value):
            raise ValueError("native schedule data requires finite floats")
    return dict(sorted(values.items()))


def _local(value: datetime, timezone: tzinfo) -> datetime:
    """Round-trip through UTC, advancing an imaginary spring time to reality."""
    local = value.astimezone(timezone)
    normalized = local.astimezone(UTC).astimezone(timezone)
    if normalized.replace(tzinfo=None) < local.replace(tzinfo=None):
        # A nonexistent time with fold=1 round-trips backward. Use the other
        # offset so missing-hour starts always advance, never move earlier.
        normalized = local.replace(fold=0).astimezone(UTC).astimezone(timezone)
    return normalized


def _clock(value: datetime) -> str:
    if value.microsecond:
        raise ValueError("native schedule times require whole seconds")
    return value.strftime("%H:%M:%S")


def _next_midnight(value: datetime, timezone: tzinfo) -> datetime:
    return datetime.combine(
        value.date() + timedelta(days=1), time.min, timezone
    ).astimezone(UTC)


def encode_native_schedule(
    plan: DevicePlan, *, timezone: tzinfo, revision: int, include_rest: bool = False
) -> dict[str, list[NativeBlock]]:
    """Encode today through today+6, using each weekday's next occurrence.

    Output uses HA's ``from``/``to`` keys and ``24:00:00`` for midnight ends.
    Missing-hour endpoints are normalized forward through UTC. A one-shot gets
    at most one minute, clipped at midnight and any real block or later shot;
    it is omitted when a requested block already occupies its start. Rest-of-time
    blocks are split around scaffolds. Scaffolds never shorten real durations.
    Unrepresentable wall-time overlaps raise ValueError. Equal-instant one-shots
    collapse only when their published data agrees; conflicts raise ValueError.
    HA accepts whole seconds only; fractional endpoints raise ValueError.
    Revision is a nonnegative integer (not bool), supplied by the publisher.
    The timezone is explicit so empty plans have the same deterministic API.
    """
    if type(revision) is not int or revision < 0:
        raise ValueError("revision must be a nonnegative integer")
    result: dict[str, list[NativeBlock]] = {day: [] for day in _DAYS}
    window_start = datetime.combine(plan.window_start, time.min, timezone)
    window_end = window_start + timedelta(days=7)
    lower, upper = window_start.astimezone(UTC), window_end.astimezone(UTC)
    # Keep absolute instants until daily splitting: datetime comparisons sharing
    # a zone otherwise ignore fold, and arithmetic can create missing times.
    durations: list[tuple[datetime, datetime, PublishedInterval]] = []
    shots: dict[datetime, PublishedInterval] = {}
    for interval in plan.intervals:
        if interval.rest_of_time and not include_rest:
            continue
        start = _local(interval.start, timezone).astimezone(UTC)
        if interval.end is None:
            if lower <= start < upper:
                if start in shots and json.dumps(_data(shots[start], revision)) != json.dumps(
                    _data(interval, revision)
                ):
                    raise ValueError("conflicting one-shots at the same instant")
                shots[start] = interval
            continue
        end = _local(interval.end, timezone).astimezone(UTC)
        start, end = max(start, lower), min(end, upper)
        if start < end:
            durations.append((start, end, interval))

    durations.sort(key=lambda item: (item[0], item[1]))
    shot_starts = sorted(shots)
    scaffolds: list[tuple[datetime, datetime, PublishedInterval]] = []
    for index, start in enumerate(shot_starts):
        if any(
            left <= start < right and not interval.rest_of_time
            for left, right, interval in durations
        ):
            continue
        local_start = start.astimezone(timezone)
        midnight = _next_midnight(local_start, timezone)
        end = min(start + timedelta(minutes=1), midnight, upper)
        if index + 1 < len(shot_starts):
            end = min(end, shot_starts[index + 1])
        for left, _, _ in durations:
            if start < left < end:
                end = left
        if start < end:
            scaffolds.append((start, end, shots[start]))

    # A one-shot overrides a default, but never a real requested duration.
    ranges = list(scaffolds)
    for start, end, interval in durations:
        if interval.rest_of_time:
            for left, right, _ in scaffolds:
                if right <= start or left >= end:
                    continue
                if start < left:
                    ranges.append((start, left, interval))
                start = max(start, right)
        if start < end:
            ranges.append((start, end, interval))

    for start, end, interval in sorted(ranges, key=lambda item: (item[0], item[1])):
        while start < end:
            local_start = start.astimezone(timezone)
            next_midnight = _next_midnight(local_start, timezone)
            fragment_end = min(end, next_midnight)
            from_time = _clock(local_start)
            to_time = (
                "24:00:00"
                if fragment_end == next_midnight
                else _clock(fragment_end.astimezone(timezone))
            )
            if from_time >= to_time:
                raise ValueError("interval cannot be represented by native wall times")
            result[_DAYS[local_start.weekday()]].append(
                {"from": from_time, "to": to_time, "data": _data(interval, revision)}
            )
            start = fragment_end

    for blocks in result.values():
        blocks.sort(key=lambda block: (block["from"], block["to"]))
        for previous, current in pairwise(blocks):
            if previous["to"] > current["from"]:
                raise ValueError("overlapping native wall-time intervals")
    return result
