"""Engine: decision of the day of conditional slots (spec § 5.6, #62 T6a), in a real Home Assistant test instance."""

from __future__ import annotations

from datetime import date, timedelta

import pytest
from homeassistant.util import dt as dt_util

from custom_components.weekly_planner.const import DOMAIN
from custom_components.weekly_planner.decisions import key
from custom_components.weekly_planner.engine import Gates
from custom_components.weekly_planner.timeline import Occurrence

from .helpers import CLIMATE, Recorder, go_to, local, program, setup, slot, tick

HOME = "input_boolean.home"
AT_HOME = {"condition": "state", "entity_id": HOME, "state": "on"}
AWAY = {"condition": "not", "conditions": [AT_HOME]}
MONDAY = date(2026, 10, 26)  # local(26, …)
SELECTOR = "input_select.house"


def temps(rec: Recorder) -> list:
    return [data["temperature"] for name, data in rec.calls if name == "climate.set_temperature"]


def conditional(level: str, conditions: list | None = None, **kwargs) -> dict:
    """08:00-12:00 21 degrees, 15 degrees the rest of the time; ``conditions`` on the program or on the slot."""
    conditions = conditions or [AT_HOME]
    if level == "program":
        return program(conditions=conditions, **kwargs)
    return program(slots=[slot("s1", "08:00", "12:00", "t21", conditions)], **kwargs)


def outcome(engine, slot_id: str = "s1", day: date = MONDAY, pid: str = "office") -> str | None:
    found = engine.store.runtime.get("condition_decisions", {}).get(day.isoformat(), {}).get(pid, {}).get(slot_id)
    return found["outcome"] if found else None


async def home(hass, state: str) -> None:
    hass.states.async_set(HOME, state)
    await hass.async_block_till_done()


# -- read once at the start ---------------------------------------------------------------------------------------


@pytest.mark.parametrize("level", ["program", "slot"])
async def test_a_slot_whose_conditions_hold_at_its_start_runs_to_its_end_even_if_they_turn_false(
        hass, hass_storage, freezer, level):
    rec = Recorder(hass)
    hass.states.async_set(HOME, "on")
    engine = await setup(hass, hass_storage, freezer, [conditional(level)], local(26, 7, 0))
    await go_to(hass, freezer, local(26, 8, 0))
    await home(hass, "off")
    await go_to(hass, freezer, local(26, 11, 59))
    assert temps(rec) == [15, 21] and outcome(engine) == "started"
    await go_to(hass, freezer, local(26, 12, 0))
    assert temps(rec) == [15, 21, 15]


@pytest.mark.parametrize("level", ["program", "slot"])
async def test_a_slot_whose_conditions_fail_at_its_start_is_skipped_for_the_day_even_if_they_turn_true(
        hass, hass_storage, freezer, level):
    rec = Recorder(hass)
    hass.states.async_set(HOME, "off")
    engine = await setup(hass, hass_storage, freezer, [conditional(level)], local(26, 7, 0))
    await go_to(hass, freezer, local(26, 8, 0))
    await home(hass, "on")
    await go_to(hass, freezer, local(26, 12, 0))
    assert temps(rec) == [15]  # neither its start nor, since the device stays on the rest of the time, any end
    decision = engine.store.runtime["condition_decisions"][MONDAY.isoformat()]["office"]["s1"]
    assert decision["outcome"] == "skipped"
    assert decision["reason"]["kind"] == "false" and decision["reason"]["list"] == level
    assert decision["reason"]["entity_id"] == HOME
    await go_to(hass, freezer, local(27, 8, 0))
    assert temps(rec) == [15, 21]  # the next day reads again


@pytest.mark.parametrize(("since", "expected"), [(3, "started"), (1, "skipped")])
async def test_a_condition_with_for_is_read_with_its_duration_at_the_start(hass, hass_storage, freezer, since, expected):
    """No debounce of our own (#62): HA's ``for:`` gives the duration, read once at the start."""
    Recorder(hass)
    hass.states.async_set(HOME, "off")
    held = [{**AT_HOME, "for": {"minutes": 2}}]
    engine = await setup(hass, hass_storage, freezer, [conditional("slot", held)], local(26, 7, 0))
    await go_to(hass, freezer, local(26, 8, 0) - timedelta(minutes=since))
    await home(hass, "on")
    await go_to(hass, freezer, local(26, 8, 0))
    assert outcome(engine) == expected


