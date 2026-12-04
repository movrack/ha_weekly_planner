"""Websocket API: save, revision conflicts, rights, deletion (S18, S19, S34)."""

from __future__ import annotations

import pytest

from custom_components.weekly_planner.const import DOMAIN

from .helpers import CLIMATE, Recorder, program, setup, slot


async def _client(hass, hass_ws_client):
    return await hass_ws_client(hass)


async def test_save_and_conflict(hass, hass_storage, freezer, hass_ws_client):  # S34
    Recorder(hass)
    await setup(hass, hass_storage, freezer, [program()], None)
    ws = await _client(hass, hass_ws_client)
    await ws.send_json_auto_id({"type": f"{DOMAIN}/get"})
    data = (await ws.receive_json())["result"]
    prog = data["programs"][0]
    prog["name"] = "Bureau"
    await ws.send_json_auto_id({"type": f"{DOMAIN}/program/save", "program": prog})
    res = await ws.receive_json()
    assert res["success"] and res["result"]["program"]["revision"] == 2
    # a second editor still holding revision 1 is refused
    await ws.send_json_auto_id({"type": f"{DOMAIN}/program/save", "program": prog})
    res = await ws.receive_json()
    assert not res["success"] and res["error"]["code"] == "conflict"


async def test_overlap_refused(hass, hass_storage, freezer, hass_ws_client):
    Recorder(hass)
    await setup(hass, hass_storage, freezer, [], None)
    ws = await _client(hass, hass_ws_client)
    bad = program(slots=[slot("a", "08:00", "12:00", "t21"), slot("b", "11:00", "13:00", "t15")])
    bad.pop("id")
    await ws.send_json_auto_id({"type": f"{DOMAIN}/program/save", "program": bad})
    res = await ws.receive_json()
    assert not res["success"] and res["error"]["code"] == "invalid"


_REFUSED = [{"condition": "numeric_state", "entity_id": "sensor.t"}]  # neither above nor below: HA refuses it


@pytest.mark.parametrize(("where", "language", "text"), [
    ("program", "en", "Home Assistant refuses a rule of this program. Check condition 1 of the program: "),
    ("slot", "en", "Home Assistant refuses a rule of a schedule. Check condition 1 of this schedule: "),
    ("program", "fr", "Home Assistant refuse une condition de ce programme. Vérifiez la condition 1 du programme : "),
    ("slot", "fr", "Home Assistant refuse une condition d'un horaire. Vérifiez la condition 1 de cet horaire : "),
])
async def test_a_program_with_a_condition_refused_by_home_assistant_is_not_saved(
        hass, hass_storage, freezer, hass_ws_client, where, language, text):
    Recorder(hass)
    await hass.config.async_update(language=language)
    engine = await setup(hass, hass_storage, freezer, [program()], None)
    ws = await _client(hass, hass_ws_client)
    prog = program(slots=[slot("s1", "08:00", "12:00", conditions=_REFUSED if where == "slot" else None)],
                   conditions=_REFUSED if where == "program" else None)
    before = [dict(p) for p in engine.store.programs]
    await ws.send_json_auto_id({"type": f"{DOMAIN}/program/save", "program": prog})
    res = await ws.receive_json()
    assert not res["success"] and res["error"]["code"] == "invalid"
    assert res["error"]["message"].startswith(text)
    assert engine.store.programs == before


@pytest.mark.parametrize(("conditions", "text"), [
    ([{"condition": "state", "entity_id": "sensor.t", "state": "1"}] * 11, "A list holds at most 10 conditions"),
    ([{"condition": "trigger", "id": "x"}], "The trigger condition cannot be used here"),
    (["sensor.t"], "A condition is not written correctly"),
])
async def test_a_program_with_conditions_of_a_wrong_shape_is_not_saved(hass, hass_storage, freezer, hass_ws_client,
                                                                       conditions, text):
    Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [program()], None)
    ws = await _client(hass, hass_ws_client)
    await ws.send_json_auto_id({"type": f"{DOMAIN}/program/save", "program": program(conditions=conditions)})
    res = await ws.receive_json()
    assert not res["success"] and res["error"]["code"] == "invalid"
    assert res["error"]["message"] == text
    assert engine.store.programs[0]["conditions"] == []


