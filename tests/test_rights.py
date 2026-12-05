"""Each user keeps their own Home Assistant rights (owner, 2026-11-21): no list of sensitive domains.

Real users: an administrator, a user with the default policy, a user whose policy denies the
program's device. An action may be stored only if Home Assistant would let that user call it.
"""

from __future__ import annotations

from copy import deepcopy
from functools import partial

import pytest
from homeassistant.auth.const import GROUP_ID_USER
from homeassistant.core import Context, ServiceCall
from homeassistant.exceptions import Unauthorized
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import service as ha_service
from pytest_homeassistant_custom_component.common import CLIENT_ID, MockUser

from custom_components.weekly_planner.const import DOMAIN
from custom_components.weekly_planner.rights import (
    _is_admin_service,
    allowed,
    conditions_changed,
    program_actions,
)

from .helpers import CLIMATE, Recorder, act, label, labels, program, scene, setup, slot

LOCK = "lock.front"
ERROR = "Your Home Assistant rights do not allow this action"


async def _noop(call: ServiceCall) -> None:
    return None


def _register(hass) -> None:
    """A lock service open to every user, an admin service and an admin-only entity service."""
    hass.services.async_register("lock", "unlock", _noop)
    hass.services.async_register("lock", "lock", partial(_noop))  # a partial that is not an admin wrapper
    ha_service.async_register_admin_service(hass, "wp_test", "restart", _noop)
    ha_service.async_register_entity_service(
        hass, "wp_test", "wipe", admin_only=True, entities={}, func="async_wipe", job_type=None,
        schema=cv.make_entity_service_schema({}))
    hass.states.async_set(LOCK, "locked")


async def _token(hass, user) -> str:
    refresh = await hass.auth.async_create_refresh_token(user, CLIENT_ID)
    return hass.auth.async_create_access_token(refresh)


async def _plain_user(hass) -> MockUser:
    return MockUser(name="Plain", groups=[await hass.auth.async_get_group(GROUP_ID_USER)]).add_to_hass(hass)


def _restricted_user(hass) -> MockUser:
    user = MockUser(name="Lock only").add_to_hass(hass)
    user.mock_policy({"entities": {"entity_ids": {LOCK: True}}})  # may not control the climate
    return user


async def _save_label(ws, action: dict, label_id: str | None = None) -> dict:
    body = {"name": "Test", "color": "#112233", "action": action}
    if label_id:
        body["id"] = label_id
    await ws.send_json_auto_id({"type": f"{DOMAIN}/label/save", "label": body})
    return await ws.receive_json()


async def _save_program(ws, prog: dict) -> dict:
    await ws.send_json_auto_id({"type": f"{DOMAIN}/program/save", "program": prog})
    return await ws.receive_json()


def _refused(res: dict) -> bool:
    return not res["success"] and res["error"] == {"code": "unauthorized", "message": ERROR}


async def test_home_assistant_itself_refuses_admin_services_to_a_plain_user(hass):
    """The detection mirrors Home Assistant: the plain user's own call is refused, the admin service is seen."""
    _register(hass)
    user = await _plain_user(hass)
    with pytest.raises(Unauthorized):
        await hass.services.async_call("wp_test", "restart", {}, blocking=True, context=Context(user_id=user.id))
    with pytest.raises(Unauthorized):
        await hass.services.async_call("wp_test", "wipe", {"entity_id": LOCK}, blocking=True,
                                       context=Context(user_id=user.id))
    await hass.services.async_call("lock", "unlock", {"entity_id": LOCK}, blocking=True,
                                   context=Context(user_id=user.id))
    assert _is_admin_service(hass, "wp_test.restart") and _is_admin_service(hass, "wp_test.wipe")
    assert not _is_admin_service(hass, "lock.unlock") and not _is_admin_service(hass, "lock.lock") and not _is_admin_service(hass, "nothing.here")


async def test_admin_may_save_anything(hass, hass_storage, freezer, hass_ws_client):
    Recorder(hass)
    _register(hass)
    await setup(hass, hass_storage, freezer, [program()], None)
    ws = await hass_ws_client(hass)  # the default token belongs to an administrator
    assert (await _save_label(ws, act("lock.unlock")))["success"]
    assert (await _save_label(ws, act("wp_test.restart")))["success"]


