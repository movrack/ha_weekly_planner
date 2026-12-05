"""Program and slot conditions run by Home Assistant's checkers (``ha_conditions.py``, spec § 5.6, #62).

The reason of a false list comes from HA's trace helpers (semi-internal API): the tests that read ``detail``
pin that behaviour and must be checked again on each Home Assistant bump.
"""

from __future__ import annotations

import asyncio
import logging
from copy import deepcopy
from datetime import datetime, timedelta

import pytest
import voluptuous as vol
from homeassistant.setup import async_setup_component
from homeassistant.util import dt as dt_util

from custom_components.weekly_planner.ha_conditions import (
    ConditionRegistry,
    async_compile,
    async_compile_or_invalid,
)
from custom_components.weekly_planner.validation import InvalidCondition

from .helpers import program, slot

DOOR, TEMP, AWAY = "binary_sensor.door", "sensor.temp", "input_boolean.away"


def door(state: str = "off", **extra) -> dict:
    return {"condition": "state", "entity_id": DOOR, "state": state, **extra}


def below(value: float) -> dict:
    return {"condition": "numeric_state", "entity_id": TEMP, "below": value}


@pytest.fixture
def expected_lingering_timers() -> bool:
    return True  # the sun integration keeps its timer


@pytest.fixture
async def house(hass, freezer):
    """Midday on a weekday, door closed, 18 °C, nobody away."""
    freezer.move_to(datetime(2026, 10, 28, 12, 0, tzinfo=dt_util.get_default_time_zone()))
    await async_setup_component(hass, "homeassistant", {})
    await async_setup_component(hass, "sun", {})
    hass.states.async_set(DOOR, "off")
    hass.states.async_set(TEMP, "18")
    hass.states.async_set(AWAY, "off")
    await hass.async_block_till_done()
    return hass


def _warnings(caplog) -> list[str]:
    return [r.getMessage() for r in caplog.records
            if r.levelno == logging.WARNING and r.name.endswith("ha_conditions")]


@pytest.mark.parametrize(("condition", "expected"), [
    (door("off"), True),
    (door("on"), False),
    (below(20), True),
    (below(15), False),
    ({"condition": "template", "value_template": "{{ is_state('input_boolean.away', 'off') }}"}, True),
    ({"condition": "template", "value_template": "{{ is_state('input_boolean.away', 'on') }}"}, False),
    ({"condition": "time", "after": "08:00:00", "before": "18:00:00"}, True),
    ({"condition": "time", "after": "13:00:00"}, False),
    ({"condition": "sun", "after": "sunrise", "before": "sunset"}, True),
    ({"condition": "sun", "before": "sunrise"}, False),
    ({"condition": "not", "conditions": [door("on")]}, True),
    ({"or": [door("on"), below(15)]}, False),
])
async def test_home_assistant_conditions_are_evaluated_as_in_an_automation(house, condition, expected):
    compiled = await async_compile(house, [condition], "office")
    assert compiled.evaluate()[0] is expected
    compiled.async_unload()


async def test_an_empty_list_is_true_without_reason(house):
    compiled = await async_compile(house, [], "office")
    assert compiled.evaluate() == (True, None)
    assert compiled.entities == frozenset()


async def test_the_reason_is_the_first_false_condition_with_what_home_assistant_compared(house):
    house.states.async_set(DOOR, "on")
    compiled = await async_compile(house, [below(20), door("off"), below(15)], "office")
    assert compiled.evaluate() == (False, {
        "kind": "false", "index": 1, "type": "state", "entity_id": DOOR,
        "detail": {"state": "on", "wanted_state": "off"}})


async def test_a_false_nested_condition_names_its_own_entity(house):
    house.states.async_set(TEMP, "25")
    compiled = await async_compile(house, [{"condition": "and", "conditions": [door("off"), below(20)]}], "office")
    ok, reason = compiled.evaluate()
    assert ok is False
    assert (reason["kind"], reason["index"], reason["type"], reason["entity_id"]) == ("false", 0, "and", TEMP)
    assert reason["detail"]["state"] == 25.0


