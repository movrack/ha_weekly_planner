"""One-time Repairs notice of the conditions converted to Home Assistant conditions (#62, spec § 5.6)."""

from __future__ import annotations

import pytest
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import issue_registry as ir

from custom_components.weekly_planner import condition_notice
from custom_components.weekly_planner.const import DOMAIN
from custom_components.weekly_planner.store import PlannerStore

from .helpers import Recorder, local, program, setup, slot


def _issue(hass):
    return ir.async_get(hass).async_get_issue(DOMAIN, condition_notice.ISSUE)


@pytest.mark.parametrize("names", [
    None,
    {},
    {"converted": [], "invalid": [], "debounce_dropped": []},
])
async def test_nothing_converted_shows_no_notice(hass, names):
    store = PlannerStore(hass)
    assert condition_notice.async_conditions_migrated(hass, store, names) is False
    assert _issue(hass) is None and condition_notice.SHOWN not in store.runtime


async def test_the_notice_lists_the_programs_and_is_shown_only_once(hass):
    store = PlannerStore(hass)
    names = {"converted": ["Heating", "Covers"], "invalid": ["Covers"], "debounce_dropped": []}

    assert condition_notice.async_conditions_migrated(hass, store, names) is True
    issue = _issue(hass)
    assert issue.translation_key == "conditions_migrated" and issue.is_persistent is True
    assert issue.is_fixable is False and issue.severity is ir.IssueSeverity.WARNING
    assert issue.translation_placeholders == {
        "converted": "Heating, Covers", "debounce_dropped": "—", "invalid": "Covers", "wiki": condition_notice.WIKI_URL}
    assert store.runtime[condition_notice.SHOWN] is True

    ir.async_get(hass).async_delete(DOMAIN, condition_notice.ISSUE)  # the user dealt with it
    assert condition_notice.async_conditions_migrated(hass, store, {"converted": ["Lights"]}) is False
    assert _issue(hass) is None


async def test_a_program_listed_twice_is_named_once(hass):
    store = PlannerStore(hass)
    condition_notice.async_conditions_migrated(hass, store, {"converted": ["Heating", "Heating"]})
    assert _issue(hass).translation_placeholders["converted"] == "Heating"


async def test_starting_on_old_storage_shows_the_notice_and_rewrites_the_mirror(hass, hass_storage, freezer,
                                                                                 yaml_in_tmp):
    Recorder(hass)
    old = program(conditions=[{"entity_id": "person.anna", "op": "ne", "value": "home"}])
    engine = await setup(hass, hass_storage, freezer, [old], local(26, 7), debounce_min=3)

    assert engine.store.programs[0]["conditions"] == [
        {"condition": "not", "conditions": [{"condition": "state", "entity_id": "person.anna", "state": "home"}]}]
    assert _issue(hass).translation_placeholders["debounce_dropped"] == "office"
    assert "condition: not" in yaml_in_tmp.read_text()  # the mirror shows the new format


# -- invalid conditions at load (#62 T12, spec § 5.6) -----------------------------------------------------------------

BROKEN = [{"condition": "no_such_condition", "entity_id": "input_boolean.home"}]
FINE = [{"condition": "state", "entity_id": "input_boolean.home", "state": "on"}]


def _invalid_issue(hass):
    return ir.async_get(hass).async_get_issue(DOMAIN, condition_notice.INVALID_ISSUE)


async def test_an_invalid_list_is_kept_in_storage_and_skips_its_slot_with_the_reason_invalid(hass, hass_storage, freezer):
    Recorder(hass)
    bad = program(slots=[slot("s1", "08:00", "12:00", "t21", BROKEN)])
    engine = await setup(hass, hass_storage, freezer, [bad], local(26, 9, 0))

    assert engine.store.programs[0]["profiles"][0]["days"][0][0]["conditions"] == BROKEN
    decision = engine.store.runtime["condition_decisions"]["2026-10-26"]["office"]["s1"]
    assert decision["outcome"] == "skipped" and decision["reason"]["kind"] == "invalid"


async def test_the_notice_lists_the_programs_and_slots_and_clears_when_they_are_fixed(hass, hass_storage, freezer):
    Recorder(hass)
    hass.states.async_set("input_boolean.home", "on")
    bad_slot = program("heat", slots=[slot("s1", "08:00", "12:00", "t21", BROKEN)])
    bad_program = program("cover", conditions=BROKEN)
    good = program("light", slots=[slot("s1", "08:00", "12:00", "t21", FINE)])
    engine = await setup(hass, hass_storage, freezer, [bad_slot, bad_program, good], local(26, 7, 0))

    issue = _invalid_issue(hass)
    assert issue.translation_key == "invalid_conditions" and issue.is_fixable is False
    assert issue.translation_placeholders == {"lists": "heat (08:00), cover"}

    engine.store.program("cover")["conditions"] = FINE  # fixed, as a save does
    await engine.async_config_changed()
    assert _invalid_issue(hass).translation_placeholders == {"lists": "heat (08:00)"}

    for found in engine.store.program("heat")["profiles"][0]["days"]:
        found[0]["conditions"] = []
    await engine.async_config_changed()
    assert _invalid_issue(hass) is None


async def test_the_notice_follows_a_removed_entity(hass, hass_storage, freezer):
    Recorder(hass)
    registry = er.async_get(hass)
    entry = registry.async_get_or_create("input_boolean", "test", "home", suggested_object_id="home")
    by_registry_id = [{"condition": "state", "entity_id": entry.id, "state": "on"}]
    engine = await setup(hass, hass_storage, freezer, [program("heat", conditions=by_registry_id)], local(26, 7, 0))
    assert _invalid_issue(hass) is None

    registry.async_remove(entry.entity_id)
    await hass.async_block_till_done()

    assert _invalid_issue(hass).translation_placeholders == {"lists": "heat"}
    assert engine.store.program("heat")["conditions"] == by_registry_id  # kept