async def test_an_invalid_condition_list_skips_the_slot_with_the_reason_invalid(hass, hass_storage, freezer):
    rec = Recorder(hass)
    unknown_type = [{"condition": "no_such_condition", "entity_id": HOME}]  # HA refuses it (a stored list is kept)
    engine = await setup(hass, hass_storage, freezer, [conditional("slot", unknown_type)], local(26, 9, 0))
    assert temps(rec) == [15]
    reason = engine.store.runtime["condition_decisions"][MONDAY.isoformat()]["office"]["s1"]["reason"]
    assert reason["kind"] == "invalid" and reason["list"] == "slot"


# -- events: one-shots and start / stop slots (#93) ----------------------------------------------------------------


CAR_ON = [{"condition": "numeric_state", "entity_id": "sensor.outside", "below": 10}]


@pytest.mark.parametrize("level", ["program", "slot"])
@pytest.mark.parametrize(("outside", "expected"), [("5", [21, 19]), ("15", [])])
async def test_a_skipped_start_stop_slot_sends_neither_its_start_nor_its_end(
        hass, hass_storage, freezer, level, outside, expected):
    """A started one keeps its committed end (#93) even when its condition turns false."""
    rec = Recorder(hass)
    hass.states.async_set("sensor.outside", outside)
    car = slot("car", "10:30", "11:00", "t21", CAR_ON if level == "slot" else None, end_label="t19")
    prog = program(slots=[car], default=None, conditions=CAR_ON if level == "program" else None)
    engine = await setup(hass, hass_storage, freezer, [prog], local(26, 10, 0))
    await go_to(hass, freezer, local(26, 10, 30))
    hass.states.async_set("sensor.outside", "20")
    await hass.async_block_till_done()
    assert bool(engine.committed_ends()) is bool(expected)
    await go_to(hass, freezer, local(26, 11, 0))
    assert temps(rec) == expected


@pytest.mark.parametrize(("state", "expected"), [("on", 1), ("off", 0)])
async def test_a_one_shot_is_sent_only_when_its_conditions_hold_at_its_time(hass, hass_storage, freezer, state, expected):
    rec = Recorder(hass)
    hass.states.async_set(HOME, state)
    prog = program(slots=[slot("boost", "09:00", None, "boost", [AT_HOME])])
    engine = await setup(hass, hass_storage, freezer, [prog], local(26, 8, 0))
    await go_to(hass, freezer, local(26, 9, 0))
    await home(hass, "on")
    await go_to(hass, freezer, local(26, 10, 0))
    assert rec.services.count("climate.set_preset_mode") == expected
    assert outcome(engine, "boost") == ("started" if expected else "skipped")


# -- the decision is kept --------------------------------------------------------------------------------------------


async def restart(hass, freezer, engine):
    await tick(hass, freezer, timedelta(seconds=2))  # the delayed writes reach the storage, as on a shutdown
    entry = hass.config_entries.async_entries(DOMAIN)[0]
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    await tick(hass, freezer, timedelta(seconds=31))
    return hass.config_entries.async_entries(DOMAIN)[0].runtime_data


async def re_enable(hass, freezer, engine):
    await engine.async_set_enabled("office", False)
    await engine.async_set_enabled("office", True)
    return engine


async def edit(hass, freezer, engine):
    """The condition is turned around: a skipped slot does not start again today, a started one does not stop."""
    engine.store.programs[0]["profiles"][0]["days"] = [
        [slot("s1", "08:00", "12:00", "t21", [AWAY if outcome(engine) == "started" else AT_HOME])] for _ in range(7)]
    await engine.async_config_changed()
    return engine


async def vacation_end(hass, freezer, engine):
    await engine.async_set_vacation(True)
    await engine.async_set_vacation(False)
    return engine