async def test_an_unavailable_entity_makes_the_condition_false_and_is_logged(house, caplog):
    house.states.async_set(DOOR, "unavailable")
    compiled = await async_compile(house, [door("off")], "office")
    ok, reason = compiled.evaluate()
    assert ok is False
    assert reason["kind"] == "false"
    assert reason["detail"]["state"] == "unavailable"
    assert len(_warnings(caplog)) == 1


async def test_a_removed_entity_is_an_invalid_condition_warned_once_a_day(house, freezer, caplog):
    compiled = await async_compile(house, [door("off")], "office")
    house.states.async_remove(DOOR)
    for _ in range(3):
        ok, reason = compiled.evaluate()
        assert ok is False
    assert (reason["kind"], reason["index"], reason["entity_id"]) == ("invalid", 0, DOOR)
    assert "unknown entity" in reason["detail"]["error"]
    assert len(_warnings(caplog)) == 1
    freezer.tick(timedelta(days=1))
    compiled.evaluate()
    assert len(_warnings(caplog)) == 2


async def test_a_state_held_with_for_is_false_until_the_duration_elapsed(house, freezer):
    compiled = await async_compile(house, [door("off", **{"for": {"minutes": 5}})], "office")
    house.states.async_set(DOOR, "on")
    house.states.async_set(DOOR, "off")
    assert compiled.evaluate()[0] is False
    freezer.tick(timedelta(minutes=6))
    assert compiled.evaluate()[0] is True
    assert compiled.max_for == timedelta(minutes=5)


@pytest.mark.parametrize(("conditions", "index", "kind"), [
    ([door(), {"condition": "numeric_state", "entity_id": TEMP, "below": 20, "for": {"minutes": 5}}],
     1, "numeric_state"),
    ([{"condition": "numeric_state", "entity_id": TEMP}], 0, "numeric_state"),
    ([{"condition": "no_such_condition"}], 0, "no_such_condition"),
])
async def test_a_condition_home_assistant_refuses_is_refused_with_its_position(house, conditions, index, kind):
    with pytest.raises(InvalidCondition) as err:
        await async_compile(house, conditions, "office")
    assert (err.value.index, err.value.kind) == (index, kind)
    assert err.value.message


@pytest.mark.parametrize("conditions", [
    [{"condition": "trigger", "id": "x"}],
    [{"condition": "or", "conditions": [door(), {"condition": "trigger", "id": "x"}]}],
])
async def test_a_trigger_condition_is_refused(house, conditions):
    with pytest.raises(vol.Invalid) as err:
        await async_compile(house, conditions, "office")
    assert err.value.msg == "trigger_condition"


async def test_a_stored_list_that_became_invalid_is_kept_and_always_false(house):
    raw = [door(), {"condition": "numeric_state", "entity_id": TEMP}]
    compiled = await async_compile_or_invalid(house, raw, "office")
    assert compiled.valid is False
    assert compiled.raw == raw
    ok, reason = compiled.evaluate()
    assert ok is False
    assert (reason["kind"], reason["index"], reason["type"]) == ("invalid", 1, "numeric_state")


async def test_the_raw_list_is_never_changed_by_validation(house):
    raw = [door(**{"for": {"minutes": 5}}), {"or": [below(20)]}]
    before = deepcopy(raw)
    compiled = await async_compile(house, raw, "office")
    assert raw == before
    assert compiled.raw == before
    assert compiled.raw is not raw


async def test_entities_read_by_a_template_are_not_tracked(house):
    """Known limit (spec § 5.6): only entities named in the conditions are found; templates are polled."""
    compiled = await async_compile(house, [
        door(), {"condition": "template", "value_template": "{{ is_state('input_boolean.away', 'off') }}"}],
        "office")
    assert compiled.entities == frozenset({DOOR})
    assert compiled.needs_polling is True
    plain = await async_compile(house, [door()], "office")
    assert plain.needs_polling is False