async def test_a_program_with_valid_ha_conditions_is_saved_raw(hass, hass_storage, freezer, hass_ws_client):
    Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [program()], None)
    ws = await _client(hass, hass_ws_client)
    conditions = [{"or": [{"condition": "state", "entity_id": "binary_sensor.door", "state": "on", "for": "00:02:00"},
                          {"condition": "time", "after": "08:00"}]}]
    await ws.send_json_auto_id({"type": f"{DOMAIN}/program/save", "program": program(conditions=conditions)})
    res = await ws.receive_json()
    assert res["success"]
    assert engine.store.programs[0]["conditions"] == conditions


async def test_admin_only_and_sensitive(hass, hass_storage, freezer, hass_ws_client, hass_read_only_access_token):  # S19
    Recorder(hass)
    await setup(hass, hass_storage, freezer, [program()], None, admin_only=True)
    ws = await hass_ws_client(hass, hass_read_only_access_token)
    await ws.send_json_auto_id({"type": f"{DOMAIN}/get"})
    data = (await ws.receive_json())["result"]
    assert data["can_edit"] is False
    await ws.send_json_auto_id({"type": f"{DOMAIN}/program/save", "program": data["programs"][0]})
    assert (await ws.receive_json())["error"]["code"] == "unauthorized"


async def test_delete_applies_default(hass, hass_storage, freezer, hass_ws_client):  # S18
    climate = Recorder(hass)
    allday = program(slots=[slot("d", "00:00", "24:00", "t21")])
    engine = await setup(hass, hass_storage, freezer, [allday], None)
    assert climate.calls[-1][1] == {"temperature": 21}
    ws = await _client(hass, hass_ws_client)
    await ws.send_json_auto_id({"type": f"{DOMAIN}/program/delete", "program_id": "office"})
    assert (await ws.receive_json())["success"]
    await hass.async_block_till_done()
    assert climate.calls[-1][1] == {"temperature": 15} and not engine.store.programs


async def test_warnings(hass, hass_storage, freezer, hass_ws_client):
    Recorder(hass)
    hass.states.async_set("switch.schedule_abc", "on", {"entities": [CLIMATE]})
    await setup(hass, hass_storage, freezer, [program()], None)
    ws = await _client(hass, hass_ws_client)
    await ws.send_json_auto_id({"type": f"{DOMAIN}/get"})
    codes = {w["code"] for w in (await ws.receive_json())["result"]["warnings"]["office"]}
    assert "scheduler" in codes


async def test_card_version_in_get_and_subscribe(hass, hass_storage, freezer, hass_ws_client):
    """The data carries the version of the card the integration serves (hash of the bundle)."""
    from hashlib import sha256

    from custom_components.weekly_planner.frontend import CARD_FILE

    Recorder(hass)
    await setup(hass, hass_storage, freezer, [program()], None)
    expected = sha256(CARD_FILE.read_bytes()).hexdigest()[:12]
    ws = await _client(hass, hass_ws_client)
    await ws.send_json_auto_id({"type": f"{DOMAIN}/get"})
    assert (await ws.receive_json())["result"]["card_version"] == expected
    await ws.send_json_auto_id({"type": f"{DOMAIN}/subscribe"})
    assert (await ws.receive_json())["success"]
    assert (await ws.receive_json())["event"]["card_version"] == expected


async def test_allowed_services_saved_and_warned(hass, hass_storage, freezer, hass_ws_client):
    Recorder(hass)
    entities = [{"entity_id": CLIMATE, "default_label": "t15", "label_overrides": {},
                 "allowed_services": ["climate.set_temperature"]}]
    prog = program(slots=[slot("s1", "08:00", "12:00", "boost")], entities=entities)
    await setup(hass, hass_storage, freezer, [prog], None)
    ws = await _client(hass, hass_ws_client)
    await ws.send_json_auto_id({"type": f"{DOMAIN}/get"})
    data = (await ws.receive_json())["result"]
    assert data["programs"][0]["entities"][0]["allowed_services"] == ["climate.set_temperature"]
    # the preset label is not among the allowed services: skipped with a warning
    warnings = data["warnings"]["office"]
    assert any(w["code"] == "incompatible_label" and "boost" in w["detail"] for w in warnings)
    # the list must be a list of service ids
    bad = data["programs"][0]
    bad["entities"][0]["allowed_services"] = "climate.set_temperature"
    await ws.send_json_auto_id({"type": f"{DOMAIN}/program/save", "program": bad})
    assert not (await ws.receive_json())["success"]