async def mode_change(hass, freezer, engine):
    hass.states.async_set(SELECTOR, "Away", {"options": ["Home", "Away"]})
    await hass.async_block_till_done()
    return engine


@pytest.mark.parametrize("action", [restart, re_enable, edit, vacation_end, mode_change])
@pytest.mark.parametrize("at_start", ["on", "off"])
async def test_a_decision_is_kept_and_reapply_never_sends_a_skipped_slot(hass, hass_storage, freezer, action, at_start):
    rec = Recorder(hass)
    hass.states.async_set(HOME, at_start)
    hass.states.async_set(SELECTOR, "Home", {"options": ["Home", "Away"]})
    prog = conditional("slot")
    prog["profiles"][0]["name"] = "Home"  # the same slot in both modes
    prog["profiles"].append({**prog["profiles"][0], "id": "away", "name": "Away"})
    engine = await setup(hass, hass_storage, freezer, [prog], local(26, 7, 0),
                         config={"mode_selector": SELECTOR, "default_mode": "Home"})
    await go_to(hass, freezer, local(26, 9, 0))
    await home(hass, "off" if at_start == "on" else "on")  # the conditions turn around after the start
    rec.calls.clear()
    engine = await action(hass, freezer, engine)
    started = at_start == "on"
    assert outcome(engine) == ("started" if started else "skipped")
    assert engine.segment(CLIMATE).in_slot is started
    assert started or 21 not in temps(rec)


@pytest.mark.parametrize(("state", "expected"), [("on", [21]), ("off", [])])
async def test_a_program_enabled_in_the_middle_of_a_slot_reads_its_conditions_then(
        hass, hass_storage, freezer, state, expected):
    rec = Recorder(hass)
    hass.states.async_set(HOME, "on" if state == "off" else "off")  # the opposite while the program is off
    prog = conditional("slot")
    prog["enabled"] = False
    engine = await setup(hass, hass_storage, freezer, [prog], local(26, 7, 0))
    await go_to(hass, freezer, local(26, 9, 0))
    assert outcome(engine) is None
    await home(hass, state)
    await engine.async_set_enabled("office", True)
    assert [t for t in temps(rec) if t == 21] == expected
    assert outcome(engine) == ("started" if expected else "skipped")


async def pause(engine) -> None:
    await engine.async_pause("office", 1)


async def vacation(engine) -> None:
    await engine.async_set_vacation(True)


async def disable(engine) -> None:
    await engine.async_set_enabled("office", False)


@pytest.mark.parametrize("stop", [pause, vacation, disable])
async def test_no_decision_is_taken_during_a_pause_a_vacation_or_for_a_disabled_program(hass, hass_storage, freezer, stop):
    rec = Recorder(hass)
    hass.states.async_set(HOME, "on")
    one_shot = slot("boost", "10:00", None, "boost", [AT_HOME])
    prog = program(slots=[slot("s1", "08:00", "12:00", "t21", [AT_HOME]), one_shot])
    engine = await setup(hass, hass_storage, freezer, [prog], local(26, 7, 0))
    await stop(engine)
    rec.calls.clear()
    await go_to(hass, freezer, local(26, 11, 0))
    await home(hass, "off")
    assert outcome(engine) is None and outcome(engine, "boost") is None
    assert temps(rec) == [] and "climate.set_preset_mode" not in rec.services


# -- priorities ----------------------------------------------------------------------------------------------------


@pytest.mark.parametrize(("at_start", "at_ten"), [("on", 21), ("off", 15)])
async def test_a_losing_program_decides_at_its_start_and_resumes_with_its_decision(
        hass, hass_storage, freezer, at_start, at_ten):
    rec = Recorder(hass)
    hass.states.async_set(HOME, at_start)
    high = program("high", slots=[slot("h", "07:00", "10:00", "t25")], priority=1)
    low = program("low", slots=[slot("s1", "08:00", "12:00", "t21", [AT_HOME])], priority=10)
    engine = await setup(hass, hass_storage, freezer, [high, low], local(26, 7, 30))
    await go_to(hass, freezer, local(26, 8, 0))
    assert outcome(engine, pid="low") == ("started" if at_start == "on" else "skipped")
    await home(hass, "off" if at_start == "on" else "on")
    await go_to(hass, freezer, local(26, 10, 0))
    assert temps(rec) == [25, at_ten]


