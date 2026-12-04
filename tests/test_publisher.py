"""Native schedule publication (#95): package file, revisions, triggers, Repairs notices and lifecycle."""

from __future__ import annotations

import os
from datetime import timedelta
from unittest.mock import patch

import pytest
import yaml
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import issue_registry as ir

from custom_components.weekly_planner import package_notice, publisher
from custom_components.weekly_planner.const import DOMAIN
from custom_components.weekly_planner.publisher import (
    HEADER,
    ForeignPackageError,
    Snapshot,
    generate,
    parse_entries,
    read_package,
    remove_package,
    render,
    write_package,
)

from .helpers import CLIMATE, COVER, Recorder, go_to, local, program, setup, slot, tick

SCHEDULE = "schedule.weekly_climate_office"


def heating(**kwargs) -> dict:
    return program(slots=[slot("s1", "08:00", "12:00", "t21")], **kwargs)


async def start(hass, hass_storage, freezer, programs=None, published=None, at=None, record=True):
    if record:
        Recorder(hass)
    engine = await setup(hass, hass_storage, freezer, programs or [heating()], at or local(26, 7, 0),
                         config={"published_schedules": {CLIMATE: {}} if published is None else published})
    await publish(hass, freezer)
    return engine


async def publish(hass, freezer) -> None:
    """Let the coalescing window pass, then wait for the generation, the write and the reload."""
    await tick(hass, freezer, timedelta(seconds=publisher.COALESCE_S + 1))


def entries(path) -> dict:
    return yaml.safe_load(path.read_text(encoding="utf-8"))["schedule"]


def blocks(path, day="monday", key="weekly_climate_office") -> list:
    return entries(path)[key][day]


def issues(hass) -> set[str]:
    return {issue_id for (domain, issue_id) in ir.async_get(hass).issues if domain == DOMAIN}


# ------------------------------------------------------------------ publication and package file

async def test_an_opted_in_device_gets_a_native_schedule_with_its_values_and_revision(hass, hass_storage, freezer, ha_package):
    engine = await start(hass, hass_storage, freezer)
    text = ha_package.read_text(encoding="utf-8")
    assert text.startswith(HEADER)
    assert blocks(ha_package) == [{"from": "08:00:00", "to": "12:00:00", "data": {
        "actions": "rev-1", "temperature": 21, "weekly_planner_program": "office", "weekly_planner_setting": "t21"}}]
    state = hass.states.get(SCHEDULE)
    assert state.state == "off" and state.attributes["friendly_name"] == "Weekly Planner: climate.office"
    response = await hass.services.async_call("schedule", "get_schedule", {"entity_id": SCHEDULE},
                                              blocking=True, return_response=True)
    assert response[SCHEDULE]["tuesday"][0]["data"]["temperature"] == 21
    assert engine.publisher.writes == 1 and engine.publisher.reloads == 1
    assert hass_storage[f"{DOMAIN}.runtime"]["data"]["published"][CLIMATE]["rev"] == 1
    assert issues(hass) == set()


async def test_nothing_is_written_while_no_device_is_published(hass, hass_storage, freezer, ha_package):
    engine = await start(hass, hass_storage, freezer, published={})
    assert not ha_package.exists() and engine.publisher.writes == 0 and engine.publisher.reloads == 0


async def test_the_rest_of_the_time_is_published_only_when_asked(hass, hass_storage, freezer, ha_package):
    await start(hass, hass_storage, freezer, published={CLIMATE: {"include_rest": True}})
    assert [(b["from"], b["to"], b["data"]["weekly_planner_setting"]) for b in blocks(ha_package)] == [
        ("00:00:00", "08:00:00", "t15"), ("08:00:00", "12:00:00", "t21"), ("12:00:00", "24:00:00", "t15")]


async def test_an_unchanged_plan_is_neither_rewritten_nor_reloaded(hass, hass_storage, freezer, ha_package):
    engine = await start(hass, hass_storage, freezer)
    before = ha_package.stat().st_mtime_ns
    engine.publisher.request()
    await publish(hass, freezer)
    assert (engine.publisher.writes, engine.publisher.reloads) == (1, 1)
    assert ha_package.stat().st_mtime_ns == before


