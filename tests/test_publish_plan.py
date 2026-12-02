"""Dated publication projects the existing device schedule without executing it."""

from copy import deepcopy
from datetime import UTC, date, datetime
from functools import partial
from zoneinfo import ZoneInfo

import pytest

from custom_components.weekly_planner.actions import resolve_action
from custom_components.weekly_planner.decisions import DecisionKey
from custom_components.weekly_planner.publish_plan import build_device_plan
from custom_components.weekly_planner.publish_types import PublishedInterval
from custom_components.weekly_planner.resolver import Holiday, OccurrenceCache

from .helpers import CLIMATE, COVER, labels, no_sun, program, slot

FRIDAY = date(2026, 11, 27)
PRESENT = [{"condition": "state", "entity_id": "binary_sensor.present", "state": "on"}]


def skipped(slot_id: str, program_id: str = "office", day: date = FRIDAY) -> frozenset[DecisionKey]:
    """The decision of the day recorded this occurrence ``skipped``."""
    return frozenset({DecisionKey(program_id, slot_id, day)})


@pytest.fixture
def inputs():
    """A Friday-only heating request; all live inputs are explicitly frozen."""
    heating = program(slots=[], default=None)
    heating["profiles"][0]["days"][4] = [slot("morning", "08:00", "12:00")]
    return {
        "entity_id": CLIMATE,
        "programs": [heating],
        "resolve": partial(resolve_action, labels={item["id"]: item for item in labels()}),
        "now": datetime(2026, 11, 27, 7, tzinfo=UTC),
        "tz": UTC,
        "sun": no_sun,
    }


def test_fixed_request_keeps_exact_fields_and_leaves_unrequested_time_empty(inputs):
    plan = build_device_plan(**inputs)
    assert plan.entity_id == CLIMATE
    assert plan.window_start == date(2026, 11, 27)
    assert plan.intervals == (
        PublishedInterval(datetime(2026, 11, 27, 8, tzinfo=UTC),
                          datetime(2026, 11, 27, 12, tzinfo=UTC),
                          {"temperature": 21}, "t21", "office", False),
    )


def test_rest_of_time_covers_the_full_local_window_including_before_now(inputs):
    inputs["programs"][0]["entities"][0]["default_label"] = "t15"
    inputs["tz"] = ZoneInfo("Europe/Brussels")
    plan = build_device_plan(**inputs)
    assert [(i.start, i.end, i.setting_id, i.rest_of_time) for i in plan.intervals] == [
        (datetime(2026, 11, 26, 23, tzinfo=UTC), datetime(2026, 11, 27, 7, tzinfo=UTC), "t15", True),
        (datetime(2026, 11, 27, 7, tzinfo=UTC), datetime(2026, 11, 27, 11, tzinfo=UTC), "t21", False),
        (datetime(2026, 11, 27, 11, tzinfo=UTC), datetime(2026, 12, 3, 23, tzinfo=UTC), "t15", True),
    ]
    assert plan.intervals[0].values == {"temperature": 15}


@pytest.mark.parametrize("when", ["program", "slot"])
def test_an_upcoming_conditional_slot_is_published_as_if_it_will_start(inputs, when):
    heating = inputs["programs"][0]
    target = heating if when == "program" else heating["profiles"][0]["days"][4][0]
    target["conditions"] = PRESENT  # whatever the condition says now: it is read at the start
    assert build_device_plan(**inputs).intervals == (
        PublishedInterval(datetime(2026, 11, 27, 8, tzinfo=UTC), datetime(2026, 11, 27, 12, tzinfo=UTC),
                          {"temperature": 21}, "t21", "office", False),)


@pytest.mark.parametrize("when", ["program", "slot"])
def test_a_slot_skipped_by_its_decision_is_removed_and_the_owner_default_stays(inputs, when):
    heating = inputs["programs"][0]
    heating["entities"][0]["default_label"] = "t15"
    target = heating if when == "program" else heating["profiles"][0]["days"][4][0]
    target["conditions"] = PRESENT
    plan = build_device_plan(**inputs, skipped=skipped("morning"))
    assert plan.intervals == (
        PublishedInterval(datetime(2026, 11, 27, tzinfo=UTC), datetime(2026, 12, 4, tzinfo=UTC),
                          {"temperature": 15}, "t15", "office", True),
    )


