"""Typed values used to publish a device's effective schedule."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date, datetime


@dataclass(frozen=True)
class PublishedInterval:
    """One effective interval, or a one-shot when ``end`` is ``None``."""

    start: datetime
    end: datetime | None
    values: Mapping[str, bool | int | float | str]
    setting_id: str
    program_id: str
    rest_of_time: bool


@dataclass(frozen=True)
class DevicePlan:
    """Effective intervals for one device over a dated rolling window."""

    entity_id: str
    window_start: date
    intervals: tuple[PublishedInterval, ...]

    def __post_init__(self) -> None:
        """Validate that intervals are aware, ordered, and have positive duration."""
        previous_start: datetime | None = None
        for interval in self.intervals:
            if interval.start.utcoffset() is None:
                raise ValueError("interval start must be timezone-aware")
            if interval.end is not None:
                if interval.end.utcoffset() is None:
                    raise ValueError("interval end must be timezone-aware")
                if interval.end <= interval.start:
                    raise ValueError("interval end must be after start")
            if previous_start is not None and interval.start < previous_start:
                raise ValueError("interval starts must be sorted")
            previous_start = interval.start