async def test_plain_user_keeps_the_rights_of_plain_home_assistant(hass, hass_storage, freezer, hass_ws_client):
    """Default policy: may control every entity (a lock too), may not call an admin service."""
    Recorder(hass)
    _register(hass)
    await setup(hass, hass_storage, freezer, [program()], None)
    ws = await hass_ws_client(hass, await _token(hass, await _plain_user(hass)))
    assert (await _save_label(ws, act("lock.unlock")))["success"]
    assert _refused(await _save_label(ws, act("wp_test.restart")))
    assert _refused(await _save_label(ws, act("wp_test.wipe")))
    await ws.send_json_auto_id({"type": f"{DOMAIN}/get"})
    prog = (await ws.receive_json())["result"]["programs"][0]
    prog["name"] = "Bureau"
    assert (await _save_program(ws, prog))["success"]


async def test_restricted_user_is_refused_a_device_they_may_not_control(hass, hass_storage, freezer, hass_ws_client):
    Recorder(hass)
    _register(hass)
    engine = await setup(hass, hass_storage, freezer, [program()], None)
    ws = await hass_ws_client(hass, await _token(hass, _restricted_user(hass)))
    await ws.send_json_auto_id({"type": f"{DOMAIN}/get"})
    prog = (await ws.receive_json())["result"]["programs"][0]
    prog["name"] = "Bureau"
    assert _refused(await _save_program(ws, prog))  # the program drives the climate
    assert _refused(await _save_label(ws, act("climate.set_temperature", temperature=30), "t21"))  # used on it
    assert (await _save_label(ws, act("lock.unlock")))["success"]  # used nowhere, open service
    assert _refused(await _save_label(ws, {**act("lock.unlock"), "target_entity_id": "lock.garage"}))
    assert engine.store.program("office")["name"] == "office"


def test_program_actions_follow_the_labels_really_applied():
    labs = {x["id"]: x for x in labels()}
    other = "climate.bedroom"
    entities = [{"entity_id": CLIMATE, "default_label": "t15", "label_overrides": {"t21": scene("scene.x")}},
                {"entity_id": other, "default_label": None, "label_overrides": {}}]
    prog = program(slots=[{**slot("s1", "08:00", "12:00", "t21"), "entities": [CLIMATE]},
                          slot("s2", "13:00", "14:00", "t19")], entities=entities)
    pairs = sorted((e, a.get("service", a.get("scene"))) for e, a in program_actions(prog, labs))
    assert pairs == [(other, "climate.set_temperature"), (CLIMATE, "climate.set_temperature"),
                     (CLIMATE, "climate.set_temperature"), (CLIMATE, "scene.x")]
    assert [e for e, _ in program_actions(prog, labs, only_label="t21")] == [CLIMATE]


async def test_sources_need_read_rights_and_scenes_control_rights(hass):
    user = MockUser(name="Lock only").add_to_hass(hass)
    user.mock_policy({"entities": {"entity_ids": {LOCK: True, "scene.ok": True}}})
    source = {"temperature": {"entity_id": "sensor.hidden", "type": "number"}}
    assert not allowed(hass, user, [(LOCK, {**act("lock.unlock"), "data_sources": source})])
    assert allowed(hass, user, [(LOCK, act("lock.unlock")), (None, scene("scene.ok")), (None, None)])
    assert not allowed(hass, user, [(LOCK, scene("scene.other"))])


async def test_admin_only_option_still_reserves_editing(hass, hass_storage, freezer, hass_ws_client):
    Recorder(hass)
    await setup(hass, hass_storage, freezer, [program()], None, admin_only=True)
    ws = await hass_ws_client(hass, await _token(hass, await _plain_user(hass)))
    res = await _save_label(ws, act("climate.set_temperature", temperature=20))
    assert res["error"] == {"code": "unauthorized", "message": "Editing is reserved to administrators"}
    admin = await hass_ws_client(hass)
    assert (await _save_label(admin, act("climate.set_temperature", temperature=20)))["success"]


async def test_program_with_a_label_only_an_admin_could_call(hass, hass_storage, freezer, hass_ws_client):
    """A plain user may not reuse, in a program, a label an administrator made with an admin service."""
    Recorder(hass)
    _register(hass)
    await setup(hass, hass_storage, freezer, [], None, extra_labels=[*labels(), label("rs", act("wp_test.restart"))])
    ws = await hass_ws_client(hass, await _token(hass, await _plain_user(hass)))
    prog = program(slots=[slot("s1", "08:00", "12:00", "rs")])
    prog.pop("id")
    assert _refused(await _save_program(ws, prog))


