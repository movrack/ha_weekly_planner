"""Convert an effective dated plan into native schedule weekday lists.

Native schedules use wall times, without a date or a DST fold flag. Ordinary
fall-back ranges consequently apply in both folds. A fold-specific transition
that reverses or overlaps wall ranges cannot be represented and is rejected.
"""

from __future__ import annotations

from datetime import UTC, datetime, time, timedelta, tzinfo

from .publish_types import DevicePlan

_DAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")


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
    plan: DevicePlan, *, timezone: tzinfo, include_rest: bool = False
) -> dict[str, list[dict[str, str]]]:
    """Encode today through today+6, using each weekday's next occurrence.

    Output uses HA's ``from``/``to`` keys and ``24:00:00`` for midnight ends.
    Missing-hour endpoints are normalized forward through UTC. A one-shot gets
    at most one minute, clipped at midnight and any real block or later shot;
    it is omitted when a requested block already occupies its start. Rest-of-time
    blocks are split around scaffolds. Scaffolds never shorten real durations. Unrepresentable wall-time overlaps raise ValueError.
    HA accepts whole seconds only; fractional endpoints raise ValueError.
    The timezone is explicit so empty plans have the same deterministic API.
    """
    result: dict[str, list[dict[str, str]]] = {day: [] for day in _DAYS}
    window_start = datetime.combine(plan.window_start, time.min, timezone)
    window_end = window_start + timedelta(days=7)
    lower, upper = window_start.astimezone(UTC), window_end.astimezone(UTC)
    # Keep absolute instants until daily splitting: datetime comparisons sharing
    # a zone otherwise ignore fold, and arithmetic can create missing times.
    durations: list[tuple[datetime, datetime, bool]] = []
    shots: list[datetime] = []
    for interval in plan.intervals:
        if interval.rest_of_time and not include_rest:
            continue
        start = _local(interval.start, timezone).astimezone(UTC)
        if interval.end is None:
            if lower <= start < upper:
                shots.append(start)
            continue
        end = _local(interval.end, timezone).astimezone(UTC)
        start, end = max(start, lower), min(end, upper)
        if start < end:
            durations.append((start, end, interval.rest_of_time))

    durations.sort()
    shots = sorted(set(shots))
    scaffolds: list[tuple[datetime, datetime]] = []
    for index, start in enumerate(shots):
        if any(left <= start < right and not rest for left, right, rest in durations):
            continue
        local_start = start.astimezone(timezone)
        midnight = _next_midnight(local_start, timezone)
        end = min(start + timedelta(minutes=1), midnight, upper)
        if index + 1 < len(shots):
            end = min(end, shots[index + 1])
        for left, _, _ in durations:
            if start < left < end:
                end = left
        if start < end:
            scaffolds.append((start, end))

    # A one-shot overrides a default, but never a real requested duration.
    ranges = list(scaffolds)
    for start, end, rest in durations:
        if rest:
            for left, right in scaffolds:
                if right <= start or left >= end:
                    continue
                if start < left:
                    ranges.append((start, left))
                start = max(start, right)
        if start < end:
            ranges.append((start, end))

    for start, end in sorted(ranges):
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
            result[_DAYS[local_start.weekday()]].append({"from": from_time, "to": to_time})
            start = fragment_end

    for blocks in result.values():
        blocks.sort(key=lambda block: (block["from"], block["to"]))
        for previous, current in zip(blocks, blocks[1:]):
            if previous["to"] > current["from"]:
                raise ValueError("overlapping native wall-time intervals")
    return result