async def test_a_burst_of_edits_gives_one_write_and_one_new_revision(hass, hass_storage, freezer, ha_package):
    engine = await start(hass, hass_storage, freezer)
    for hour in ("09:00", "10:00", "13:00"):
        engine.store.programs[0] = heating() | {"profiles": [
            {"id": "base", "name": "Base", "days": [[slot("s1", "08:00", hour, "t21")] for _ in range(7)]}]}
        await engine.async_config_changed()
    await publish(hass, freezer)
    assert engine.publisher.writes == 2 and engine.publisher.reloads == 2
    assert [(b["to"], b["data"]["actions"]) for b in blocks(ha_package)] == [("13:00:00", "rev-2")]


async def test_the_active_block_shows_the_new_revision_after_a_later_edit(hass, hass_storage, freezer, ha_package):
    """IHP refresh marker: while a block is active, an edit elsewhere still changes its ``actions`` attribute."""
    engine = await start(hass, hass_storage, freezer, at=local(26, 9, 0))
    assert hass.states.get(SCHEDULE).attributes["actions"] == "rev-1"
    day = [slot("s1", "08:00", "12:00", "t21"), slot("s2", "18:00", "20:00", "t19")]
    engine.store.programs[0] = heating() | {"profiles": [{"id": "base", "name": "Base", "days": [day] * 7}]}
    await engine.async_config_changed()
    await publish(hass, freezer)
    state = hass.states.get(SCHEDULE)
    assert state.state == "on" and state.attributes["actions"] == "rev-2"


# ------------------------------------------------------------------ regeneration triggers

async def _pause(engine):
    await engine.async_pause("office", 1)


async def _skip(engine):
    engine.skip_next("office")


async def _vacation(engine):
    await engine.async_set_vacation(True)


async def _option_off(engine):
    engine.store.config["published_schedules"] = {}
    await engine.async_config_changed(metadata_only=True)


@pytest.mark.parametrize(("change", "friday"), [
    (_pause, 1), (_vacation, 0), (_skip, 1),
], ids=["pause_one_day", "vacation", "skip_next"])
async def test_plan_changes_republish_the_schedule(hass, hass_storage, freezer, ha_package, change, friday):
    """Monday's slot disappears; Friday keeps it (new revision) unless the change lasts all week."""
    engine = await start(hass, hass_storage, freezer)
    await change(engine)
    await publish(hass, freezer)
    assert engine.publisher.writes == 2
    assert blocks(ha_package) == []
    assert [b["data"]["actions"] for b in blocks(ha_package, "friday")] == ["rev-2"] * friday


async def test_turning_the_option_off_removes_the_schedule(hass, hass_storage, freezer, ha_package):
    engine = await start(hass, hass_storage, freezer)
    await _option_off(engine)
    await publish(hass, freezer)
    assert entries(ha_package) == {} and hass.states.get(SCHEDULE) is None


HOME_ON = {"condition": "state", "entity_id": "binary_sensor.home", "state": "on"}


async def test_an_upcoming_conditional_slot_is_published_whatever_its_condition_now(hass, hass_storage, freezer, ha_package):
    hass.states.async_set("binary_sensor.home", "off")
    await start(hass, hass_storage, freezer, programs=[heating(conditions=[HOME_ON])])
    assert blocks(ha_package) and blocks(ha_package, "tuesday")


async def test_a_condition_entity_change_alone_neither_regenerates_nor_notifies(hass, hass_storage, freezer, ha_package):
    hass.states.async_set("binary_sensor.home", "on")
    engine = await start(hass, hass_storage, freezer, programs=[heating(conditions=[HOME_ON], default=None)])
    writes, notified = engine.publisher.writes, []
    engine.on_plan_change = lambda: notified.append(1)
    hass.states.async_set("binary_sensor.home", "off")
    await tick(hass, freezer, timedelta(minutes=3))  # the condition settles (debounce)
    await publish(hass, freezer)
    assert notified == [] and engine.publisher.writes == writes and blocks(ha_package)