async def test_a_change_of_a_cited_entity_is_reported_until_tracking_stops(house):
    compiled = await async_compile(house, [door()], "office")
    calls = []
    unsubscribe = await compiled.async_track_changes(lambda: calls.append(1))
    house.states.async_set(DOOR, "on")
    await house.async_block_till_done()
    assert len(calls) == 1
    unsubscribe()
    house.states.async_set(DOOR, "off")
    await house.async_block_till_done()
    assert len(calls) == 1


async def test_editing_one_list_unloads_only_its_checker(house):
    registry = ConditionRegistry(house)
    office = program("office", slots=[slot("s1", "08:00", "12:00", conditions=[door()])], conditions=[below(20)])
    kitchen = program("kitchen", slots=[slot("k1", "08:00", "12:00", conditions=[door()])])
    await registry.async_sync([office, kitchen])
    old_slot = registry.get("office", "s1", [door()])
    own = registry.get("office", None, [below(20)])
    other = registry.get("kitchen", "k1", [door()])
    assert len(registry.lists()) == 3

    edited = program("office", slots=[slot("s1", "08:00", "12:00", conditions=[door("on")])], conditions=[below(20)])
    await registry.async_sync([edited, kitchen])
    assert old_slot.unloaded is True
    assert registry.get("office", "s1", [door()]) is None
    assert registry.get("office", "s1", [door("on")]) is not None
    assert (own.unloaded, other.unloaded) == (False, False)
    assert registry.get("office", None, [below(20)]) is own

    await registry.async_sync([kitchen])
    assert own.unloaded is True
    registry.async_unload()
    assert other.unloaded is True
    assert registry.lists() == []


async def test_the_registry_keeps_a_stored_invalid_list_instead_of_failing(house):
    registry = ConditionRegistry(house)
    broken = [{"condition": "trigger", "id": "x"}]
    await registry.async_sync([program("office", slots=[slot("s1", "08:00", "12:00", conditions=broken)])])
    ok, reason = registry.get("office", "s1", broken).evaluate()
    assert ok is False
    assert reason["kind"] == "invalid"
    assert reason["detail"] == {"error": "trigger_condition"}
    registry.async_unload()


async def test_a_false_template_gives_its_position_without_detail(house):
    compiled = await async_compile(house, [{"condition": "template", "value_template": "{{ false }}"}], "office")
    assert compiled.evaluate() == (False, {"kind": "false", "index": 0, "type": "template"})


async def test_a_stored_list_whose_checker_cannot_be_built_is_invalid(house):
    broken = [door(enabled="{{ no_such_function() }}")]
    compiled = await async_compile_or_invalid(house, broken, "office")
    ok, reason = compiled.evaluate()
    assert (ok, reason["kind"], reason["index"]) == (False, "invalid", None)
    assert "enabled" in reason["detail"]["error"]


async def test_any_error_of_a_checker_counts_as_invalid_warned_once_and_never_escapes(house, caplog):
    """A custom integration's checker may raise anything: the list is false (``invalid``), the engine goes on."""
    compiled = await async_compile(house, [door("off")], "office")

    def broken():
        raise RuntimeError("device condition exploded")

    compiled._checkers[0].async_check = broken
    for _ in range(3):
        ok, reason = compiled.evaluate()
        assert ok is False
    assert (reason["kind"], reason["index"]) == ("invalid", 0)
    assert "device condition exploded" in reason["detail"]["error"]
    assert len(_warnings(caplog)) == 1


async def test_a_cancellation_inside_a_checker_is_not_swallowed(house):
    compiled = await async_compile(house, [door("off")], "office")

    def cancelled():
        raise asyncio.CancelledError

    compiled._checkers[0].async_check = cancelled
    with pytest.raises(asyncio.CancelledError):
        compiled.evaluate()


async def test_an_unavailable_numeric_sensor_makes_the_condition_false_and_names_it(house):
    house.states.async_set(TEMP, "unavailable")
    ok, reason = (await async_compile(house, [below(20)], "office")).evaluate()
    assert ok is False and reason["type"] == "numeric_state" and reason["entity_id"] == TEMP