def test_a_skipped_decision_no_longer_counts_once_the_conditions_are_removed(inputs):
    """An administrator removes every condition after a ``skipped``: the engine runs the slot (no conditions, no gate),
    so the published schedule shows it too (nemesis review of #62)."""
    plan = build_device_plan(**inputs, skipped=skipped("morning"))
    assert [item.setting_id for item in plan.intervals] == ["t21"]


def test_a_decision_of_another_day_or_slot_removes_nothing(inputs):
    inputs["programs"][0]["conditions"] = PRESENT
    other = skipped("morning", day=date(2026, 11, 20)) | skipped("evening")
    assert len(build_device_plan(**inputs, skipped=other).intervals) == 1


@pytest.mark.parametrize("state", ["vacation", "disabled", "no_action", "unmanaged"])
def test_a_device_without_a_requested_setting_has_no_invented_values(inputs, state):
    if state == "vacation":
        inputs["vacation"] = True
    elif state == "disabled":
        inputs["programs"][0]["enabled"] = False
    elif state == "no_action":
        inputs["programs"][0]["profiles"][0]["days"][4][0]["label"] = "missing"
    else:
        inputs["entity_id"] = COVER
    assert build_device_plan(**inputs).intervals == ()


def test_solar_requests_use_the_date_specific_injected_sun_instant(inputs):
    heating = inputs["programs"][0]
    heating["profiles"][0]["days"][4][0]["start"] = {"sun": "sunrise", "offset": 15}
    inputs["sun"] = lambda event, day: datetime(day.year, day.month, day.day, 8, 20, tzinfo=UTC)
    plan = build_device_plan(**inputs)
    assert [(i.start, i.end) for i in plan.intervals] == [
        (datetime(2026, 11, 27, 8, 35, tzinfo=UTC), datetime(2026, 11, 27, 12, tzinfo=UTC))]


def test_unavailable_sun_and_too_short_slots_remain_gaps(inputs):
    inputs["programs"][0]["profiles"][0]["days"][4] = [
        {**slot("solar", "06:00", "07:00"), "start": {"sun": "sunrise"}},
        slot("short", "08:00", "08:03"),
    ]
    assert build_device_plan(**inputs).intervals == ()


def test_overnight_requests_include_yesterday_and_clip_the_last_day(inputs):
    heating = inputs["programs"][0]
    heating["profiles"][0]["days"][3] = [slot("yesterday", "22:00", "06:00")]
    heating["profiles"][0]["days"][4] = []
    plan = build_device_plan(**inputs)
    assert [(i.start, i.end, i.values) for i in plan.intervals] == [
        (datetime(2026, 11, 27, tzinfo=UTC), datetime(2026, 11, 27, 6, tzinfo=UTC), {"temperature": 21}),
        (datetime(2026, 12, 3, 22, tzinfo=UTC), datetime(2026, 12, 4, tzinfo=UTC), {"temperature": 21}),
    ]


@pytest.mark.parametrize(("mode", "expected"), [("away", 19), ("follow", 19), ("", None)])
def test_mode_selection_including_follows_uses_only_the_current_mode(inputs, mode, expected):
    heating = inputs["programs"][0]
    away = {"id": "away", "name": "Away", "days": [[] for _ in range(7)]}
    away["days"][4] = [slot("away", "09:00", "10:00", "t19")]
    heating["profiles"] += [away, {"id": "follow", "name": "Vacation", "follows": "Away", "days": [[] for _ in range(7)]}]
    plan = build_device_plan(**inputs, active_profiles={"office": mode})
    assert [(i.start, i.end, i.values) for i in plan.intervals] == ([] if expected is None else [
        (datetime(2026, 11, 27, 9, tzinfo=UTC), datetime(2026, 11, 27, 10, tzinfo=UTC), {"temperature": 19})])


