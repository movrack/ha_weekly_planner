"""Condition lights: the ✓/✗ state of conditional slots pushed to the card (spec § 5.6, #62 T14)."""

from __future__ import annotations

from datetime import timedelta

import pytest

from custom_components.weekly_planner import condition_lights
from custom_components.weekly_planner.const import DOMAIN

from .helpers import Recorder, go_to, local, program, setup, slot, tick

HOME = "input_boolean.home"
AT_HOME = {"condition": "state", "entity_id": HOME, "state": "on"}
TEMPLATE = {"condition": "template", "value_template": "{{ is_state('input_boolean.home', 'on') }}"}
MONDAY = "2026-10-26"


def conditional(conditions: list | None = None) -> dict:
    return program(slots=[slot("s1", "08:00", "12:00", "t21", conditions or [AT_HOME])])


class Pushes(list):
    """What a subscription sent, and the subscriptions to close at the end of the test."""

    def __init__(self) -> None:
        super().__init__()
        self.subs: list[condition_lights.LightSubscription] = []

    async def subscribe(self, hass, engine) -> dict:
        sub = condition_lights.LightSubscription(hass, engine, self.append)
        self.subs.append(sub)
        await sub.async_start()
        return self[-1]


@pytest.fixture
async def pushes():
    pushes = Pushes()
    yield pushes
    for sub in pushes.subs:
        sub.close()


def light(payload: dict, slot_id: str = "s1") -> dict:
    return payload["programs"]["office"]["slots"][slot_id]


@pytest.mark.parametrize(("home", "state", "reason_kind"), [
    ("on", "will_start", None),
    ("off", "false_now", "false"),
])
async def test_a_slot_not_decided_yet_shows_what_its_conditions_say_now(
        hass, hass_storage, freezer, pushes, home, state, reason_kind):
    Recorder(hass)
    hass.states.async_set(HOME, home)
    engine = await setup(hass, hass_storage, freezer, [conditional()], local(26, 7, 0))
    payload = await pushes.subscribe(hass, engine)
    assert payload["date"] == MONDAY
    assert light(payload)["state"] == state
    assert light(payload).get("reason", {}).get("kind") == reason_kind
    assert light(payload)["at"]


async def test_the_light_changes_with_the_conditioned_entity(hass, hass_storage, freezer, pushes):
    Recorder(hass)
    hass.states.async_set(HOME, "off")
    engine = await setup(hass, hass_storage, freezer, [conditional()], local(26, 7, 0))
    await pushes.subscribe(hass, engine)
    await tick(hass, freezer, timedelta(seconds=2))
    hass.states.async_set(HOME, "on")
    await hass.async_block_till_done()
    assert [light(p)["state"] for p in pushes] == ["false_now", "will_start"]


async def test_pushes_are_coalesced_to_one_per_second(hass, hass_storage, freezer, pushes):
    Recorder(hass)
    hass.states.async_set(HOME, "off")
    engine = await setup(hass, hass_storage, freezer, [conditional()], local(26, 7, 0))
    await pushes.subscribe(hass, engine)
    for value in ("on", "off", "on", "off", "on"):
        hass.states.async_set(HOME, value)
        await hass.async_block_till_done()
    assert len(pushes) == 1  # the first; the burst waits for the end of the second
    await tick(hass, freezer, timedelta(seconds=1, milliseconds=100))
    assert [light(p)["state"] for p in pushes] == ["false_now", "will_start"]


@pytest.mark.parametrize(("home", "state"), [("on", "started"), ("off", "skipped")])
async def test_the_light_follows_the_decision_of_the_day_whatever_the_entity_does_later(
        hass, hass_storage, freezer, pushes, home, state):
    Recorder(hass)
    hass.states.async_set(HOME, home)
    engine = await setup(hass, hass_storage, freezer, [conditional()], local(26, 7, 0))
    await go_to(hass, freezer, local(26, 8, 0))
    hass.states.async_set(HOME, "off" if home == "on" else "on")
    await hass.async_block_till_done()
    assert light(await pushes.subscribe(hass, engine))["state"] == state


async def test_a_new_decision_is_pushed(hass, hass_storage, freezer, pushes):
    Recorder(hass)
    hass.states.async_set(HOME, "off")
    engine = await setup(hass, hass_storage, freezer, [conditional()], local(26, 7, 0))
    assert light(await pushes.subscribe(hass, engine))["state"] == "false_now"
    await go_to(hass, freezer, local(26, 8, 0))
    await tick(hass, freezer, timedelta(seconds=2))
    assert light(pushes[-1])["state"] == "skipped"