async def test_a_program_skipped_by_its_conditions_still_gives_the_rest_of_the_time(hass, hass_storage, freezer):
    rec = Recorder(hass)
    hass.states.async_set(HOME, "off")
    first = conditional("program", priority=1)
    second = program("second", slots=[], priority=10, default="t19")
    engine = await setup(hass, hass_storage, freezer, [first, second], local(26, 7, 0))
    await go_to(hass, freezer, local(26, 9, 0))
    assert engine.segment(CLIMATE).key == ("default", "office")
    assert temps(rec) == [15]


# -- midnight, manual skip, day off --------------------------------------------------------------------------------


async def test_a_skip_by_condition_lasts_to_the_end_of_an_occurrence_that_crosses_midnight(hass, hass_storage, freezer):
    rec = Recorder(hass)
    hass.states.async_set(HOME, "off")
    prog = program(slots=[slot("night", "22:00", "02:00", "t21", [AT_HOME])])
    engine = await setup(hass, hass_storage, freezer, [prog], local(26, 21, 0))
    await go_to(hass, freezer, local(26, 22, 0))
    await home(hass, "on")
    await go_to(hass, freezer, local(27, 1, 0))
    assert temps(rec) == [15] and outcome(engine, "night") == "skipped"
    assert outcome(engine, "night", date(2026, 10, 27)) is None  # keyed on the local date of its start
    await go_to(hass, freezer, local(27, 22, 0))
    assert temps(rec) == [15, 21]


@pytest.mark.parametrize(("state", "manual", "decided"), [
    ("off", False, "skipped"),  # skipped by condition: no manual skip involved, nothing suppressed
    ("on", True, "started"),  # manual skip of a slot whose conditions hold: the slot is entered, its start suppressed
])
async def test_a_skip_by_condition_is_not_a_manual_skip(hass, hass_storage, freezer, state, manual, decided):
    rec = Recorder(hass)
    hass.states.async_set(HOME, state)
    engine = await setup(hass, hass_storage, freezer, [conditional("slot")], local(26, 7, 0))
    if manual:
        engine.skip_next("office")
    await go_to(hass, freezer, local(26, 8, 0))
    assert temps(rec) == [15]
    assert outcome(engine) == decided
    assert (engine.program_status("office")["skip_next"] is not None) is manual
    assert engine.rt(CLIMATE).get("suppressed", False) is manual


# -- what the card is told -----------------------------------------------------------------------------------------


@pytest.mark.parametrize(("moment", "state", "next_at", "current"), [
    (local(26, 7, 0), "off", local(26, 8, 0), {}),  # to come: counted as starting whatever its conditions now
    (local(26, 9, 0), "off", local(27, 8, 0), {}),  # skipped: neither its end nor the slot itself
    (local(26, 9, 0), "on", local(26, 12, 0), {CLIMATE: "s1"}),
])
async def test_next_actions_and_current_slots_ignore_a_skipped_occurrence(
        hass, hass_storage, freezer, moment, state, next_at, current):
    Recorder(hass)
    hass.states.async_set(HOME, state)
    engine = await setup(hass, hass_storage, freezer, [conditional("slot")], moment)
    status = engine.program_status("office")
    assert status["next_actions"][CLIMATE]["at"] == next_at.astimezone(dt_util.UTC).isoformat()
    assert status["current_slots"] == current