def test_holiday_replaces_only_its_date_and_cuts_adjacent_overnight_requests(inputs):
    heating = inputs["programs"][0]
    heating["profiles"][0]["days"][3] = [slot("night", "22:00", "06:00")]
    heating["profiles"][0]["holiday"] = {"day": [slot("holiday", "10:00", "11:00", "t19")]}
    plan = build_device_plan(**inputs, holiday=Holiday(day=date(2026, 11, 27)))
    assert [(i.start, i.end, i.setting_id) for i in plan.intervals] == [
        (datetime(2026, 11, 27, 10, tzinfo=UTC), datetime(2026, 11, 27, 11, tzinfo=UTC), "t19"),
        (datetime(2026, 12, 3, 22, tzinfo=UTC), datetime(2026, 12, 4, tzinfo=UTC), "t21"),
    ]


@pytest.mark.parametrize(("until", "start"), [
    ("2026-11-26T09:00:00+00:00", datetime(2026, 11, 27, 8, tzinfo=UTC)),
    ("2026-11-27T09:30:00+00:00", datetime(2026, 11, 27, 9, 30, tzinfo=UTC)),
    ("2026-12-05T09:00:00+00:00", None),
])
def test_pause_expiry_resumes_requests_only_from_the_expiry_instant(inputs, until, start):
    inputs["programs"][0].update(enabled=False, paused_until=until)
    assert build_device_plan(**inputs).intervals == ((
        PublishedInterval(start, datetime(2026, 11, 27, 12, tzinfo=UTC),
                          {"temperature": 21}, "t21", "office", False),) if start else ())


def test_priority_hands_back_to_the_lower_request_when_the_higher_request_ends(inputs):
    low = inputs["programs"][0]
    high = deepcopy(low)
    high.update(id="high", priority=1)
    high["profiles"][0]["days"][4] = [slot("high", "09:00", "10:00", "t19")]
    plan = build_device_plan(**{**inputs, "programs": [low, high]})
    assert [(i.start.hour, i.end.hour, i.program_id, i.values) for i in plan.intervals] == [
        (8, 9, "office", {"temperature": 21}), (9, 10, "high", {"temperature": 19}),
        (10, 12, "office", {"temperature": 21}),
    ]


@pytest.mark.parametrize(("entity", "start", "end", "value"), [(CLIMATE, 8, 12, {"temperature": 21}), (COVER, 9, 10, {"position": 70})])
def test_device_specific_slots_and_values_are_not_trimmed_by_another_device(inputs, entity, start, end, value):
    heating = inputs["programs"][0]
    heating["entities"].append({"entity_id": COVER, "default_label": None, "label_overrides": {"t19": {"kind": "service", "service": "cover.set_cover_position", "data": {"position": 70}}}})
    heating["profiles"][0]["days"][4] = [
        {**slot("climate", "08:00", "12:00"), "entities": [CLIMATE]},
        {**slot("cover", "09:00", "10:00", "t19"), "entities": [COVER]},
    ]
    plan = build_device_plan(**{**inputs, "entity_id": entity})
    assert [(i.start.hour, i.end.hour, i.values) for i in plan.intervals] == [(start, end, value)]


@pytest.mark.parametrize(("priority", "count"), [(1, 0), (10, 1), (20, 1)])
def test_one_shots_are_suppressed_only_by_a_strictly_higher_priority_running_slot(inputs, priority, count):
    shot = deepcopy(inputs["programs"][0])
    shot.update(id="shot", priority=10)
    shot["profiles"][0]["days"][4] = [slot("shot", "09:00", None, "t19")]
    inputs["programs"][0]["priority"] = priority
    plan = build_device_plan(**{**inputs, "programs": [*inputs["programs"], shot]})
    events = [i for i in plan.intervals if i.end is None]
    assert events == ([PublishedInterval(datetime(2026, 11, 27, 9, tzinfo=UTC), None,
                                         {"temperature": 19}, "t19", "shot", False)] if count else [])


