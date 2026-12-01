"""More engine scenarios: profiles, skip, conditions, retries, registry, storage, journal."""

from __future__ import annotations

import asyncio
from datetime import timedelta

import pytest
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import issue_registry as ir
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.weekly_planner.const import DOMAIN
from custom_components.weekly_planner.store import PlannerStore

from .helpers import CLIMATE, Recorder, act, go_to, local, program, scene, setup, slot, temp, tick

VACUUM = "vacuum.rocky"


async def test_mode_change_mid_slot(hass, hass_storage, freezer):  # S36
    rec = Recorder(hass)
    prog = program()
    prog["profiles"].append({"id": "summer", "name": "Été",
                             "days": [[slot("x", "08:00", "12:00", "t25")] for _ in range(7)]})
    hass.states.async_set("input_select.house", "Base", {"options": ["Base", "Été"]})
    await setup(hass, hass_storage, freezer, [prog], local(26, 9, 0),
                config={"mode_selector": "input_select.house", "default_mode": "Base"})
    hass.states.async_set("input_select.house", "Été", {"options": ["Base", "Été"]})
    await hass.async_block_till_done()
    assert rec.calls[-1][1] == {"temperature": 25}


async def test_skip_next_and_apply_now(hass, hass_storage, freezer):  # S42
    rec = Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [program()], local(26, 7, 0))
    count = len(rec.calls)
    engine.skip_next("office")
    await go_to(hass, freezer, local(26, 8, 0))
    assert len(rec.calls) == count  # start skipped
    await engine.async_apply_now("office")
    await hass.async_block_till_done()
    assert rec.calls[-1][1] == {"temperature": 21}


async def test_missed_end_is_caught_up(hass, hass_storage, freezer):  # S8
    rec = Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [program(reapply=False)], local(26, 9, 0))
    entry = hass.config_entries.async_entries(DOMAIN)[0]
    engine.store.runtime["entities"][CLIMATE]["segment"] = ["slot", "office", "s1", "x"]
    await engine.store._runtime.async_save(engine.store.runtime)
    await hass.config_entries.async_unload(entry.entry_id)
    freezer.move_to(local(26, 13, 0))
    await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    await tick(hass, freezer, timedelta(seconds=31))
    assert rec.calls[-1][1] == {"temperature": 15}  # the end runs although reapply is off


async def test_stale_action_dropped(hass, hass_storage, freezer):  # S21
    rec = Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [program()], local(26, 9, 0))
    count = len(rec.calls)
    await engine._async_send_call(
        CLIMATE, temp(30), "test", ["slot", "office", "s1", "stale"], False)
    assert len(rec.calls) == count


@pytest.mark.parametrize(("minutes", "expected"), [(1, 15), (3, 21)])
async def test_a_condition_with_for_holds_until_its_duration_elapsed(hass, hass_storage, freezer, minutes, expected):
    """No debounce of our own any more (#62): HA's ``for:`` gives the duration, read again every minute."""
    rec = Recorder(hass)
    freezer.move_to(local(26, 8, 50))
    hass.states.async_set("input_boolean.home", "on")
    cond = [{"condition": "state", "entity_id": "input_boolean.home", "state": "on", "for": {"minutes": 2}}]
    await setup(hass, hass_storage, freezer, [program(conditions=cond)], local(26, 9, 0))
    assert rec.calls[-1][1] == {"temperature": 21}  # on for long enough before the start
    hass.states.async_set("input_boolean.home", "off")
    await hass.async_block_till_done()
    assert rec.calls[-1][1] == {"temperature": 15}  # off: false at once
    hass.states.async_set("input_boolean.home", "on")  # back on: true again only 2 minutes later
    await tick(hass, freezer, timedelta(minutes=minutes))
    assert rec.calls[-1][1] == {"temperature": expected}


async def test_rename_entity_follows(hass, hass_storage, freezer):  # S32
    registry = er.async_get(hass)
    registry.async_get_or_create("climate", "test", "office", suggested_object_id="office")
    Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [program()], local(26, 7, 0))
    registry.async_update_entity(CLIMATE, new_entity_id="climate.bureau")
    await hass.async_block_till_done()
    assert engine.store.programs[0]["entities"][0]["entity_id"] == "climate.bureau"


async def test_removed_entity_raises_repair(hass, hass_storage, freezer):
    await setup(hass, hass_storage, freezer, [program()], local(26, 7, 0))
    assert ir.async_get(hass).async_get_issue(DOMAIN, "missing_entities") is not None


async def test_corrupt_storage_is_read_only(hass, hass_storage):  # S28
    hass_storage[DOMAIN] = {"version": 99, "minor_version": 1, "key": DOMAIN, "data": {}}
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)
    assert not await hass.config_entries.async_setup(entry.entry_id)
    assert hass_storage[DOMAIN]["version"] == 99  # untouched