async def test_explicit_empty_services_persist_and_never_call_devices(hass, hass_storage, freezer, hass_ws_client):
    from datetime import timedelta

    from homeassistant.util import dt as dt_util

    from .helpers import go_to

    recorder = Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [], None)
    ws = await _client(hass, hass_ws_client)
    prog = program(entities=[{"entity_id": CLIMATE, "default_label": "t15",
                              "allowed_services": [], "restrict_services": True}])
    prog.pop("id")
    await ws.send_json_auto_id({"type": f"{DOMAIN}/program/save", "program": prog})
    result = await ws.receive_json()
    assert result["success"]
    saved = result["result"]["program"]
    assert saved["entities"][0]["restrict_services"] is True
    assert saved["entities"][0]["allowed_services"] == []
    await hass.async_block_till_done()
    await ws.close()
    tomorrow = dt_util.now() + timedelta(days=1)
    await go_to(hass, freezer, tomorrow.replace(hour=9, minute=0, second=0, microsecond=0))
    await go_to(hass, freezer, tomorrow.replace(hour=13, minute=0, second=0, microsecond=0))
    assert recorder.calls == []  # neither the slot nor the default sends an action
    await engine.store.async_flush_config()
    stored = hass_storage[DOMAIN]["data"]["programs"][0]["entities"][0]
    assert stored["restrict_services"] is True and stored["allowed_services"] == []


async def test_toggle_during_startup_updates_all_views_without_device_actions(
    hass, hass_storage, freezer, hass_ws_client,
):
    """Configuration stays live while startup stabilization defers physical actions."""
    from homeassistant.helpers import entity_registry as er

    recorder = Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [program()], None)
    registry = er.async_get(hass)
    entity_id = registry.async_get_entity_id("switch", DOMAIN, f"{engine.entry_id}_program_office")
    assert entity_id is not None
    assert hass.states.get(entity_id).state == "on"
    subscribers = [await hass_ws_client(hass), await hass_ws_client(hass)]
    for client in subscribers:
        await client.send_json_auto_id({"type": f"{DOMAIN}/subscribe"})
        assert (await client.receive_json())["success"]
        assert (await client.receive_json())["event"]["programs"][0]["enabled"] is True
    writer = await hass_ws_client(hass)
    # Exercise the same pre-ready branch as the 30-second startup stabilization.
    engine._ready = False
    recorder.calls.clear()
    await writer.send_json_auto_id({
        "type": f"{DOMAIN}/program/set_enabled", "program_id": "office", "enabled": False,
    })
    assert (await writer.receive_json())["success"]
    await hass.async_block_till_done()
    assert engine.store.program("office")["enabled"] is False
    assert hass.states.get(entity_id).state == "off"
    for client in subscribers:
        assert (await client.receive_json())["event"]["programs"][0]["enabled"] is False
    assert recorder.calls == []  # disabling must not send the default before startup is ready

    # A change through Home Assistant's switch must reach those same subscribed cards.
    await hass.services.async_call("switch", "turn_on", {"entity_id": entity_id}, blocking=True)
    await hass.async_block_till_done()
    assert engine.store.program("office")["enabled"] is True
    assert hass.states.get(entity_id).state == "on"
    for client in subscribers:
        assert (await client.receive_json())["event"]["programs"][0]["enabled"] is True
    assert recorder.calls == []


async def test_publication_settings_merge_persist_and_notify_without_device_actions(
    hass, hass_storage, freezer, hass_ws_client,
):
    recorder = Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [program()], None)
    other = "climate.bedroom"
    engine.store.config["published_schedules"] = {other: {"include_rest": True}}
    subscriber = await hass_ws_client(hass)
    await subscriber.send_json_auto_id({"type": f"{DOMAIN}/subscribe"})
    assert (await subscriber.receive_json())["success"]
    assert (await subscriber.receive_json())["event"]["published_schedules"] == {other: {"include_rest": True}}
    ws = await hass_ws_client(hass)
    recorder.calls.clear()
    for settings, expected in [({}, {other: {"include_rest": True}, CLIMATE: {"include_rest": False}}),
                               ({"include_rest": True}, {other: {"include_rest": True}, CLIMATE: {"include_rest": True}}),
                               (None, {other: {"include_rest": True}})]:
        await ws.send_json_auto_id({"type": f"{DOMAIN}/published_schedules/save", "entity_id": CLIMATE,
                                    "settings": settings})
        response = await ws.receive_json()
        assert response["success"] and response["result"]["published_schedules"] == expected
        assert (await subscriber.receive_json())["event"]["published_schedules"] == expected
        await engine.store.async_flush_config()
        assert hass_storage[DOMAIN]["data"]["published_schedules"] == expected
        await ws.send_json_auto_id({"type": f"{DOMAIN}/get"})
        assert (await ws.receive_json())["result"]["published_schedules"] == expected
    # Orphaned settings can be removed without requiring the device in a program.
    await ws.send_json_auto_id({"type": f"{DOMAIN}/published_schedules/save", "entity_id": other, "settings": None})
    assert (await ws.receive_json())["result"]["published_schedules"] == {}
    await engine.store.async_flush_config()
    assert hass_storage[DOMAIN]["data"]["published_schedules"] == {}
    assert recorder.calls == []


