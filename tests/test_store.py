"""Configuration storage defaults and compatible minor migrations."""

from copy import deepcopy

import pytest

from custom_components.weekly_planner.const import DOMAIN
from custom_components.weekly_planner.store import PlannerStore, empty_config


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
    assert hass_storage[DOMAIN]["minor_version"] == 4
    assert hass_storage[DOMAIN]["data"]["published_schedules"] == (published or {})


async def test_publication_migration_keeps_existing_priority_values(hass, hass_storage):
    programs = [{"id": "configured", "priority": 11}, {"id": "default"}]
    hass_storage[DOMAIN] = {"version": 3, "minor_version": 3, "key": DOMAIN,
                            "data": {"programs": deepcopy(programs)}}
    store = PlannerStore(hass)
    await store.async_load()
    assert store.programs == [{"id": "configured", "priority": 11}, {"id": "default"}]
    assert store.config["published_schedules"] == {}
