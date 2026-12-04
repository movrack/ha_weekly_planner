"""A program edit keeps or inherits the decision of the day of its slots (spec § 5.6, #62 T8)."""

from __future__ import annotations

from copy import deepcopy
from datetime import date

import pytest

from custom_components.weekly_planner.const import DOMAIN

from .helpers import Recorder, go_to, local, setup, slot
from .test_engine_decisions import AT_HOME, AWAY, HOME, conditional, home, outcome, temps


async def save(hass, ws, engine, edit) -> None:
    """Save the stored program after ``edit`` changed a copy of it (as the card does)."""
    draft = deepcopy(engine.store.programs[0])
    edit(draft["profiles"][0]["days"][0])
    await ws.send_json_auto_id({"type": f"{DOMAIN}/program/save", "program": draft})
    assert (await ws.receive_json())["success"]
    await hass.async_block_till_done()


def cut(day: list) -> None:
    """08:00-12:00 becomes 08:00-10:00 and a new slot 10:00-12:00."""
    day[0]["end"] = {"time": "10:00"}
    day.append(slot("s2", "10:00", "12:00", "t21", day[0]["conditions"]))


async def decided(hass, hass_storage, freezer, hass_ws_client, home_state: str):
    """The engine and a client (opened before the clock moves, or its token expires) once 08:00 is decided."""
    hass.states.async_set(HOME, home_state)
    engine = await setup(hass, hass_storage, freezer, [conditional("slot")], None)
    ws = await hass_ws_client(hass)
    freezer.move_to(local(26, 9, 0))
    engine._started_at = local(26, 7, 0)  # the engine started before 08:00: no startup wait (§ 5.6)
    await engine.async_recompute("startup")
    await hass.async_block_till_done()
    return engine, ws


@pytest.mark.parametrize(("home_state", "expected"), [("on", "started"), ("off", "skipped")])
async def test_a_piece_cut_from_a_decided_slot_takes_its_decision(
        hass, hass_storage, freezer, hass_ws_client, home_state, expected):
    engine, ws = await decided(hass, hass_storage, freezer, hass_ws_client, home_state)
    assert outcome(engine) == expected and outcome(engine, "s2") is None
    await save(hass, ws, engine, cut)
    assert (outcome(engine), outcome(engine, "s2")) == (expected, expected)


async def test_a_piece_starting_outside_a_decided_slot_takes_nothing(hass, hass_storage, freezer, hass_ws_client):
    engine, ws = await decided(hass, hass_storage, freezer, hass_ws_client, "on")

    def add(day: list) -> None:
        day.append(slot("s2", "13:00", "14:00", "t21", [AT_HOME]))

    await save(hass, ws, engine, add)
    assert outcome(engine, "s2") is None


async def test_a_moved_slot_keeps_its_id_and_its_decision(hass, hass_storage, freezer, hass_ws_client):
    rec = Recorder(hass)
    engine, ws = await decided(hass, hass_storage, freezer, hass_ws_client, "off")

    def move(day: list) -> None:
        day[0]["start"], day[0]["end"] = {"time": "09:00"}, {"time": "13:00"}

    await save(hass, ws, engine, move)
    assert outcome(engine) == "skipped" and 21 not in temps(rec)


async def test_fixing_a_condition_does_not_restart_a_skipped_slot_today(
        hass, hass_storage, freezer, hass_ws_client):
    rec = Recorder(hass)
    engine, ws = await decided(hass, hass_storage, freezer, hass_ws_client, "off")

    def fix(day: list) -> None:
        day[0]["conditions"] = [AWAY]  # now true

    await save(hass, ws, engine, fix)
    await home(hass, "off")
    assert outcome(engine) == "skipped" and 21 not in temps(rec)
    await go_to(hass, freezer, local(27, 8, 0))  # the next day reads the fixed condition
    assert 21 in temps(rec) and outcome(engine, day=date(2026, 10, 27)) == "started"