async def test_a_slot_skipped_at_its_start_is_removed_from_the_published_schedule(hass, hass_storage, freezer, ha_package):
    hass.states.async_set("binary_sensor.home", "off")
    engine = await start(hass, hass_storage, freezer, programs=[heating(conditions=[HOME_ON])])
    assert [b["from"] for b in blocks(ha_package)] == ["08:00:00"]
    await go_to(hass, freezer, local(26, 8, 1))  # the start reads the condition: false, skipped
    await publish(hass, freezer)
    assert blocks(ha_package) == [] and blocks(ha_package, "tuesday")  # today's removed, tomorrow's kept
    assert engine.publisher.writes == 2


async def test_a_slot_started_at_its_start_stays_published_when_the_condition_turns_false(hass, hass_storage, freezer, ha_package):
    hass.states.async_set("binary_sensor.home", "on")
    await start(hass, hass_storage, freezer, programs=[heating(conditions=[HOME_ON])])
    await go_to(hass, freezer, local(26, 8, 1))
    hass.states.async_set("binary_sensor.home", "off")
    await tick(hass, freezer, timedelta(minutes=3))
    await publish(hass, freezer)
    assert [b["from"] for b in blocks(ha_package)] == ["08:00:00"]


async def test_midnight_moves_the_rolling_window(hass, hass_storage, freezer, ha_package):
    """A Monday one-shot already past is not published; after midnight Monday's list is next Monday's date."""
    engine = await start(hass, hass_storage, freezer, programs=[program(slots=[slot("s1", "06:00", None, "t21")])])
    assert blocks(ha_package) == [] and blocks(ha_package, "tuesday")[0]["from"] == "06:00:00"
    await go_to(hass, freezer, local(27, 0, 0) + timedelta(seconds=1))
    await publish(hass, freezer)
    assert engine.publisher.writes == 2
    assert [(b["from"], b["to"], b["data"]["actions"]) for b in blocks(ha_package)] == [("06:00:00", "06:01:00", "rev-2")]


async def test_a_live_data_source_refreshes_the_published_value_without_sending(hass, hass_storage, freezer, ha_package):
    hass.states.async_set("input_number.comfort", "20")
    office = heating()
    office["entities"][0]["label_overrides"] = {"t21": {
        "kind": "service", "service": "climate.set_temperature", "data": {"temperature": 21},
        "data_sources": {"temperature": {"entity_id": "input_number.comfort", "type": "number"}}}}
    recorder = Recorder(hass)
    await start(hass, hass_storage, freezer, programs=[office], record=False)
    sent = list(recorder.calls)
    assert blocks(ha_package)[0]["data"]["temperature"] == 20.0
    hass.states.async_set("input_number.comfort", "22.5")
    await publish(hass, freezer)
    assert blocks(ha_package)[0]["data"]["temperature"] == 22.5
    hass.states.async_set("input_number.comfort", "unavailable")
    await publish(hass, freezer)
    assert "temperature" not in blocks(ha_package)[0]["data"]  # never a stored fallback value
    assert recorder.calls == sent  # a source change refreshes the publication only


# ------------------------------------------------------------------ revisions, stale generations, failures

async def test_a_failed_reload_keeps_the_reserved_revision_and_retries_without_rewriting(hass, hass_storage, freezer, ha_package):
    engine = await start(hass, hass_storage, freezer)
    engine.store.programs[0] = heating() | {"profiles": [
        {"id": "base", "name": "Base", "days": [[slot("s1", "08:00", "11:00", "t21")] for _ in range(7)]}]}
    with patch.object(engine.publisher, "_async_reload", return_value=False) as reload:
        await engine.async_config_changed()
        await publish(hass, freezer)
    assert reload.call_count == 1 and engine.publisher.writes == 2
    assert hass_storage[f"{DOMAIN}.runtime"]["data"]["published"][CLIMATE]["rev"] == 2
    engine.publisher.request()
    await publish(hass, freezer)
    assert engine.publisher.writes == 2 and engine.publisher.reloads == 2  # same file, reload retried
    assert hass.states.get(SCHEDULE).attributes["next_event"].hour == 8