@pytest.mark.parametrize(("policy", "admin_only", "settings", "allowed_save", "orphan"), [
    ("plain", False, {}, True, False),
    ("plain", False, None, True, False),
    ("plain", False, None, True, True),
    ("restricted", False, {}, False, False),
    ("restricted", False, None, False, False),
    ("restricted", False, None, False, True),
    ("plain", True, {}, False, False),
    ("read_only", False, {}, False, False),
])
async def test_publication_changes_require_device_control_and_edit_permission(
    hass, hass_storage, freezer, hass_ws_client, hass_read_only_access_token,
    policy, admin_only, settings, allowed_save, orphan,
):
    Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [] if orphan else [program()], None, admin_only=admin_only)
    original = {CLIMATE: {"include_rest": True}, LOCK: {"include_rest": False}}
    engine.store.config["published_schedules"] = original.copy()
    if policy == "read_only":
        token = hass_read_only_access_token
    else:
        user = await _plain_user(hass) if policy == "plain" else _restricted_user(hass)
        token = await _token(hass, user)
    ws = await hass_ws_client(hass, token)
    await ws.send_json_auto_id({"type": f"{DOMAIN}/published_schedules/save", "entity_id": CLIMATE, "settings": settings})
    response = await ws.receive_json()
    assert response["success"] is allowed_save
    if allowed_save:
        expected = {LOCK: {"include_rest": False}}
        if settings is not None:
            expected[CLIMATE] = {"include_rest": False}
        assert engine.store.config["published_schedules"] == expected
    else:
        assert response["error"]["code"] == "unauthorized"
        assert engine.store.config["published_schedules"] == original


# Conditions are administrator-only (issue #62, Q8): a non-administrator saves only lists already stored.

COND = [{"condition": "state", "entity_id": "input_boolean.guest", "state": "on"}]
OTHER = [{"condition": "state", "entity_id": "input_boolean.guest", "state": "off"}]
CONDITION_ERROR = "Only an administrator can add or change conditions"


def _conditional(conditions: list | None = None):
    return program(slots=[slot("s1", "08:00", "12:00", "t21", conditions=conditions or []),
                          slot("s2", "13:00", "14:00", "t19")], conditions=conditions or [])


async def _stored(ws) -> dict:
    await ws.send_json_auto_id({"type": f"{DOMAIN}/get"})
    return (await ws.receive_json())["result"]


def test_conditions_changed_compares_the_lists_with_the_stored_program():
    stored = _conditional(COND)
    assert not conditions_changed(stored, deepcopy(stored))
    assert not conditions_changed(None, program())  # nothing to carry
    assert conditions_changed(None, _conditional(COND))
    assert conditions_changed(stored, _conditional(OTHER))
    moved = program(slots=[slot("s9", "20:00", "21:00", "t21", conditions=COND)])  # same list, another slot
    assert not conditions_changed(stored, moved)
    assert not conditions_changed(stored, program())  # deleting is allowed


async def test_non_admin_cannot_add_or_change_a_condition(hass, hass_storage, freezer, hass_ws_client):
    Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [program(), _conditional(COND)], None)
    ws = await hass_ws_client(hass, await _token(hass, await _plain_user(hass)))
    added = (await _stored(ws))["programs"][0]
    added["conditions"] = COND
    res = await _save_program(ws, added)
    assert not res["success"] and res["error"] == {"code": "unauthorized", "message": CONDITION_ERROR}
    changed = deepcopy((await _stored(ws))["programs"][1])
    changed["profiles"][0]["days"][0][0]["conditions"] = OTHER
    assert not (await _save_program(ws, changed))["success"]
    assert engine.store.program("office")["conditions"] == []


async def test_non_admin_can_still_cut_move_and_delete_a_slot_with_conditions(
        hass, hass_storage, freezer, hass_ws_client):
    Recorder(hass)
    await setup(hass, hass_storage, freezer, [_conditional(COND)], None)
    ws = await hass_ws_client(hass, await _token(hass, await _plain_user(hass)))
    prog = (await _stored(ws))["programs"][0]
    day = prog["profiles"][0]["days"][0]
    day[0]["start"], day[0]["end"] = {"time": "09:00"}, {"time": "10:00"}  # moved
    day.append({**deepcopy(day[0]), "id": "s3", "start": {"time": "15:00"}, "end": {"time": "16:00"}})  # copied
    assert (await _save_program(ws, prog))["success"]
    prog = (await _stored(ws))["programs"][0]
    prog["profiles"][0]["days"][0] = []  # deleted
    prog["conditions"] = []
    assert (await _save_program(ws, prog))["success"]


