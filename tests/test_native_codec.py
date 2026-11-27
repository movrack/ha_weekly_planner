"""Native schedule publication through its public codec and HA YAML schema."""

from copy import deepcopy
from dataclasses import replace
from datetime import date, datetime, time
from zoneinfo import ZoneInfo

import pytest
from homeassistant.components.schedule import CONFIG_SCHEMA

from custom_components.weekly_planner.native_codec import encode_native_schedule
from custom_components.weekly_planner.publish_types import DevicePlan, PublishedInterval

ZONE = ZoneInfo("Europe/Brussels")
DATA = {
    "actions": "rev-7",
    "weekly_planner_program": "program",
    "weekly_planner_setting": "setting",
}


def _interval(start, end=None, *, rest=False, values=None, fold=0):
    """Build dated local input; explicit UTC offsets remain absolute instants."""

    def aware(value):
        parsed = datetime.fromisoformat(value)
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=ZONE, fold=fold)

    return PublishedInterval(
        aware(start),
        aware(end) if end else None,
        values if values is not None else {},
        "setting",
        "program",
        rest,
    )


def _encode(*intervals, today="2026-11-23", include_rest=False, revision=7):
    result = encode_native_schedule(
        DevicePlan("light.device", date.fromisoformat(today), tuple(intervals)),
        timezone=ZONE,
        include_rest=include_rest,
        revision=revision,
    )
    CONFIG_SCHEMA({"schedule": {"weekly_device": {"name": "Device", **result}}})
    return result


def test_each_weekday_uses_its_next_date_and_excludes_the_following_week():
    result = _encode(
        _interval("2026-11-25T08:00", "2026-11-25T09:00"),
        _interval("2026-12-01T10:00", "2026-12-01T11:00"),
        _interval("2026-12-02T12:00", "2026-12-02T13:00"),
        today="2026-11-25",
    )
    assert result == {
        "monday": [],
        "tuesday": [{"from": "10:00:00", "to": "11:00:00", "data": DATA}],
        "wednesday": [{"from": "08:00:00", "to": "09:00:00", "data": DATA}],
        "thursday": [],
        "friday": [],
        "saturday": [],
        "sunday": [],
    }


@pytest.mark.parametrize(
    ("start", "end", "monday", "tuesday", "sunday"),
    [
        (
            "2026-11-22T23:00",
            "2026-11-23T01:00",
            [{"from": "00:00:00", "to": "01:00:00", "data": DATA}],
            [],
            [],
        ),
        (
            "2026-11-23T23:00",
            "2026-11-24T01:00",
            [{"from": "23:00:00", "to": "24:00:00", "data": DATA}],
            [{"from": "00:00:00", "to": "01:00:00", "data": DATA}],
            [],
        ),
        (
            "2026-11-29T23:00",
            "2026-11-30T01:00",
            [],
            [],
            [{"from": "23:00:00", "to": "24:00:00", "data": DATA}],
        ),
        ("2026-11-22T23:00", "2026-11-23T00:00", [], [], []),
        ("2026-11-30T00:00", "2026-11-30T01:00", [], [], []),
    ],
)
def test_durations_are_clipped_to_the_window_and_split_at_midnight(
    start, end, monday, tuesday, sunday
):
    result = _encode(_interval(start, end))
    assert result["monday"] == monday
    assert result["tuesday"] == tuesday
    assert result["sunday"] == sunday


@pytest.mark.parametrize("include_rest", [False, True])
def test_defaults_are_optional_and_keep_their_values_around_a_one_shot(include_rest):
    result = _encode(
        _interval("2026-11-23T00:00", "2026-11-24T00:00", rest=True, values={"level": 1}),
        _interval("2026-11-23T10:00", values={"level": 2}),
        include_rest=include_rest,
    )
    shot = {"from": "10:00:00", "to": "10:01:00", "data": {**DATA, "level": 2}}
    assert result["monday"] == (
        [
            {"from": "00:00:00", "to": "10:00:00", "data": {**DATA, "level": 1}},
            shot,
            {"from": "10:01:00", "to": "24:00:00", "data": {**DATA, "level": 1}},
        ]
        if include_rest
        else [shot]
    )


