"""Weekly Planner: weekly time-slot scheduling for any Home Assistant entity."""

from __future__ import annotations

import logging

from homeassistant.components import persistent_notification
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import ConfigType

from . import services, websocket, yaml_file
from .condition_notice import async_conditions_migrated
from .const import CONF_SHOW_SIDEBAR, DEFAULT_SHOW_SIDEBAR, DOMAIN
from .engine import PlannerEngine
from .frontend import (
    async_register_card,
    async_register_panel,
    async_unregister_card,
    async_unregister_panel,
)
from .messages import message
from .publisher import SchedulePublisher, async_remove_package
from .registry import async_finish_mode_migration
from .store import ConfigStoreError, PlannerStore
from .websocket import _descriptions
from .yaml_file import YamlSync

_LOGGER = logging.getLogger(__name__)

PLATFORMS: list[Platform] = [Platform.SWITCH]
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

type WeeklyPlannerConfigEntry = ConfigEntry[PlannerEngine]


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Register services and the websocket API once."""
    services.async_register(hass)
    websocket.async_register(hass)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: WeeklyPlannerConfigEntry) -> bool:
    """Set up Weekly Planner from a config entry."""
    store = PlannerStore(hass, entry.options)
    try:
        await store.async_load()
    except ConfigStoreError as err:
        # Never start from scratch over an unreadable file (spec § 8, S28).
        _LOGGER.error("Weekly Planner configuration unreadable, read-only mode: %s", err)
        persistent_notification.async_create(
            hass,
            message(hass, "storage"),
            title="Weekly Planner",
            notification_id=f"{DOMAIN}_storage",
        )
        return False

    async_finish_mode_migration(hass, entry, store)  # old per-program selects and their repair issue
    async_conditions_migrated(hass, store, store.conditions_report)  # old conditions converted (#62), told once
    engine = PlannerEngine(hass, store, dict(entry.options), entry.entry_id)
    entry.runtime_data = engine
    publisher = engine.publisher = SchedulePublisher(hass, engine)  # native schedules (#95), opt-in per device
    engine.on_plan_change = publisher.request
    yaml_sync = YamlSync(hass, engine, _descriptions)
    await yaml_sync.async_start()  # a hand-edited file is imported before the entities exist
    store.on_config_saved = yaml_sync.schedule_write
    if any((store.conditions_report or {}).values()):
        yaml_sync.schedule_write()  # the mirror shows the converted conditions (#62)
    entry.async_on_unload(yaml_sync.async_stop)
    if await async_register_card(hass):  # without the built card, the schedules still run
        await async_register_panel(hass, bool(entry.options.get(CONF_SHOW_SIDEBAR, DEFAULT_SHOW_SIDEBAR)))
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    await engine.async_start()
    yaml_sync.async_go_live()
    entry.async_on_unload(entry.add_update_listener(_async_options_updated))
    return True


async def _async_options_updated(hass: HomeAssistant, entry: WeeklyPlannerConfigEntry) -> None:
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: WeeklyPlannerConfigEntry) -> bool:
    """Unload a config entry; the published native schedules become empty (#95)."""
    await entry.runtime_data.publisher.async_stop(empty=True)
    await entry.runtime_data.async_stop()
    async_unregister_panel(hass)
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)


async def async_remove_entry(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Clean up when the integration is removed (spec § 9, S33)."""
    await async_unregister_card(hass)
    store = PlannerStore(hass)
    await store.async_remove()
    await hass.async_add_executor_job(yaml_file.remove_files, yaml_file.yaml_path(hass))
    await async_remove_package(hass)  # the generated schedules package, never a user file
