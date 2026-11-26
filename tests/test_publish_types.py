from datetime import date, datetime, timezone

import pytest

from custom_components.weekly_planner.publish_types import DevicePlan, PublishedInterval


def test_device_plan_accepts_sorted_intervals_and_one_shot() -> None:
    first = PublishedInterval(
        start=datetime(2026, 11, 26, 8, tzinfo=timezone.utc),
        end=datetime(2026, 11, 26, 9, tzinfo=timezone.utc),
        values={"temperature": 20},
        setting_id="comfort",
        program_id="heating",
        rest_of_time=False,
    )
    one_shot = PublishedInterval(
        start=datetime(2026, 11, 26, 10, tzinfo=timezone.utc),
        end=None,
        values={"preset_mode": "away"},
        setting_id="away",
        program_id="heating",
        rest_of_time=True,
    )

    plan = DevicePlan("climate.living_room", date(2026, 11, 26), (first, one_shot))

    assert plan.entity_id == "climate.living_room"
    assert plan.window_start == date(2026, 11, 26)
    assert plan.intervals == (first, one_shot)


@pytest.mark.parametrize(
    ("start", "end", "message"),
    [
        (datetime(2026, 11, 26, 8), datetime(2026, 11, 26, 9), "start must be timezone-aware"),
        (
            datetime(2026, 11, 26, 8, tzinfo=timezone.utc),
            datetime(2026, 11, 26, 9),
            "end must be timezone-aware",
        ),
        (
            datetime(2026, 11, 26, 9, tzinfo=timezone.utc),
            datetime(2026, 11, 26, 8, tzinfo=timezone.utc),
            "end must be after start",
        ),
        (
            datetime(2026, 11, 26, 8, tzinfo=timezone.utc),
            datetime(2026, 11, 26, 8, tzinfo=timezone.utc),
            "end must be after start",
        ),
    ],
)
def test_device_plan_rejects_invalid_interval_datetimes(
    start: datetime, end: datetime, message: str
) -> None:
    interval = PublishedInterval(start, end, {}, "setting", "program", False)

    with pytest.raises(ValueError, match=message):
        DevicePlan("climate.living_room", date(2026, 11, 26), (interval,))


def test_device_plan_rejects_unsorted_interval_starts() -> None:
    later = PublishedInterval(
        datetime(2026, 11, 26, 10, tzinfo=timezone.utc), None, {}, "a", "p", False
    )
    earlier = PublishedInterval(
        datetime(2026, 11, 26, 9, tzinfo=timezone.utc), None, {}, "b", "p", False
    )

    with pytest.raises(ValueError, match="starts must be sorted"):
        DevicePlan("climate.living_room", date(2026, 11, 26), (later, earlier))
