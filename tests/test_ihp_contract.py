"""Compatibility claim with Intelligent Heating Pilot (IHP) v0.8.0, the first consumer of published schedules (#95).

IHP is not installed: ``IhpV080`` reproduces the two behaviours of IHP v0.8.0 that Weekly Planner relies on,
as read in its source and measured on a real instance (the measures are in issue #95 and the git history of its plan):

* refresh filter (``event_bridge._has_meaningful_scheduler_change``): IHP rereads a native schedule only
  when its state, its ``next_event`` attribute or an attribute named ``actions`` changes;
* native reader (``native_schedule_reader.py``): ``schedule.get_schedule``, today + 7 days, the earliest
  block starting after now; its target is the block's ``temperature`` with "Drive Native Schedules" on,
  else the thermostat's comfort preset.

IHP only reads: Weekly Planner never calls it and still applies every normal transition itself. These tests
pin what a published schedule must offer IHP; a new IHP version is supported once they are re-checked
against its source (a change of its internal filter is not a documented contract).
"""

from __future__ import annotations

from datetime import datetime, time, timedelta

from homeassistant.core import State
from homeassistant.util import dt as dt_util

from custom_components.weekly_planner.const import DOMAIN

from .helpers import CLIMATE, Recorder, local, program, setup, slot, tick
from .test_publisher import publish

SCHEDULE = "schedule.weekly_climate_office"
COMFORT = ("preset_mode", "comfort")


class IhpV080:
    """What IHP v0.8.0 does with a native schedule (simulation of its reader and refresh filter)."""

    def __init__(self, hass, entity_id: str, *, drive_native: bool) -> None:
        self.hass = hass
        self.entity_id = entity_id
        self.drive_native = drive_native

    @staticmethod
    def meaningful_change(old: State, new: State) -> bool:
        return (old.state != new.state or old.attributes.get("next_event") != new.attributes.get("next_event")
                or old.attributes.get("actions") != new.attributes.get("actions"))

    async def target(self) -> tuple[datetime, object] | None:
        """(start, target) of the earliest future block over today + 7 days; None: nothing to preheat."""
        response = await self.hass.services.async_call(
            "schedule", "get_schedule", {"entity_id": self.entity_id}, blocking=True, return_response=True)
        week = response[self.entity_id]
        now = dt_util.now()
        days = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
        for offset in range(8):
            day = now.date() + timedelta(days=offset)
            for block in sorted(week[days[day.weekday()]], key=lambda b: b["from"]):
                start = datetime.combine(day, time.fromisoformat(str(block["from"])), now.tzinfo)
                if start > now:
                    data = block.get("data") or {}
                    return start, data.get("temperature") if self.drive_native else COMFORT
        return None


def heating(*day: dict) -> dict:
    return program(slots=list(day) or [slot("s1", "08:00", "12:00", "t21")])


async def start(hass, hass_storage, freezer, at, programs=None):
    Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, programs or [heating()], at,
                         config={"published_schedules": {CLIMATE: {}}})
    await publish(hass, freezer)
    return engine


async def edit(engine, hass, freezer, *day: dict) -> None:
    engine.store.programs[0] = heating(*day)
    await engine.async_config_changed()
    await publish(hass, freezer)


async def test_ihp_targets_the_next_block_temperature_or_its_comfort_preset(hass, hass_storage, freezer, ha_package):
    await start(hass, hass_storage, freezer, local(26, 7, 0))
    assert await IhpV080(hass, SCHEDULE, drive_native=True).target() == (local(26, 8, 0), 21)
    assert await IhpV080(hass, SCHEDULE, drive_native=False).target() == (local(26, 8, 0), COMFORT)


async def test_the_rest_of_the_time_does_not_hide_the_next_requested_block(hass, hass_storage, freezer, ha_package):
    """Defaults are not published by default: IHP anticipates the comfort block, not the eco default."""
    await start(hass, hass_storage, freezer, local(26, 13, 0))
    assert await IhpV080(hass, SCHEDULE, drive_native=True).target() == (local(27, 8, 0), 21)


async def test_an_edit_during_an_active_block_reaches_ihp_through_the_actions_marker(hass, hass_storage, freezer, ha_package):
    engine = await start(hass, hass_storage, freezer, local(26, 9, 0))
    before = hass.states.get(SCHEDULE)
    await edit(engine, hass, freezer, slot("s1", "08:00", "12:00", "t21"), slot("s2", "18:00", "20:00", "t25"))
    after = hass.states.get(SCHEDULE)
    assert (before.state, before.attributes["next_event"]) == (after.state, after.attributes["next_event"])
    assert IhpV080.meaningful_change(before, after)  # only ``actions`` changed: rev-1 -> rev-2
    assert (before.attributes["actions"], after.attributes["actions"]) == ("rev-1", "rev-2")


async def test_an_edit_of_the_next_block_moves_next_event(hass, hass_storage, freezer, ha_package):
    engine = await start(hass, hass_storage, freezer, local(26, 7, 0))
    before = hass.states.get(SCHEDULE)
    await edit(engine, hass, freezer, slot("s1", "07:30", "12:00", "t25"))
    after = hass.states.get(SCHEDULE)
    assert IhpV080.meaningful_change(before, after)
    assert after.attributes["next_event"] == local(26, 7, 30)
    assert await IhpV080(hass, SCHEDULE, drive_native=True).target() == (local(26, 7, 30), 25)


async def test_unloading_weekly_empties_the_schedule_so_ihp_stops_preheating(hass, hass_storage, freezer, ha_package):
    await start(hass, hass_storage, freezer, local(26, 9, 0))
    before = hass.states.get(SCHEDULE)
    entry = hass.config_entries.async_entries(DOMAIN)[0]
    assert await hass.config_entries.async_unload(entry.entry_id)
    await tick(hass, freezer, timedelta(seconds=1))
    after = hass.states.get(SCHEDULE)
    assert IhpV080.meaningful_change(before, after) and after.state == "off"
    assert await IhpV080(hass, SCHEDULE, drive_native=True).target() is None