@pytest.mark.parametrize(("now", "count"), [(8, 1), (9, 1), (10, 0)])
def test_one_shots_are_emitted_at_their_scheduled_instant_without_past_replay(inputs, now, count):
    inputs["programs"][0]["profiles"][0]["days"][4] = [slot("shot", "09:00", None)]
    plan = build_device_plan(**{**inputs, "now": datetime(2026, 11, 27, now, tzinfo=UTC)})
    assert plan.intervals == ((PublishedInterval(datetime(2026, 11, 27, 9, tzinfo=UTC), None,
                                                 {"temperature": 21}, "t21", "office", False),) if count else ())


@pytest.mark.parametrize("reason", ["vacation", "disabled", "skipped", "missing_action"])
def test_ineligible_one_shots_do_not_publish_an_event(inputs, reason):
    heating = inputs["programs"][0]
    heating["profiles"][0]["days"][4] = [slot("shot", "09:00", None)]
    if reason == "vacation":
        inputs["vacation"] = True
    elif reason == "disabled":
        heating["enabled"] = False
    elif reason == "skipped":
        heating["conditions"] = PRESENT
        inputs["skipped"] = skipped("shot")
    else:
        heating["profiles"][0]["days"][4][0]["label"] = "missing"
    assert build_device_plan(**inputs).intervals == ()


def test_an_upcoming_conditional_one_shot_is_published(inputs):
    heating = inputs["programs"][0]
    heating["profiles"][0]["days"][4] = [slot("shot", "09:00", None, conditions=PRESENT)]
    assert [i.start.hour for i in build_device_plan(**inputs).intervals] == [9]


def test_skip_suppresses_one_segment_then_the_next_request_runs_normally(inputs):
    heating = inputs["programs"][0]
    heating["profiles"][0]["days"][4].append(slot("afternoon", "14:00", "16:00", "t19"))
    plan = build_device_plan(**inputs, skip_at={"office": datetime(2026, 11, 27, 8, tzinfo=UTC)})
    assert plan.intervals == (
        PublishedInterval(datetime(2026, 11, 27, 14, tzinfo=UTC), datetime(2026, 11, 27, 16, tzinfo=UTC),
                          {"temperature": 19}, "t19", "office", False),)


def test_another_device_consumes_the_skip_before_this_devices_later_request(inputs):
    heating = inputs["programs"][0]
    heating["entities"].append({"entity_id": COVER, "default_label": None})
    heating["profiles"][0]["days"][4] = [
        {**slot("cover", "08:00", "09:00", "t19"), "entities": [COVER]},
        {**slot("climate", "10:00", "12:00"), "entities": [CLIMATE]},
    ]
    plan = build_device_plan(**inputs, skip_at={"office": datetime(2026, 11, 27, 8, tzinfo=UTC)})
    assert [(i.start.hour, i.end.hour, i.values) for i in plan.intervals] == [(10, 12, {"temperature": 21})]


def test_existing_suppression_applies_only_from_now_until_the_exact_segment_changes(inputs):
    inputs["now"] = datetime(2026, 11, 27, 9, tzinfo=UTC)
    inputs["programs"][0]["entities"][0]["default_label"] = "t15"
    plan = build_device_plan(**inputs, suppressed_segments={CLIMATE: ("slot", "office", "morning", "2026-11-27T08:00:00+00:00")})
    assert [(i.start, i.end, i.setting_id) for i in plan.intervals] == [
        (datetime(2026, 11, 27, tzinfo=UTC), datetime(2026, 11, 27, 8, tzinfo=UTC), "t15"),
        (datetime(2026, 11, 27, 8, tzinfo=UTC), datetime(2026, 11, 27, 9, tzinfo=UTC), "t21"),
        (datetime(2026, 11, 27, 12, tzinfo=UTC), datetime(2026, 12, 4, tzinfo=UTC), "t15"),
    ]


def test_live_source_requires_injection_and_uses_resolved_data_instead_of_stored_fallback(inputs):
    inputs["programs"][0]["entities"][0]["label_overrides"] = {
        "t21": {"kind": "service", "service": "climate.set_temperature", "data": {"temperature": 21},
                "data_sources": {"temperature": {"entity_id": "input_number.target", "type": "number"}}}}
    with pytest.raises(ValueError, match="action_data is required"):
        build_device_plan(**inputs)
    plan = build_device_plan(**inputs, action_data=lambda eid, action: {"temperature": 19.5})
    assert plan.intervals[0].values == {"temperature": 19.5}