async def test_admin_saves_any_condition(hass, hass_storage, freezer, hass_ws_client):
    Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [program()], None)
    ws = await hass_ws_client(hass)
    prog = (await _stored(ws))["programs"][0]
    prog["conditions"] = OTHER
    assert (await _save_program(ws, prog))["success"]
    assert engine.store.program("office")["conditions"] == OTHER


async def test_the_snapshot_tells_each_user_whether_they_edit_conditions(hass, hass_storage, freezer, hass_ws_client):
    Recorder(hass)
    await setup(hass, hass_storage, freezer, [program()], None)
    admin = await hass_ws_client(hass)
    plain = await hass_ws_client(hass, await _token(hass, await _plain_user(hass)))
    assert (await _stored(admin))["can_edit_conditions"] is True
    assert (await _stored(plain))["can_edit_conditions"] is False


async def _set_day_off(ws, conditions: list) -> dict:
    await ws.send_json_auto_id({"type": f"{DOMAIN}/program/holiday", "program_id": "office", "profile_id": "base",
                                "holiday": {"day": [slot("h", "08:00", "10:00", "t21", conditions=conditions)]}})
    return await ws.receive_json()


async def test_non_admin_cannot_write_a_condition_through_the_day_off(hass, hass_storage, freezer, hass_ws_client):
    """Same rule as program/save (Q8): ``program/holiday`` is no back door for a template."""
    Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [program()], None)
    ws = await hass_ws_client(hass, await _token(hass, await _plain_user(hass)))
    template = [{"condition": "template", "value_template": "{{ states('sensor.secret') == 'x' }}"}]
    res = await _set_day_off(ws, template)
    assert not res["success"] and res["error"] == {"code": "unauthorized", "message": CONDITION_ERROR}
    assert "holiday" not in engine.store.program("office")["profiles"][0]
    assert (await _set_day_off(ws, []))["success"]  # a day off without conditions stays open to them


async def test_a_day_off_condition_passes_home_assistant_validation(hass, hass_storage, freezer, hass_ws_client):
    Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [program()], None)
    ws = await hass_ws_client(hass)
    res = await _set_day_off(ws, [{"condition": "template", "value_template": "{{ states('sensor.t' }}"}])
    assert res["error"]["code"] == "invalid" and "Home Assistant" in res["error"]["message"]
    assert "holiday" not in engine.store.program("office")["profiles"][0]
    assert (await _set_day_off(ws, COND))["success"]


async def test_non_admin_cannot_write_a_condition_in_the_day_off_through_program_save(
        hass, hass_storage, freezer, hass_ws_client):
    """The mode and program levels of "Edit in YAML" save the day off with the whole program: same rule (Q8)."""
    Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [_conditional(COND)], None)
    ws = await hass_ws_client(hass, await _token(hass, await _plain_user(hass)))
    prog = (await _stored(ws))["programs"][0]
    prog["profiles"][0]["holiday"] = {"day": [slot("h", "08:00", "10:00", "t21", conditions=OTHER)]}
    res = await _save_program(ws, prog)
    assert not res["success"] and res["error"] == {"code": "unauthorized", "message": CONDITION_ERROR}
    assert not engine.store.program("office")["profiles"][0].get("holiday")
    prog["profiles"][0]["holiday"] = {"day": [slot("h", "08:00", "10:00", "t21", conditions=COND)]}  # a stored list
    assert (await _save_program(ws, prog))["success"]


async def test_a_reserved_editor_can_read_but_not_save_a_program(hass, hass_storage, freezer, hass_ws_client):
    Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [program()], None, admin_only=True)
    ws = await hass_ws_client(hass, await _token(hass, await _plain_user(hass)))
    prog = (await _stored(ws))["programs"][0]
    prog["name"] = "Changed"
    res = await _save_program(ws, prog)
    assert res["error"] == {"code": "unauthorized", "message": "Editing is reserved to administrators"}
    assert engine.store.program("office")["name"] != "Changed"
