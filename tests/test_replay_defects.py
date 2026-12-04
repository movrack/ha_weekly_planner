"""Defects found while replaying the wiki recipes."""
from custom_components.weekly_planner.engine import blocking_states


def test_a_never_activated_button_or_scene_can_be_activated():
    for target in ("button.start", "input_button.start", "scene.evening"):
        assert blocking_states({}, target) == ("unavailable",)


def test_other_devices_still_wait_while_unknown():
    assert blocking_states({}, "switch.pump") == ("unavailable", "unknown")
    assert blocking_states({"target_entity_id": "number.x"}, "climate.room") == ("unavailable",)
