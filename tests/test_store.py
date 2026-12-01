"""Configuration storage defaults and compatible minor migrations."""

from copy import deepcopy

import pytest

from custom_components.weekly_planner.const import DOMAIN
from custom_components.weekly_planner.store import ConfigStoreError, PlannerStore, empty_config


def test_fresh_config_does_not_publish_any_schedule():
    config = empty_config()
    assert config["published_schedules"] == {}
    config["published_schedules"]["light.office"] = {"include_rest": True}
    assert empty_config()["published_schedules"] == {}


@pytest.mark.parametrize("minor", [1, 2, 3])
@pytest.mark.parametrize("published", [None, {}, {"unknown_domain.absent": {"include_rest": True}}])
async def test_old_configs_default_to_no_publication_and_preserve_saved_options(hass, hass_storage, minor, published):
    data = {"programs": [], "labels": [], "vacation": False}
    if published is not None:
        data["published_schedules"] = deepcopy(published)
    hass_storage[DOMAIN] = {"version": 3, "minor_version": minor, "key": DOMAIN, "data": data}
    store = PlannerStore(hass)
    await store.async_load()
    assert store.config["published_schedules"] == (published or {})
    await store.async_flush_config()
    assert hass_storage[DOMAIN]["minor_version"] == 5
    assert hass_storage[DOMAIN]["data"]["published_schedules"] == (published or {})


async def test_publication_migration_keeps_existing_priority_values(hass, hass_storage):
    programs = [{"id": "configured", "priority": 11}, {"id": "default"}]
    hass_storage[DOMAIN] = {"version": 3, "minor_version": 3, "key": DOMAIN,
                            "data": {"programs": deepcopy(programs)}}
    store = PlannerStore(hass)
    await store.async_load()
    assert store.programs == [{"id": "configured", "priority": 11}, {"id": "default"}]
    assert store.config["published_schedules"] == {}


OLD_WINDOW = {"entity_id": "binary_sensor.window", "value": "off"}
HA_WINDOW = {"condition": "state", "entity_id": "binary_sensor.window", "state": "off", "for": {"minutes": 5}}


def _old_program() -> dict:
    slot = {"id": "s1", "conditions": [OLD_WINDOW]}
    return {"id": "p1", "name": "Heating", "conditions": [OLD_WINDOW, {"value": 1}],
            "profiles": [{"id": "base", "days": [[slot]], "holiday": {"day": [deepcopy(slot)]}}]}


@pytest.mark.parametrize(("major", "minor"), [(3, 3), (3, 4)])
async def test_older_storage_converts_the_conditions_with_the_old_debounce_and_keeps_a_backup(
        hass, hass_storage, tmp_path, major, minor):
    hass.config.config_dir = str(tmp_path)
    (tmp_path / ".storage").mkdir()
    (tmp_path / ".storage" / DOMAIN).write_text("old file")
    hass_storage[DOMAIN] = {"version": major, "minor_version": minor, "key": DOMAIN,
                            "data": {"programs": [_old_program()], "labels": []}}
    store = PlannerStore(hass, {"debounce_min": 5})

    await store.async_load()

    program = store.programs[0]
    assert program["conditions"] == [HA_WINDOW, {"value": 1}]  # the unconvertible one is kept, invalid (Q3)
    assert program["profiles"][0]["days"][0][0]["conditions"] == [HA_WINDOW]
    assert program["profiles"][0]["holiday"]["day"][0]["conditions"] == [HA_WINDOW]
    assert store.conditions_report == {"converted": ["Heating"], "invalid": ["Heating"], "debounce_dropped": []}
    backups = [p.name for p in (tmp_path / ".storage").iterdir() if "backup" in p.name]
    assert len(backups) == 1 and backups[0].startswith(f"{DOMAIN}.v{major}.{minor}-backup-")
    assert (tmp_path / ".storage" / backups[0]).read_text() == "old file"


@pytest.mark.parametrize(("options", "expected_for"), [
    ({}, {"for": {"minutes": 2}}),  # the old default
    ({"debounce_min": 0}, {}),
    ({"debounce_min": "junk"}, {"for": {"minutes": 2}}),
])
async def test_the_converted_duration_is_the_old_debounce_option(hass, hass_storage, options, expected_for):
    hass_storage[DOMAIN] = {"version": 3, "minor_version": 4, "key": DOMAIN,
                            "data": {"programs": [{"id": "p1", "name": "P", "conditions": [OLD_WINDOW]}]}}
    store = PlannerStore(hass, options)
    await store.async_load()
    assert store.programs[0]["conditions"] == [
        {"condition": "state", "entity_id": "binary_sensor.window", "state": "off", **expected_for}]


async def test_current_storage_is_neither_converted_nor_backed_up(hass, hass_storage, tmp_path):
    hass.config.config_dir = str(tmp_path)
    (tmp_path / ".storage").mkdir()
    (tmp_path / ".storage" / DOMAIN).write_text("file")
    hass_storage[DOMAIN] = {"version": 3, "minor_version": 5, "key": DOMAIN,
                            "data": {"programs": [{"id": "p1", "name": "P", "conditions": [{"value": 1}]}]}}
    store = PlannerStore(hass)
    await store.async_load()
    assert store.conditions_report is None
    assert store.programs[0]["conditions"] == [{"value": 1}]
    assert [p.name for p in (tmp_path / ".storage").iterdir()] == [DOMAIN]


async def test_storage_of_a_newer_minor_is_refused_and_left_alone(hass, hass_storage):
    hass_storage[DOMAIN] = {"version": 3, "minor_version": 6, "key": DOMAIN, "data": {"programs": []}}
    store = PlannerStore(hass)
    with pytest.raises(ConfigStoreError, match=r"newer version \(3\.6 > 3\.5\)"):
        await store.async_load()
    assert store.read_only is True
    assert hass_storage[DOMAIN]["minor_version"] == 6


@pytest.mark.parametrize("runtime", [
    {"entities": {}, "programs": {}, "conditions": {"p1:0": True}},
    {"entities": {}, "programs": {}, "conditions": {}, "condition_decisions": {"2026-12-01": {"p1": {}}}},
])
async def test_the_runtime_drops_the_old_condition_values_and_keeps_the_decisions(hass, hass_storage, runtime):
    hass_storage[f"{DOMAIN}.runtime"] = {"version": 2, "key": f"{DOMAIN}.runtime", "data": deepcopy(runtime)}
    store = PlannerStore(hass)
    await store.async_load()
    assert "conditions" not in store.runtime
    assert store.runtime["condition_decisions"] == runtime.get("condition_decisions", {})