@pytest.mark.parametrize(
    ("intervals", "expected"),
    [
        ([_interval("2026-11-23T10:00")], [{"from": "10:00:00", "to": "10:01:00", "data": DATA}]),
        (
            [_interval("2026-11-23T23:59:30")],
            [{"from": "23:59:30", "to": "24:00:00", "data": DATA}],
        ),
        (
            [_interval("2026-11-23T10:00"), _interval("2026-11-23T10:00:30")],
            [
                {"from": "10:00:00", "to": "10:00:30", "data": DATA},
                {"from": "10:00:30", "to": "10:01:30", "data": DATA},
            ],
        ),
        (
            [_interval("2026-11-23T10:00"), _interval("2026-11-23T10:00:30", "2026-11-23T11:00")],
            [
                {"from": "10:00:00", "to": "10:00:30", "data": DATA},
                {"from": "10:00:30", "to": "11:00:00", "data": DATA},
            ],
        ),
        (
            [_interval("2026-11-23T10:00", "2026-11-23T11:00"), _interval("2026-11-23T10:30")],
            [{"from": "10:00:00", "to": "11:00:00", "data": DATA}],
        ),
    ],
)
def test_one_shot_scaffolds_stop_before_the_next_boundary_and_preserve_real_durations(
    intervals, expected
):
    assert _encode(*intervals)["monday"] == expected


@pytest.mark.parametrize("fold", [0, 1])
@pytest.mark.parametrize("end", [None, "2026-03-29T04:00"])
def test_missing_hour_starts_advance_for_both_fold_flags(fold, end):
    result = _encode(_interval("2026-03-29T02:30", end, fold=fold), today="2026-03-29")
    assert result["sunday"] == [
        {
            "from": "03:30:00",
            "to": "03:31:00" if end is None else "04:00:00",
            "data": DATA,
        }
    ]


def test_a_missing_hour_end_advances_to_a_real_local_time():
    result = _encode(_interval("2026-03-29T01:30", "2026-03-29T02:30"), today="2026-03-29")
    assert result["sunday"] == [{"from": "01:30:00", "to": "03:30:00", "data": DATA}]


def test_a_fall_back_duration_keeps_its_native_wall_clock_range():
    result = _encode(_interval("2026-10-25T01:00", "2026-10-25T04:00"), today="2026-10-25")
    assert result["sunday"] == [{"from": "01:00:00", "to": "04:00:00", "data": DATA}]


@pytest.mark.parametrize(
    ("intervals", "message"),
    [
        ([_interval("2026-10-25T00:45+00:00", "2026-10-25T01:15+00:00")], "cannot be represented"),
        (
            [
                _interval("2026-10-25T00:00+00:00", "2026-10-25T00:45+00:00"),
                _interval("2026-10-25T01:15+00:00", "2026-10-25T02:00+00:00"),
            ],
            "overlapping native wall-time",
        ),
    ],
)
def test_fold_specific_transitions_that_native_wall_times_cannot_express_are_rejected(
    intervals, message
):
    with pytest.raises(ValueError, match=message):
        _encode(*intervals, today="2026-10-25")


def test_generic_values_and_reserved_metadata_survive_overnight_splitting():
    interval = replace(
        _interval(
            "2026-11-23T23:00",
            "2026-11-24T01:00",
            values={
                "temperature": 20.5,
                "preset_mode": "comfort",
                "unfamiliar_field": 42,
                "enabled": True,
                "actions": "wrong",
                "weekly_planner_program": "wrong",
                "weekly_planner_setting": "wrong",
            },
        ),
        program_id="heating",
        setting_id="comfort",
    )
    result = _encode(interval, revision=0)
    expected = {
        "actions": "rev-0",
        "temperature": 20.5,
        "preset_mode": "comfort",
        "unfamiliar_field": 42,
        "enabled": True,
        "weekly_planner_program": "heating",
        "weekly_planner_setting": "comfort",
    }
    assert result["monday"][0]["data"] == expected
    assert result["tuesday"][0]["data"] == expected
    assert list(result["monday"][0]["data"]) == [
        "actions",
        "enabled",
        "preset_mode",
        "temperature",
        "unfamiliar_field",
        "weekly_planner_program",
        "weekly_planner_setting",
    ]
    validated = CONFIG_SCHEMA({"schedule": {"weekly_device": {"name": "Device", **result}}})
    assert validated["schedule"]["weekly_device"]["monday"][0]["to"] == time.max
    assert validated["schedule"]["weekly_device"]["tuesday"][0]["from"] == time.min