async def test_service_error_is_retried_then_notified(hass, hass_storage, freezer):
    prog = program(slots=[slot("clean", "23:00", None, "start")],
                   entities=[{"entity_id": VACUUM, "default_label": None, "label_overrides": {}}])
    hass.states.async_set(VACUUM, "docked")
    calls: list = []

    async def failing(call):
        calls.append(call)
        raise HomeAssistantError("offline")

    hass.services.async_register("vacuum", "start", failing)
    await setup(hass, hass_storage, freezer, [prog], local(26, 22, 0))
    await go_to(hass, freezer, local(26, 23, 0))
    assert len(calls) == 1
    for minutes, expected in ((1, 2), (2, 3), (5, 4), (10, 5), (15, 6)):
        await tick(hass, freezer, timedelta(minutes=minutes, seconds=5))
        assert len(calls) == expected
    await tick(hass, freezer, timedelta(minutes=30))
    assert len(calls) == 6  # given up after the last step
    from homeassistant.components import persistent_notification

    notifications = persistent_notification._async_get_or_create_notifications(hass)
    assert f"{DOMAIN}_{VACUUM}_failed" in notifications


async def test_validation_error_is_not_retried(hass, hass_storage, freezer):
    calls: list = []

    async def refuse(call):
        calls.append(call)
        raise ServiceValidationError("not valid")

    hass.services.async_register("climate", "set_temperature", refuse)
    hass.states.async_set(CLIMATE, "heat", {})
    await setup(hass, hass_storage, freezer, [program()], local(26, 9, 0))
    count = len(calls)
    assert count >= 1
    await tick(hass, freezer, timedelta(minutes=30))
    assert len(calls) == count


async def test_journal_records_decisions_and_sent_actions(hass, hass_storage, freezer, hass_ws_client):  # S31
    Recorder(hass)
    await setup(hass, hass_storage, freezer, [program(slots=[slot("d", "00:00", "24:00", "t21")])], None)
    ws = await hass_ws_client(hass)
    await ws.send_json_auto_id({"type": f"{DOMAIN}/journal", "entity_id": CLIMATE})
    entries = (await ws.receive_json())["result"]["segments"]
    assert any(e.get("segment") and e["action"]["data"] == {"temperature": 21} for e in entries)
    assert any(e.get("sent") and e["action"]["data"] == {"temperature": 21} for e in entries)


async def test_storage_version_three(hass, hass_storage, freezer):  # S20
    engine = await setup(hass, hass_storage, freezer, [program()], local(26, 7, 0))
    assert hass_storage[DOMAIN]["version"] == 3
    store = PlannerStore(hass)
    await store.async_load()
    assert store.programs[0]["id"] == "office" and "modes" not in store.config and store.config["labels"]
    assert engine.store.read_only is False


async def test_stop_after_startup_event_removes_no_fired_listener(hass, hass_storage, freezer, caplog):
    """The one-shot started listener must not be removed again once it has fired."""
    import logging

    from homeassistant.const import EVENT_HOMEASSISTANT_STARTED
    from homeassistant.core import CoreState

    hass.set_state(CoreState.not_running)
    await hass.config.async_update(time_zone="Europe/Brussels")
    freezer.move_to(local(26, 9, 0))
    hass_storage[DOMAIN] = {"version": 2, "minor_version": 1, "key": DOMAIN,
                            "data": {"vacation": False, "labels": [], "programs": [program()]}}
    entry = MockConfigEntry(domain=DOMAIN, data={}, options={})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    hass.set_state(CoreState.running)
    hass.bus.async_fire(EVENT_HOMEASSISTANT_STARTED)
    await hass.async_block_till_done()
    await tick(hass, freezer, timedelta(seconds=31))
    caplog.clear()
    with caplog.at_level(logging.ERROR):
        await entry.runtime_data.async_stop()
    assert "Unable to remove unknown job listener" not in caplog.text
    assert not [r for r in caplog.records if r.levelno >= logging.ERROR]


async def test_a_scene_and_a_matching_service_suit_the_entity(hass, hass_storage, freezer):
    Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [program()], local(26, 9, 0))
    assert engine.accepts(CLIMATE, scene("scene.work"))
    assert engine.accepts(CLIMATE, act("climate.set_temperature", temperature=20))


_HOME = {"condition": "state", "entity_id": "input_boolean.home", "state": "on"}