async def test_publication_updates_from_two_editors_preserve_each_other(
    hass, hass_storage, freezer, hass_ws_client,
):
    Recorder(hass)
    other = "climate.bedroom"
    engine = await setup(hass, hass_storage, freezer, [program(entities=[{"entity_id": CLIMATE}, {"entity_id": other}])], None)
    clients = [await hass_ws_client(hass), await hass_ws_client(hass)]
    for client, entity_id in zip(clients, [CLIMATE, other], strict=True):
        await client.send_json_auto_id({"type": f"{DOMAIN}/published_schedules/save", "entity_id": entity_id, "settings": {}})
    for client in clients:
        assert (await client.receive_json())["success"]
    assert engine.store.config["published_schedules"] == {CLIMATE: {"include_rest": False}, other: {"include_rest": False}}


@pytest.mark.parametrize(("entity_id", "settings", "read_only", "full", "code"), [
    ("bad", None, False, False, "invalid"),
    (CLIMATE, {"include_rest": "yes"}, False, False, "invalid"),
    (CLIMATE, {"arbitrary": True}, False, False, "invalid"),
    ("climate.unknown", {}, False, False, "not_found"),
    (CLIMATE, {}, True, False, "read_only"),
    (CLIMATE, {}, False, True, "invalid"),
])
async def test_invalid_publication_save_preserves_config(
    hass, hass_storage, freezer, hass_ws_client, entity_id, settings, read_only, full, code,
):
    Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [program()], None)
    original = {f"climate.device_{i}": {"include_rest": False} for i in range(200)} if full else {}
    engine.store.config["published_schedules"] = original.copy()
    engine.store.read_only = read_only
    ws = await hass_ws_client(hass)
    await ws.send_json_auto_id({"type": f"{DOMAIN}/published_schedules/save", "entity_id": entity_id, "settings": settings})
    assert (await ws.receive_json())["error"]["code"] == code
    assert engine.store.config["published_schedules"] == original
    engine.store.read_only = False


async def test_anticipation_options_are_saved_and_unknown_ihp_devices_refused(hass, hass_storage, freezer, hass_ws_client):
    recorder = Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [program()], None)
    recorder.calls.clear()
    ws = await hass_ws_client(hass)
    await ws.send_json_auto_id({"type": f"{DOMAIN}/anticipation",
                                "config": {"enabled": True, "max_lead_minutes": 90, "ihp_devices": {CLIMATE: None}}})
    response = await ws.receive_json()
    assert response["success"]
    assert response["result"]["config"] == {"enabled": True, "max_lead_minutes": 90, "ihp_devices": {CLIMATE: None}}
    assert engine.store.config["anticipation"]["max_lead_minutes"] == 90
    await ws.send_json_auto_id({"type": f"{DOMAIN}/anticipation",
                                "config": {"ihp_devices": {CLIMATE: "sensor.unknown_ihp"}}})
    assert (await ws.receive_json())["error"]["code"] == "invalid"
    assert engine.store.config["anticipation"]["max_lead_minutes"] == 90
    assert recorder.calls == []


async def test_anticipation_options_are_refused_in_read_only_mode(hass, hass_storage, freezer, hass_ws_client):
    engine = await setup(hass, hass_storage, freezer, [program()], None)
    engine.store.read_only = True
    ws = await hass_ws_client(hass)
    await ws.send_json_auto_id({"type": f"{DOMAIN}/anticipation",
                                "config": {"enabled": True, "max_lead_minutes": 90, "ihp_devices": {}}})
    assert (await ws.receive_json())["error"]["code"] == "read_only"
    assert engine.store.config.get("anticipation", {}).get("max_lead_minutes") != 90