async def test_a_condition_change_reads_only_undecided_occurrences_and_never_recomputes_for_itself(
        hass, hass_storage, freezer, monkeypatch):
    hass.states.async_set(HOME, "off")
    Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, [conditional("slot")], local(26, 9, 0))
    reasons: list[str] = []
    recompute = engine._async_recompute

    async def counted(reason, *args, **kwargs):
        reasons.append(reason)
        await recompute(reason, *args, **kwargs)

    monkeypatch.setattr(engine, "_async_recompute", counted)
    await home(hass, "on")
    assert reasons == [] and outcome(engine) == "skipped"
    del engine.store.runtime["condition_decisions"][MONDAY.isoformat()]  # an occurrence left undecided
    await home(hass, "off")
    await tick(hass, freezer, timedelta(seconds=1))  # condition changes are read at most once a second
    assert reasons == ["decision"] and outcome(engine) == "skipped"


def test_a_decision_is_keyed_on_the_program_the_slot_and_the_local_date_of_its_start():
    gates = Gates({}, dt_util.get_time_zone("Europe/Brussels"))
    prog, start = program(), local(26, 23, 30).astimezone(dt_util.UTC)  # 22:30 UTC, still the 26th in Brussels
    assert gates.key(prog, {"id": "s1"}, start) == key("office", "s1", MONDAY)
    gates.book.record(key("office", "s1", MONDAY), "skipped", start)
    occ = Occurrence("s1", start, start + timedelta(hours=1))
    conditional_slot = {"id": "s1", "conditions": [AT_HOME]}
    assert (gates.running(prog, conditional_slot, occ), gates.planned(prog, conditional_slot, occ),
            gates.skipped(prog, conditional_slot, occ)) == (False, False, True)
    plain = {"id": "s1", "conditions": []}
    assert (gates.running(prog, plain, occ), gates.planned(prog, plain, occ), gates.skipped(prog, plain, occ)) == (
        True, True, False)


# -- startup wait of the first read (#62 T7) -----------------------------------------------------------------------------


async def test_a_first_read_waits_for_its_entities_and_resumes_when_one_answers(hass, hass_storage, freezer):
    rec = Recorder(hass)
    hass.states.async_set(HOME, "unavailable")
    engine = await setup(hass, hass_storage, freezer, [conditional("slot")], local(26, 8, 0))
    assert outcome(engine) is None and temps(rec) == []  # undecided: neither started nor skipped, nothing sent yet
    await go_to(hass, freezer, local(26, 8, 5))
    assert outcome(engine) is None
    await home(hass, "on")
    assert outcome(engine) == "started" and temps(rec) == [21]


@pytest.mark.parametrize(("held", "decided_at"), [(5, timedelta(minutes=5, seconds=1)), (30, timedelta(minutes=10))])
async def test_a_first_read_waits_for_the_longest_for_since_startup_and_never_over_ten_minutes(
        hass, hass_storage, freezer, held, decided_at):
    Recorder(hass)
    hass.states.async_set(HOME, "on")
    engine = await setup(hass, hass_storage, freezer, [conditional("slot", [{**AT_HOME, "for": {"minutes": held}}])],
                         local(26, 8, 0))
    assert outcome(engine) is None
    await go_to(hass, freezer, local(26, 8) + decided_at - timedelta(seconds=1))
    assert outcome(engine) is None
    await go_to(hass, freezer, local(26, 8) + decided_at)  # the timer alone resumes the decision
    assert outcome(engine) is not None


async def test_an_entity_that_never_answers_is_read_at_ten_minutes_as_false(hass, hass_storage, freezer):
    Recorder(hass)
    hass.states.async_set(HOME, "unknown")
    engine = await setup(hass, hass_storage, freezer, [conditional("program")], local(26, 8, 0))
    await go_to(hass, freezer, local(26, 8, 10) - timedelta(seconds=1))
    assert outcome(engine) is None
    await go_to(hass, freezer, local(26, 8, 10))
    assert outcome(engine) == "skipped"


async def test_a_decided_slot_is_not_waited_on_nor_read_again_after_a_restart(hass, hass_storage, freezer):
    rec = Recorder(hass)
    hass.states.async_set(HOME, "on")
    engine = await setup(hass, hass_storage, freezer, [conditional("slot")], local(26, 7, 0))
    await go_to(hass, freezer, local(26, 8, 0))
    assert outcome(engine) == "started"
    await home(hass, "unavailable")
    engine = await restart(hass, freezer, engine)
    assert outcome(engine) == "started" and engine.segment(CLIMATE).in_slot
    assert 15 not in temps(rec)[1:]  # the running slot is not interrupted