@pytest.mark.parametrize(("reapply", "expected"), [(True, [21]), (False, [])])
async def test_a_condition_turning_true_inside_a_slot_applies_it_unless_reapply_is_off(
        hass, hass_storage, freezer, reapply, expected):
    rec = Recorder(hass)
    hass.states.async_set("input_boolean.home", "off")
    prog = program(slots=[slot("s1", "08:00", "12:00", "t21", [_HOME])], reapply=reapply)
    await setup(hass, hass_storage, freezer, [prog], local(26, 9, 0), debounce_min=0)
    rec.calls.clear()
    hass.states.async_set("input_boolean.home", "on")
    await hass.async_block_till_done()
    assert [data["temperature"] for _, data in rec.calls] == expected


@pytest.mark.parametrize(("conditions", "expected"), [
    ([_HOME], 21),
    ([{"condition": "not", "conditions": [_HOME]}], 15),
    ([{"entity_id": "input_boolean.home", "op": "eq", "value": "on"}], 15),  # old format, not converted: invalid
])
async def test_a_slot_runs_while_its_conditions_hold_and_an_invalid_list_counts_as_false(
        hass, hass_storage, freezer, conditions, expected):
    rec = Recorder(hass)
    hass.states.async_set("input_boolean.home", "on")
    await setup(hass, hass_storage, freezer, [program(slots=[slot("s1", "08:00", "12:00", "t21", conditions)])],
                local(26, 9, 0))
    assert rec.calls[-1][1] == {"temperature": expected}


@pytest.mark.parametrize(("states", "expected"), [(["off", "on"], []), (["on", "off"], [15]), (["off"], [15])])
async def test_condition_changes_during_a_pass_are_read_once_after_it_at_their_latest_state(
        hass, hass_storage, freezer, states, expected):
    """HA's checkers read the state now (#62): changes made while a pass holds the engine are not replayed."""
    rec = Recorder(hass)
    hass.states.async_set("input_boolean.home", "on")
    prog = program(slots=[slot("s1", "08:00", "12:00", "t21", [_HOME])])
    engine = await setup(hass, hass_storage, freezer, [prog], local(26, 9, 0))
    rec.calls.clear()
    async with engine._lock:  # a pass in progress (private: the only way to hold one open)
        for state in states:
            hass.states.async_set("input_boolean.home", state)
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        assert rec.calls == []  # nothing decided while the pass holds the engine
    await hass.async_block_till_done()
    assert [data["temperature"] for _, data in rec.calls] == expected


@pytest.mark.parametrize(("keeps_going", "expected"), [(True, [21]), (False, [])])
async def test_a_stopped_engine_ends_the_pass_before_sending(hass, hass_storage, freezer, monkeypatch,
                                                              keeps_going, expected):
    rec = Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [program()], local(26, 7, 0))
    rec.calls.clear()
    freezer.move_to(local(26, 9, 0))

    async def pause() -> bool:  # the engine stops while the pass is between two entities
        return keeps_going

    monkeypatch.setattr(engine, "_pause", pause)
    await engine.async_recompute("modification")
    assert [data["temperature"] for _, data in rec.calls] == expected


async def test_a_consumed_skip_is_forgotten_and_the_next_start_applies(hass, hass_storage, freezer):
    rec = Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [program()], local(26, 7, 0))
    rec.calls.clear()
    engine.skip_next("office")
    await go_to(hass, freezer, local(26, 8, 0))
    assert rec.calls == []  # the skipped start
    await engine.async_recompute("modification")  # the next full pass forgets the consumed skip
    assert "skip_at" not in engine.store.runtime["programs"]["office"]  # runtime: not exposed elsewhere
    await go_to(hass, freezer, local(27, 8, 0))
    assert [data["temperature"] for _, data in rec.calls][-1] == 21  # the skip did not outlive its start


async def test_vacation_enters_an_entity_that_has_no_action_without_sending(hass, hass_storage, freezer):
    rec = Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [program(default=None)], local(26, 7, 0))
    rec.calls.clear()
    await engine.async_set_vacation(True)
    assert rec.calls == []  # no default, nothing to send
    assert engine.store.runtime["entities"][CLIMATE]["segment"] == list(engine.segment(CLIMATE).key)  # entered


async def test_an_edited_list_and_a_stopped_engine_unload_their_condition_checkers(hass, hass_storage, freezer):
    Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [program(conditions=[_HOME])], local(26, 9, 0))
    [first] = engine.conditions.lists()
    engine.store.programs[0] = {**engine.store.programs[0], "conditions": [{"condition": "not", "conditions": [_HOME]}]}
    await engine.async_config_changed()
    [second] = engine.conditions.lists()
    assert first.unloaded and not second.unloaded
    await engine.async_stop()
    assert second.unloaded and engine.conditions.lists() == []
