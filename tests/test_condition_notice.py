"""One-time Repairs notice of the conditions converted to Home Assistant conditions (#62, spec § 5.6)."""

from __future__ import annotations

import pytest
from homeassistant.helpers import issue_registry as ir

from custom_components.weekly_planner import condition_notice
from custom_components.weekly_planner.const import DOMAIN
from custom_components.weekly_planner.store import PlannerStore

from .helpers import Recorder, local, program, setup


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