async def test_a_generation_overtaken_by_a_newer_request_is_dropped(hass, hass_storage, freezer, ha_package):
    engine = await start(hass, hass_storage, freezer)
    pub = engine.publisher
    original = publisher.plan_devices

    def overtaken(*args):
        pub._generation += 1  # a request arrived while this generation was computed (private: no public hook)
        return original(*args)

    engine.store.config["published_schedules"] = {CLIMATE: {"include_rest": True}}
    with patch.object(publisher, "plan_devices", overtaken):
        assert await pub.async_publish() is False
    assert pub.writes == 1
    assert await pub.async_publish() is True and pub.writes == 2


async def test_unload_publishes_empty_schedules_and_a_stale_generation_cannot_follow(hass, hass_storage, freezer, ha_package):
    engine = await start(hass, hass_storage, freezer)
    entry = hass.config_entries.async_entries(DOMAIN)[0]
    engine.publisher.request()
    assert await hass.config_entries.async_unload(entry.entry_id)
    await publish(hass, freezer)
    assert all(blocks(ha_package, day) == [] for day in ("monday", "tuesday", "sunday"))
    assert hass.states.get(SCHEDULE).state == "off"
    assert await engine.publisher.async_publish() is False


async def test_restart_reloads_an_identical_file_without_rewriting_it(hass, hass_storage, freezer, ha_package):
    engine = await start(hass, hass_storage, freezer)
    text = ha_package.read_text(encoding="utf-8")
    entry = hass.config_entries.async_entries(DOMAIN)[0]
    await engine.publisher.async_stop(empty=False)  # as a Home Assistant restart: the week stays published
    await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    restarted = entry.runtime_data.publisher
    restarted.request()  # ignored: the engine is not ready yet, nothing is generated before startup
    await publish(hass, freezer)
    assert (restarted.writes, restarted.reloads) == (0, 0)
    await tick(hass, freezer, timedelta(seconds=31))
    await publish(hass, freezer)
    assert (restarted.writes, restarted.reloads) == (0, 1)
    assert ha_package.read_text(encoding="utf-8") == text


async def test_removing_the_integration_deletes_the_package(hass, hass_storage, freezer, ha_package):
    await start(hass, hass_storage, freezer)
    entry = hass.config_entries.async_entries(DOMAIN)[0]
    assert await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert not ha_package.exists() and hass.states.get(SCHEDULE) is None


async def test_a_device_removed_from_every_program_loses_its_schedule(hass, hass_storage, freezer, ha_package):
    two = heating(entities=[{"entity_id": CLIMATE, "default_label": "t15", "label_overrides": {}},
                            {"entity_id": COVER, "default_label": None, "label_overrides": {}}])
    engine = await start(hass, hass_storage, freezer, programs=[two], published={CLIMATE: {}, COVER: {}})
    assert set(entries(ha_package)) == {"weekly_climate_office", "weekly_cover_office"}
    engine.store.programs[0] = heating()
    await engine.async_config_changed()
    await publish(hass, freezer)
    assert set(entries(ha_package)) == {"weekly_climate_office"}


async def test_a_failing_reload_is_logged_and_retried_at_the_next_change(hass, hass_storage, freezer, ha_package, caplog):
    engine = await start(hass, hass_storage, freezer)

    async def refuse(_call):
        raise HomeAssistantError("refused")

    original = hass.services.async_services_internal()["schedule"]["reload"]
    hass.services.async_register("schedule", "reload", refuse)  # replaces HA's handler for this test
    engine.store.config["published_schedules"] = {CLIMATE: {"include_rest": True}}
    await engine.async_config_changed(metadata_only=True)
    await publish(hass, freezer)
    assert engine.publisher.writes == 2 and engine.publisher.reloads == 1
    assert "schedule.reload failed" in caplog.text
    entry = hass.config_entries.async_entries(DOMAIN)[0]
    assert await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert not ha_package.exists() and caplog.text.count("schedule.reload failed") >= 2
    hass.services.async_register("schedule", "reload", original.job.target)  # HA's handler back: entity gone
    await hass.services.async_call("schedule", "reload", blocking=True)
    assert hass.states.get(SCHEDULE) is None