@pytest.mark.parametrize(("action", "expected"), [
    ({"kind": "scene", "scene": "scene.evening"}, {}),
    ({"kind": "unknown", "data": {"temperature": 21}}, {}),
    ({"kind": "service", "service": "unknown.apply", "data": {"unlisted": "quiet", "enabled": True, "level": 3, "ratio": 0.5,
                                                               "list": [1], "object": {}, "null": None, "nan": float("nan"), "inf": float("inf")}},
     {"unlisted": "quiet", "enabled": True, "level": 3, "ratio": 0.5}),
])
def test_action_values_are_generic_finite_scalars_and_unknown_kinds_have_no_values(inputs, action, expected):
    inputs["programs"][0]["entities"][0]["label_overrides"] = {"t21": action}
    assert build_device_plan(**inputs).intervals[0].values == expected


@pytest.mark.parametrize(("today", "start", "end", "elapsed_hours"), [
    (date(2026, 3, 29), datetime(2026, 3, 28, 23, tzinfo=UTC), datetime(2026, 4, 4, 22, tzinfo=UTC), 167),
    (date(2026, 10, 25), datetime(2026, 10, 24, 22, tzinfo=UTC), datetime(2026, 10, 31, 23, tzinfo=UTC), 169),
])
def test_dst_window_is_seven_local_dates_with_real_utc_boundaries(inputs, today, start, end, elapsed_hours):
    heating = inputs["programs"][0]
    heating["profiles"][0]["days"] = [[] for _ in range(7)]
    heating["entities"][0]["default_label"] = "t15"
    plan = build_device_plan(**{**inputs, "now": datetime(today.year, today.month, today.day, 12, tzinfo=UTC),
                               "tz": ZoneInfo("Europe/Brussels")})
    assert plan.window_start == today
    assert [(i.start, i.end) for i in plan.intervals] == [(start, end)]
    assert (plan.intervals[0].end - plan.intervals[0].start).total_seconds() == elapsed_hours * 3600


@pytest.mark.parametrize(("field", "value", "message"), [
    ("now", datetime(2026, 11, 27), "now must be timezone-aware"),
    ("skip_at", {"office": datetime(2026, 11, 27, 8)}, "skip_at must be timezone-aware"),
    ("paused_until", "2026-11-27T09:00:00", "paused_until must be timezone-aware"),
])
def test_naive_runtime_instants_are_rejected_instead_of_using_the_machine_zone(inputs, field, value, message):
    if field == "paused_until":
        inputs["programs"][0][field] = value
    else:
        inputs[field] = value
    with pytest.raises(ValueError, match=message):
        build_device_plan(**inputs)


def test_repeated_builds_with_a_shared_cache_preserve_inputs_and_identical_output(inputs):
    original = deepcopy(inputs["programs"])
    cache = OccurrenceCache()
    first = build_device_plan(**inputs, cache=cache)
    second = build_device_plan(**inputs, cache=cache)
    assert first == second
    assert first.intervals[0].values == {"temperature": 21}
    assert inputs["programs"] == original


def test_random_start_uses_the_stable_program_profile_slot_and_date_seed(inputs):
    heating = inputs["programs"][0]
    heating["id"] = "a"
    heating["profiles"][0].update(id="p", days=[[] for _ in range(7)])
    heating["profiles"][0]["days"][6] = [
        {**slot("s", "08:00", "14:00"), "start": {"time": "08:00", "random_minutes": 240}}]
    plan = build_device_plan(**{**inputs, "now": datetime(2026, 6, 21, 7, tzinfo=UTC)})
    assert [(i.start, i.end) for i in plan.intervals] == [
        (datetime(2026, 6, 21, 9, 17, tzinfo=UTC), datetime(2026, 6, 21, 14, tzinfo=UTC))]