async def test_a_list_home_assistant_refuses_shows_invalid(hass, hass_storage, freezer, pushes):
    Recorder(hass)
    broken = {"condition": "state", "entity_id": HOME, "state": "on", "unknown_key": 1}
    engine = await setup(hass, hass_storage, freezer, [conditional([broken])], local(26, 7, 0))
    payload = await pushes.subscribe(hass, engine)
    assert light(payload)["state"] == "invalid"


async def test_the_minute_refresh_runs_only_while_subscribed(hass, hass_storage, freezer, pushes, monkeypatch):
    Recorder(hass)
    hass.states.async_set(HOME, "on")
    calls = []
    original = condition_lights.compute
    monkeypatch.setattr(condition_lights, "compute", lambda *args: calls.append(1) or original(*args))
    engine = await setup(hass, hass_storage, freezer, [conditional([TEMPLATE])], local(26, 7, 0))
    await tick(hass, freezer, timedelta(minutes=3))
    assert calls == []  # nobody subscribed: nothing computed
    await pushes.subscribe(hass, engine)
    after_subscribe = len(calls)
    await tick(hass, freezer, timedelta(minutes=1, seconds=1))
    assert len(calls) > after_subscribe  # polled
    pushes.subs[0].close()
    after_close = len(calls)
    await tick(hass, freezer, timedelta(minutes=3))
    assert len(calls) == after_close


async def test_a_list_that_needs_no_polling_is_not_polled(hass, hass_storage, freezer, pushes):
    Recorder(hass)
    hass.states.async_set(HOME, "on")
    engine = await setup(hass, hass_storage, freezer, [conditional()], local(26, 7, 0))
    await pushes.subscribe(hass, engine)
    assert pushes.subs[0]._poll is None


async def test_a_condition_change_does_not_publish_nor_recompute(hass, hass_storage, freezer, pushes):
    Recorder(hass)
    hass.states.async_set(HOME, "off")
    engine = await setup(hass, hass_storage, freezer, [conditional()], local(26, 7, 0))
    plan_changes, recomputes = [], []
    engine.on_plan_change = lambda: plan_changes.append(1)
    original = engine.async_recompute

    async def recompute(*args, **kwargs):
        recomputes.append(args)
        return await original(*args, **kwargs)

    engine.async_recompute = recompute
    await pushes.subscribe(hass, engine)
    for value in ("on", "off", "on"):
        hass.states.async_set(HOME, value)
        await hass.async_block_till_done()
        await tick(hass, freezer, timedelta(seconds=2))
    assert len(pushes) > 1  # the lights did follow
    assert plan_changes == [] and recomputes == []


async def test_the_websocket_command_pushes_the_lights_and_stops_on_unsubscribe(
        hass, hass_storage, freezer, hass_ws_client):
    Recorder(hass)
    hass.states.async_set(HOME, "on")
    engine = await setup(hass, hass_storage, freezer, [conditional()], None)  # real clock: the token must be valid
    ws = await hass_ws_client(hass)
    listeners = len(engine._listeners)
    await ws.send_json_auto_id({"type": f"{DOMAIN}/conditions/subscribe"})
    first = await ws.receive_json()
    assert first["success"]
    event = (await ws.receive_json())["event"]
    assert event["date"] and light(event)["state"] in ("will_start", "started", "skipped")
    assert len(engine._listeners) == listeners + 1
    await ws.send_json({"id": first["id"] + 1, "type": "unsubscribe_events", "subscription": first["id"]})
    assert (await ws.receive_json())["success"]
    assert len(engine._listeners) == listeners


async def test_a_reload_of_the_entry_closes_the_subscriptions_of_the_old_engine(hass, hass_storage, freezer, pushes):
    """The old engine is gone: its subscriptions stop following entities and timers (nemesis review of #62)."""
    Recorder(hass)
    hass.states.async_set(HOME, "on")
    engine = await setup(hass, hass_storage, freezer, [conditional([TEMPLATE])], local(26, 7, 0))
    await pushes.subscribe(hass, engine)
    sub = pushes.subs[0]
    assert sub._unsubs and sub._poll is not None
    entry = hass.config_entries.async_entries(DOMAIN)[0]
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert sub._closed and sub._unsubs == [] and sub._poll is None
    assert engine._listeners == []