@pytest.mark.parametrize("error", [OSError("disk full"), ForeignPackageError("raced")])
async def test_a_failed_write_keeps_the_previous_file_and_revisions(hass, hass_storage, freezer, ha_package, error):
    engine = await start(hass, hass_storage, freezer)
    text = ha_package.read_text(encoding="utf-8")
    engine.store.config["published_schedules"] = {CLIMATE: {"include_rest": True}}
    with patch.object(publisher, "write_package", side_effect=error):
        assert await engine.publisher.async_publish() is False
    assert ha_package.read_text(encoding="utf-8") == text
    assert engine.store.runtime["published"][CLIMATE]["rev"] == 1
    assert (package_notice.FOREIGN_ISSUE in issues(hass)) is isinstance(error, ForeignPackageError)


async def test_a_device_whose_plan_cannot_be_encoded_keeps_its_published_week(hass, hass_storage, freezer, ha_package, caplog):
    engine = await start(hass, hass_storage, freezer)
    text = ha_package.read_text(encoding="utf-8")
    engine.store.config["published_schedules"] = {CLIMATE: {"include_rest": True}}
    with patch.object(publisher, "encode_native_schedule", side_effect=ValueError("DST overlap")):
        assert await engine.publisher.async_publish() is True
    assert ha_package.read_text(encoding="utf-8") == text
    assert "Native schedule of climate.office not updated: DST overlap" in caplog.text


# ------------------------------------------------------------------ Repairs notices

async def test_packages_not_loaded_show_the_line_to_add(hass, hass_storage, freezer, ha_package):
    (ha_package.parent.parent / "configuration.yaml").write_text("default_config:\n", encoding="utf-8")
    await start(hass, hass_storage, freezer)
    issue = ir.async_get(hass).async_get_issue(DOMAIN, package_notice.PACKAGES_ISSUE)
    assert issue.translation_placeholders == {"path": str(ha_package), "line": package_notice.PACKAGES_LINE}
    assert (ha_package.parent.parent / "configuration.yaml").read_text(encoding="utf-8") == "default_config:\n"


async def test_an_unreadable_configuration_leaves_the_notice_unchanged(hass, hass_storage, freezer, ha_package):
    (ha_package.parent.parent / "configuration.yaml").write_text("homeassistant: [unclosed\n", encoding="utf-8")
    assert await package_notice.async_packages_enabled(hass) is None
    package_notice.async_packages(hass, ha_package, None)
    assert issues(hass) == set()


@pytest.mark.parametrize("kind", ["foreign", "symlink"])
async def test_a_file_weekly_did_not_write_is_never_touched(hass, hass_storage, freezer, ha_package, tmp_path, kind):
    ha_package.parent.mkdir(parents=True)
    if kind == "foreign":
        ha_package.write_text("schedule:\n  mine: {name: Mine}\n", encoding="utf-8")
    else:
        target = tmp_path / "elsewhere.yaml"
        target.write_text(HEADER, encoding="utf-8")
        ha_package.symlink_to(target)
    engine = await start(hass, hass_storage, freezer)
    assert engine.publisher.writes == 0
    assert package_notice.FOREIGN_ISSUE in issues(hass)
    assert remove_package(ha_package) is False and (ha_package.exists() or ha_package.is_symlink())


# ------------------------------------------------------------------ pure helpers

def test_the_package_is_written_atomically_and_rendered_stably(tmp_path):
    path = tmp_path / "packages" / "weekly_planner_schedules.yaml"
    entries_ = {"weekly_b": {"name": "B", "monday": []}, "weekly_a": {"name": "A", "monday": []}}
    text = render(entries_)
    assert text == render(dict(reversed(entries_.items())))
    write_package(path, text)
    assert read_package(path) == text and os.listdir(path.parent) == [path.name]
    assert parse_entries(text) == entries_
    assert remove_package(path) is True and read_package(path) is None and remove_package(path) is False


def test_a_failed_write_leaves_no_temporary_file(tmp_path):
    path = tmp_path / "weekly_planner_schedules.yaml"
    with patch.object(publisher.os, "replace", side_effect=OSError("disk full")), pytest.raises(OSError):
        write_package(path, HEADER)
    assert os.listdir(tmp_path) == []
    path.symlink_to(tmp_path / "x")
    with pytest.raises(ForeignPackageError):
        write_package(path, HEADER)


@pytest.mark.parametrize("text", [None, "", "{", "schedule: []", "- a"])
def test_unusable_package_content_reads_as_no_schedule(text):
    assert parse_entries(text) == {}


