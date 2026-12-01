"""``rename_entity`` follows renames inside Home Assistant conditions, nested ones included (#62)."""

from __future__ import annotations

from copy import deepcopy

import pytest

from custom_components.weekly_planner.registry import rename_entity

from .helpers import program, slot

OLD, NEW = "binary_sensor.door", "binary_sensor.front_door"


def _state(entity_id):
    return {"condition": "state", "entity_id": entity_id, "state": "on"}


@pytest.mark.parametrize(("before", "after"), [
    (_state(OLD), _state(NEW)),
    ({**_state([OLD, "binary_sensor.back"])}, {**_state([NEW, "binary_sensor.back"])}),
    ({**_state([OLD, NEW])}, {**_state([NEW])}),
    ({"condition": "not", "conditions": [{"condition": "or", "conditions": [_state(OLD)]}]},
     {"condition": "not", "conditions": [{"condition": "or", "conditions": [_state(NEW)]}]}),
    ({"or": [_state("binary_sensor.back"), {"and": [_state(OLD)]}]},
     {"or": [_state("binary_sensor.back"), {"and": [_state(NEW)]}]}),
    ({"condition": "numeric_state", "entity_id": OLD, "attribute": "level", "above": 1},
     {"condition": "numeric_state", "entity_id": NEW, "attribute": "level", "above": 1}),
])
def test_rename_rewrites_the_entity_of_program_and_slot_conditions_at_any_depth(before, after):
    prog = program(slots=[slot("s", "08:00", "09:00", conditions=[deepcopy(before)])], conditions=[before])
    config = {"labels": [], "programs": [prog]}
    assert rename_entity(config, OLD, NEW)
    assert prog["conditions"] == [after]
    assert prog["profiles"][0]["days"][0][0]["conditions"] == [after]
    assert prog["revision"] == 2


@pytest.mark.parametrize("conditions", [
    [_state("binary_sensor.back")],
    [{"condition": "template", "value_template": "{{ is_state('binary_sensor.door', 'on') }}"}],
    [{"condition": "time", "after": "08:00"}],
])
def test_rename_leaves_conditions_without_the_entity_alone(conditions):
    prog = program(conditions=conditions)
    config = {"labels": [], "programs": [prog]}
    assert not rename_entity(config, OLD, NEW)
    assert prog["revision"] == 1