@pytest.mark.parametrize(("day", "start", "end"), [
    (date(2026, 3, 29), datetime(2026, 3, 29, 1, 30, tzinfo=UTC), datetime(2026, 3, 29, 2, tzinfo=UTC)),
    (date(2026, 10, 25), datetime(2026, 10, 25, 0, 30, tzinfo=UTC), datetime(2026, 10, 25, 3, tzinfo=UTC)),
])
def test_dst_requests_use_real_instants_for_the_missing_and_repeated_hour(inputs, day, start, end):
    heating = inputs["programs"][0]
    heating["profiles"][0]["days"] = [[] for _ in range(7)]
    heating["profiles"][0]["days"][6] = [slot("dst", "02:30", "04:00")]
    plan = build_device_plan(**{**inputs, "now": datetime(day.year, day.month, day.day, tzinfo=UTC),
                               "tz": ZoneInfo("Europe/Brussels")})
    assert [(i.start, i.end) for i in plan.intervals] == [(start, end)]


def test_skip_waits_for_an_actual_winning_segment_change(inputs):
    high = deepcopy(inputs["programs"][0])
    high.update(id="high", priority=1)
    high["profiles"][0]["days"][4] = [slot("high", "07:00", "10:00", "t19")]
    plan = build_device_plan(**{**inputs, "programs": [*inputs["programs"], high]},
                             skip_at={"office": datetime(2026, 11, 27, 8, tzinfo=UTC)})
    assert plan.intervals == (
        PublishedInterval(datetime(2026, 11, 27, 7, tzinfo=UTC), datetime(2026, 11, 27, 10, tzinfo=UTC),
                          {"temperature": 19}, "t19", "high", False),)


def test_skip_neither_suppresses_nor_is_consumed_by_a_one_shot(inputs):
    inputs["programs"][0]["profiles"][0]["days"][4] = [
        slot("shot", "08:00", None, "t19"), slot("later", "10:00", "12:00")]
    assert build_device_plan(**inputs, skip_at={"office": datetime(2026, 11, 27, 8, tzinfo=UTC)}).intervals == (
        PublishedInterval(datetime(2026, 11, 27, 8, tzinfo=UTC), None, {"temperature": 19}, "t19", "office", False),)


def test_skip_at_an_end_suppresses_only_that_rest_of_time_segment(inputs):
    heating = inputs["programs"][0]
    heating["entities"][0]["default_label"] = "t15"
    heating["profiles"][0]["days"][5] = [slot("tomorrow", "08:00", "09:00", "t19")]
    plan = build_device_plan(**inputs, skip_at={"office": datetime(2026, 11, 27, 12, tzinfo=UTC)})
    assert [(i.start, i.end, i.setting_id) for i in plan.intervals] == [
        (datetime(2026, 11, 27, tzinfo=UTC), datetime(2026, 11, 27, 8, tzinfo=UTC), "t15"),
        (datetime(2026, 11, 27, 8, tzinfo=UTC), datetime(2026, 11, 27, 12, tzinfo=UTC), "t21"),
        (datetime(2026, 11, 28, 8, tzinfo=UTC), datetime(2026, 11, 28, 9, tzinfo=UTC), "t19"),
        (datetime(2026, 11, 28, 9, tzinfo=UTC), datetime(2026, 12, 4, tzinfo=UTC), "t15"),
    ]


def test_equal_priority_requests_use_creation_order_instead_of_input_order(inputs):
    later = deepcopy(inputs["programs"][0])
    later.update(id="later", created_at="2026-02-01T00:00:00+00:00")
    later["profiles"][0]["days"][4][0]["label"] = "t19"
    plan = build_device_plan(**{**inputs, "programs": [later, *inputs["programs"]]})
    assert [(i.program_id, i.values) for i in plan.intervals] == [("office", {"temperature": 21})]


# -- slots with an end setting (issue #93) published as a block ----------------------------------------------------


def _start_stop(inputs, **change):
    heating = inputs["programs"][0]
    heating["profiles"][0]["days"][4] = [{**slot("car", "09:00", "10:00", "t21", end_label="t19"), **change}]
    return heating