def test_encoding_is_repeatable_without_mutating_inputs_or_sharing_fragment_values():
    interval = _interval("2026-11-23T23:00", "2026-11-24T01:00", values={"level": 3})
    original = deepcopy(interval)
    result = _encode(interval)
    assert _encode(interval) == result
    assert interval == original
    result["monday"][0]["data"]["level"] = 99
    assert result["tuesday"][0]["data"]["level"] == 3
    assert interval.values == {"level": 3}


def test_identical_simultaneous_one_shots_collapse_despite_value_key_order():
    first = _interval("2026-11-23T10:00", values={"a": 1, "b": 2})
    second = replace(first, values={"b": 2, "a": 1})
    assert _encode(first, second)["monday"] == [
        {"from": "10:00:00", "to": "10:01:00", "data": {**DATA, "a": 1, "b": 2}}
    ]


@pytest.mark.parametrize("values", [(1, 2), (True, 1), (1, 1.0)])
@pytest.mark.parametrize("reverse", [False, True])
def test_conflicting_simultaneous_one_shots_are_rejected_in_either_order(values, reverse):
    first, second = values[::-1] if reverse else values
    with pytest.raises(ValueError, match="conflicting one-shots"):
        _encode(
            _interval("2026-11-23T10:00", values={"level": first}),
            _interval("2026-11-23T10:00", values={"level": second}),
        )


@pytest.mark.parametrize("revision", [-1, True, 1.0, "1"])
def test_revisions_must_be_nonnegative_integers(revision):
    with pytest.raises(ValueError, match="revision must be a nonnegative integer"):
        _encode(revision=revision)


@pytest.mark.parametrize("values", [{"bad": []}, {1: "bad"}, {"bad": None}])
def test_native_data_rejects_non_scalar_values_and_non_string_keys(values):
    with pytest.raises(ValueError, match="string keys and scalar values"):
        _encode(_interval("2026-11-23T10:00", values=values))


@pytest.mark.parametrize("value", [float("nan"), float("inf"), float("-inf")])
def test_native_data_rejects_nonfinite_floats(value):
    with pytest.raises(ValueError, match="finite floats"):
        _encode(_interval("2026-11-23T10:00", values={"level": value}))


@pytest.mark.parametrize(
    ("start", "end"),
    [("2026-11-23T10:00:00.5", None), ("2026-11-23T10:00", "2026-11-23T11:00:00.5")],
)
def test_native_times_require_whole_seconds(start, end):
    with pytest.raises(ValueError, match="whole seconds"):
        _encode(_interval(start, end))


@pytest.mark.parametrize(
    ("start", "end", "expected"),
    [
        (
            "2026-11-23T00:00",
            "2026-11-23T01:00",
            [
                {"from": "00:00:00", "to": "01:00:00", "data": DATA},
                {"from": "10:00:00", "to": "10:01:00", "data": DATA},
            ],
        ),
        (
            "2026-11-23T11:00",
            "2026-11-23T12:00",
            [
                {"from": "10:00:00", "to": "10:01:00", "data": DATA},
                {"from": "11:00:00", "to": "12:00:00", "data": DATA},
            ],
        ),
        (
            "2026-11-23T10:00",
            "2026-11-23T10:00:30",
            [
                {"from": "10:00:00", "to": "10:01:00", "data": DATA},
            ],
        ),
    ],
)
def test_defaults_outside_a_scaffold_stay_whole_and_consumed_defaults_do_not_reappear(
    start, end, expected
):
    intervals = [_interval(start, end, rest=True), _interval("2026-11-23T10:00")]
    intervals.sort(key=lambda interval: interval.start)
    assert _encode(*intervals, include_rest=True)["monday"] == expected


@pytest.mark.parametrize("start", ["2026-11-22T23:59", "2026-11-30T00:00"])
def test_one_shots_outside_the_rolling_window_do_not_repeat(start):
    assert _encode(_interval(start)) == {
        "monday": [],
        "tuesday": [],
        "wednesday": [],
        "thursday": [],
        "friday": [],
        "saturday": [],
        "sunday": [],
    }
