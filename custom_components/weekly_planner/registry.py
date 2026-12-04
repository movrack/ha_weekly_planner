"""Follow entity renames and removals so programs never point at a dead entity (spec § 8, S32)."""

from __future__ import annotations

from typing import Any

from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import issue_registry as ir

from .const import CONF_HOLIDAY_ENTITY, DOMAIN
from .modes import profile_slots


def rename_entity(config: dict[str, Any], old: str, new: str) -> bool:
    """Replace an entity id everywhere in the configuration; True if anything changed."""
    def swap(reference: dict, key: str = "entity_id") -> bool:
        if reference.get(key) != old:
            return False
        reference[key] = new
        return True

    def swap_action(action: dict) -> bool:
        changed = swap(action, "target_entity_id")
        if action.get("kind") == "scene":
            changed |= swap(action, "scene")
        for source in action.get("data_sources", {}).values():
            changed |= swap(source)
        return changed

    def swap_slot_entities(slot: dict) -> bool:
        """Rewrite ``slot.entities`` (any mode); a rename onto an id already listed leaves one copy."""
        targets = slot.get("entities")
        if not targets:
            return False
        new_targets = list(dict.fromkeys(new if eid == old else eid for eid in targets))
        if new_targets == targets:
            return False
        slot["entities"] = new_targets
        return True

    def swap_conditions(conditions: Any) -> bool:
        """Rewrite ``entity_id`` (text or list) in a list of HA conditions, nested and / or / not included."""
        changed = False
        for item in conditions if isinstance(conditions, list) else [conditions]:
            if not isinstance(item, dict):
                continue
            ids = item.get("entity_id")
            if ids == old:
                item["entity_id"] = new
                changed = True
            elif isinstance(ids, list) and old in ids:
                item["entity_id"] = list(dict.fromkeys(new if eid == old else eid for eid in ids))
                changed = True
            for key in ("conditions", "and", "or", "not"):  # full form and HA's shorthand (``or: [...]``)
                if key in item:
                    changed |= swap_conditions(item[key])
        return changed

    labels_changed = False
    for label in config.get("labels", []):
        labels_changed |= swap_action(label["action"])
    changed = labels_changed | swap(config, "mode_selector") | swap(config, CONF_HOLIDAY_ENTITY)
    for program in config["programs"]:
        program_changed = labels_changed
        program_changed |= swap_conditions(program.get("conditions") or [])
        for entity in program["entities"]:
            program_changed |= swap(entity)
            for source in entity.get("chart_sources", []):
                program_changed |= swap(source)
            for action in entity.get("label_overrides", {}).values():
                program_changed |= swap_action(action)
        for profile in program["profiles"]:
            for slot in profile_slots(profile):  # the seven days and the own day of a day off
                program_changed |= swap_conditions(slot.get("conditions") or [])
                program_changed |= swap_slot_entities(slot)
        if program_changed:
            program["revision"] = program.get("revision", 0) + 1
        changed |= program_changed
    return changed


def missing_entities(config: dict[str, Any], exists) -> dict[str, list[str]]:
    """Program name -> entity ids that no longer exist."""
    result: dict[str, list[str]] = {}
    for program in config["programs"]:
        gone = [e["entity_id"] for e in program["entities"] if not exists(e["entity_id"])]
        if gone:
            result[program["name"]] = gone
    return result


@callback
def async_track_registry(hass: HomeAssistant, engine) -> callback:
    """Listen to the entity registry; returns the unsubscribe callback."""

    @callback
    def on_update(event: Event) -> None:
        data = event.data
        if data["action"] == "update" and "old_entity_id" in data:
            if rename_entity(engine.store.config, data["old_entity_id"], data["entity_id"]):
                engine.note_holiday_rename(data["old_entity_id"], data["entity_id"])
                rt = engine.store.runtime["entities"].pop(data["old_entity_id"], None)
                if rt is not None:
                    engine.store.runtime["entities"][data["entity_id"]] = rt
                engine.store.save_config()
                hass.async_create_task(engine.async_config_changed())
        elif data["action"] in ("remove", "create"):
            async_check_missing(hass, engine)  # an entity (re)appearing clears the issue
            if data["action"] == "remove":
                hass.async_create_task(engine.async_entity_removed())  # a condition may have become invalid

    return hass.bus.async_listen(er.EVENT_ENTITY_REGISTRY_UPDATED, on_update)


@callback
def async_check_missing(hass: HomeAssistant, engine) -> None:
    """Create or clear a repair issue listing programs with removed entities."""
    registry = er.async_get(hass)

    def exists(entity_id: str) -> bool:
        return registry.async_get(entity_id) is not None or hass.states.get(entity_id) is not None

    missing = missing_entities(engine.store.config, exists)
    if missing:
        ir.async_create_issue(
            hass, DOMAIN, "missing_entities", is_fixable=False, severity=ir.IssueSeverity.WARNING,
            translation_key="missing_entities",
            translation_placeholders={"details": "; ".join(f"{p}: {', '.join(e)}" for p, e in missing.items())},
        )
    else:
        ir.async_delete_issue(hass, DOMAIN, "missing_entities")
    # Day off (issue #54): the chosen entity does not exist; its settings are kept, normal days apply.
    holiday = engine.store.config.get(CONF_HOLIDAY_ENTITY)
    if holiday and not exists(holiday):
        ir.async_create_issue(
            hass, DOMAIN, "holiday_entity_missing", is_fixable=False, severity=ir.IssueSeverity.WARNING,
            translation_key="holiday_entity_missing", translation_placeholders={"entity": holiday},
        )
    else:
        ir.async_delete_issue(hass, DOMAIN, "holiday_entity_missing")


@callback
def async_finish_mode_migration(hass: HomeAssistant, entry, store) -> None:
    """After the move to a global mode (docs/adr/0001): drop the old per-program ``select`` entities from
    the registry and raise ONE repair issue naming the programs the change concerns.

    The migration leaves ``mode_migration`` in the configuration; it is removed here, once handled.
    """
    registry = er.async_get(hass)
    for entity in er.async_entries_for_config_entry(registry, entry.entry_id):
        if entity.domain == "select":
            registry.async_remove(entity.entity_id)
    note = store.config.pop("mode_migration", None)
    if not note:
        return
    programs = "; ".join(
        f"{p['name']} ({p['mode_source']})" if p.get("mode_source") else p["name"] for p in note["programs"])
    ir.async_create_issue(
        hass, DOMAIN, "modes_now_global", is_fixable=False, severity=ir.IssueSeverity.WARNING,
        translation_key="modes_now_global", translation_placeholders={"programs": programs},
    )
    if not store.read_only:
        store.save_config()