def test_a_slot_with_an_end_setting_is_a_block_then_its_end_setting_as_a_one_shot(inputs):
    _start_stop(inputs)
    plan = build_device_plan(**inputs)
    assert plan.intervals == (
        PublishedInterval(datetime(2026, 11, 27, 9, tzinfo=UTC), datetime(2026, 11, 27, 10, tzinfo=UTC),
                          {"temperature": 21}, "t21", "office", False),
        PublishedInterval(datetime(2026, 11, 27, 10, tzinfo=UTC), None, {"temperature": 19}, "t19", "office", False),
    )


def test_the_block_replaces_the_rest_of_the_time_under_it(inputs):
    heating = _start_stop(inputs)
    heating["entities"][0]["default_label"] = "t15"
    plan = build_device_plan(**inputs)
    assert [(i.start.hour, i.end and i.end.hour, i.setting_id, i.rest_of_time) for i in plan.intervals[:4]] == [
        (0, 9, "t15", True), (9, 10, "t21", False), (10, 0, "t15", True), (10, None, "t19", False)]


def test_a_higher_priority_slot_starting_inside_the_block_cuts_it(inputs):
    low = _start_stop(inputs, end={"time": "11:00"})
    high = deepcopy(low)
    high.update(id="high", priority=1)
    high["profiles"][0]["days"][4] = [slot("high", "10:00", "12:00", "t19")]
    plan = build_device_plan(**{**inputs, "programs": [low, high]})
    # Once the start ran, the engine commits the end and sends it at 11:00 whatever runs then;
    # the native codec drops that one-shot under the higher block.
    assert [(i.start.hour, i.end and i.end.hour, i.program_id) for i in plan.intervals] == [
        (9, 10, "office"), (10, 12, "high"), (11, None, "office")]


def test_an_end_without_its_start_is_outranked_by_a_higher_running_slot(inputs):
    low = _start_stop(inputs)
    low["profiles"][0]["days"][4][0]["conditions"] = PRESENT
    high = deepcopy(low)
    high.update(id="high", priority=1)
    high["profiles"][0]["days"][4] = [slot("high", "09:30", "12:00", "t19")]
    plan = build_device_plan(**{**inputs, "programs": [low, high]}, skipped=skipped("car"))
    assert [(i.start.hour, i.end and i.end.hour, i.program_id) for i in plan.intervals] == [(9, 12, "high")]


@pytest.mark.parametrize("reason", ["slot_condition", "program_condition"])
def test_a_skipped_start_stop_slot_publishes_no_block_and_no_end(inputs, reason):
    heating = _start_stop(inputs)
    target = heating if reason == "program_condition" else heating["profiles"][0]["days"][4][0]
    target["conditions"] = PRESENT
    assert build_device_plan(**inputs, skipped=skipped("car")).intervals == ()


def test_an_upcoming_conditional_start_stop_slot_publishes_its_block_and_its_end(inputs):
    heating = _start_stop(inputs)
    heating["profiles"][0]["days"][4][0]["conditions"] = PRESENT
    assert [(i.start.hour, i.end and i.end.hour, i.setting_id) for i in build_device_plan(**inputs).intervals] == [
        (9, 10, "t21"), (10, None, "t19")]


@pytest.mark.parametrize("reason", ["vacation", "disabled"])
def test_vacation_or_a_disabled_program_publishes_neither_end(inputs, reason):
    heating = _start_stop(inputs)
    if reason == "vacation":
        inputs["vacation"] = True
    else:
        heating["enabled"] = False
    assert build_device_plan(**inputs).intervals == ()


def test_a_started_block_keeps_its_past_part_and_its_end_after_now(inputs):
    _start_stop(inputs)
    plan = build_device_plan(**{**inputs, "now": datetime(2026, 11, 27, 9, 30, tzinfo=UTC)})
    assert [(i.start.hour, i.end and i.end.hour) for i in plan.intervals] == [(9, 10), (10, None)]
    plan = build_device_plan(**{**inputs, "now": datetime(2026, 11, 27, 10, 30, tzinfo=UTC)})
    assert [(i.start.hour, i.end and i.end.hour) for i in plan.intervals] == [(9, 10)]  # no past replay