# -- the startup wait keeps what it waits for (nemesis review of #62) -------------------------------------------------


HELD_5 = [{**AT_HOME, "for": {"minutes": 5}}]


@pytest.mark.parametrize("kind", ["one_shot", "start_stop"])
async def test_an_event_due_during_the_startup_wait_goes_out_once_its_read_is_allowed(
        hass, hass_storage, freezer, kind):
    """HA started at 06:58, the shutters at 07:00 with ``for: 5 min``: read at 07:03, sent then, sent once."""
    rec = Recorder(hass)
    freezer.move_to(local(26, 6, 58))
    hass.states.async_set(HOME, "on")
    if kind == "one_shot":
        prog = program(slots=[slot("ev", "07:00", None, "boost", HELD_5)])
    else:
        prog = program(slots=[slot("ev", "07:00", "07:30", "t21", HELD_5, end_label="t19")], default=None)
    engine = await setup(hass, hass_storage, freezer, [prog], local(26, 6, 58))
    await go_to(hass, freezer, local(26, 7, 0))
    assert outcome(engine, "ev") is None
    assert "climate.set_preset_mode" not in rec.services and 21 not in temps(rec)  # not sent while it waits
    await go_to(hass, freezer, local(26, 7, 3) + timedelta(seconds=1))  # HA's ``for:`` holds strictly after 5 min
    assert outcome(engine, "ev") == "started"
    await go_to(hass, freezer, local(26, 7, 31))
    if kind == "one_shot":
        assert rec.services.count("climate.set_preset_mode") == 1
    else:
        assert temps(rec) == [21, 19]


async def test_an_undecided_slot_sends_nothing_to_its_devices_until_it_is_decided(hass, hass_storage, freezer):
    """No 15 then 21 after a restart (a shutter closing then opening again): only the decided setting goes out."""
    rec = Recorder(hass)
    hass.states.async_set(HOME, "unavailable")
    engine = await setup(hass, hass_storage, freezer, [conditional("slot")], local(26, 8, 0))
    assert outcome(engine) is None and temps(rec) == []
    await go_to(hass, freezer, local(26, 8, 10))
    assert outcome(engine) == "skipped" and temps(rec) == [15]


async def test_a_reload_of_the_entry_does_not_restart_the_startup_wait(hass, hass_storage, freezer):
    """Decision Q4: the wait follows Home Assistant's start only, never a reload of the integration."""
    Recorder(hass)
    freezer.move_to(local(26, 7, 0))
    hass.states.async_set(HOME, "on")
    engine = await setup(hass, hass_storage, freezer, [conditional("slot", HELD_5)], local(26, 7, 0))
    await go_to(hass, freezer, local(26, 7, 58))
    engine = await restart(hass, freezer, engine)
    await go_to(hass, freezer, local(26, 8, 0))
    assert outcome(engine) == "started"


async def test_a_burst_of_condition_changes_is_read_at_most_once_a_second(hass, hass_storage, freezer, monkeypatch):
    """A sensor updating all the time must not queue one locked read per change (nemesis review of #62)."""
    Recorder(hass)
    hass.states.async_set(HOME, "off")
    engine = await setup(hass, hass_storage, freezer, [conditional("slot")], local(26, 7, 0))
    reads: list[str] = []
    read = engine._async_condition_changed

    async def counted():
        reads.append(hass.states.get(HOME).state)
        await read()

    monkeypatch.setattr(engine, "_async_condition_changed", counted)
    await tick(hass, freezer, timedelta(seconds=2))
    for index in range(20):
        hass.states.async_set(HOME, "on" if index % 2 else "off")
    hass.states.async_set(HOME, "on")
    await hass.async_block_till_done()
    assert len(reads) == 1  # the first change at once, the rest of the burst waits for the end of the second
    await tick(hass, freezer, timedelta(seconds=1, milliseconds=100))
    assert len(reads) == 2 and engine._condition_later is None  # one more read for the rest of the burst