def _snapshot(devices, programs, **kwargs):
    from datetime import UTC, datetime

    from custom_components.weekly_planner.resolver import NO_HOLIDAY

    from .helpers import labels
    return Snapshot(now=datetime(2026, 10, 26, 6, tzinfo=UTC), tz=UTC, devices=devices, programs=programs,
                    labels={item["id"]: item for item in labels()}, descriptions=None, vacation=False,
                    profiles={}, skipped=frozenset(), holiday=NO_HOLIDAY, skip_at={}, suppressed={}, states={},
                    suns={}, **kwargs)


def test_a_plan_that_cannot_be_encoded_keeps_the_previous_entry():
    device = {CLIMATE: publisher.Device("Office", False)}
    previous = {"weekly_climate_office": {"name": "Office", "monday": [{"from": "01:00:00", "to": "02:00:00"}]}}
    with patch.object(publisher, "encode_native_schedule", side_effect=ValueError("overlap")):
        result = generate(_snapshot(device, [heating()]), {CLIMATE: {"rev": 4, "fingerprint": "x"}}, render(previous))
        orphan = generate(_snapshot(device, [heating()]), {}, None)
    assert parse_entries(result.text) == previous and result.revisions == {CLIMATE: {"rev": 4, "fingerprint": "x"}}
    assert result.errors == [(CLIMATE, "overlap")]
    assert parse_entries(orphan.text) == {} and orphan.revisions == {}


def test_entity_ids_with_the_same_slug_get_distinct_schedules():
    devices = {"light.a_b": publisher.Device("1", False), "light_a.b": publisher.Device("2", False)}
    programs = [program(entities=[{"entity_id": eid, "default_label": None, "label_overrides": {}}
                                  for eid in devices])]
    keys = sorted(parse_entries(generate(_snapshot(devices, programs), {}, None).text))
    assert keys[0] == "weekly_light_a_b" and keys[1].startswith("weekly_light_a_b_") and len(keys) == 2


def test_an_action_without_values_publishes_blocks_with_only_the_planner_fields():
    """A scene (or any action exposing no scalar field) still gets its blocks; no value is invented."""
    devices = {CLIMATE: publisher.Device("Office", False)}
    scene_program = program(slots=[slot("s1", "08:00", "12:00", "work")])
    result = generate(_snapshot(devices, [scene_program]), {}, None)
    block = parse_entries(result.text)["weekly_climate_office"]["monday"][0]
    assert block["data"] == {"actions": "rev-1", "weekly_planner_program": "office", "weekly_planner_setting": "work"}


# ------------------------------------------------------------------ meeting points with #93 and the anticipation

async def test_a_slot_with_an_end_setting_is_published_as_a_block_then_its_end_setting(hass, hass_storage, freezer, ha_package):
    """#93: its setting from start to end, then the end setting as a one-minute one-shot block."""
    await start(hass, hass_storage, freezer, [program(slots=[slot("car", "08:00", "09:00", "t21", end_label="t15")])])
    assert [(b["from"], b["to"], b["data"]["weekly_planner_setting"], b["data"]["temperature"])
            for b in blocks(ha_package)] == [("08:00:00", "09:00:00", "t21", 21), ("09:00:00", "09:01:00", "t15", 15)]


async def test_anticipation_heats_early_but_the_published_schedule_keeps_the_planned_start(hass, hass_storage, freezer, ha_package):
    """The published block starts at the planned time (IHP computes its own lead from it); applying the anticipated
    setting neither moves the block nor rewrites the package."""
    anticipated = heating()
    anticipated["anticipation"] = {"mode": "fixed", "minutes": 45}
    engine = await start(hass, hass_storage, freezer, [anticipated], record=False)
    recorder = Recorder(hass)
    await go_to(hass, freezer, local(26, 7, 15))
    await publish(hass, freezer)
    assert recorder.calls[-1] == ("climate.set_temperature", {"temperature": 21})
    assert engine.rt(CLIMATE)["segment"][0] == "anticipation"
    assert [(b["from"], b["to"]) for b in blocks(ha_package, "thursday")] == [("08:00:00", "12:00:00")]
    assert (engine.publisher.writes, engine.publisher.reloads) == (1, 1)
