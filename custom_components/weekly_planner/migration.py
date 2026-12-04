"""Migration of the stored data from version 1 (typed setpoints, common modes) to version 2.

Version 2 only knows actions: a Home Assistant service on the entity, or a scene
(docs/SPEC.md § 8.1). Pure functions, no Home Assistant objects.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Mapping
from copy import deepcopy
from itertools import pairwise
from typing import Any

from .modes import apply_default_mode

_LOGGER = logging.getLogger(__name__)

RUNTIME_DROPPED = (
    "override", "grace_until", "attempt", "refused", "adaptive_manual", "permanent_set",
    "outside", "previous_segment", "oneshot",
)


def _service(service: str, data: dict | None = None) -> dict:
    action: dict[str, Any] = {"kind": "service", "service": service}
    if data:
        action["data"] = data
    return action


def convert_setpoint(entity_id: str, sp: Any) -> dict | None:
    """Action equivalent to a version 1 setpoint on an entity, None when there is none."""
    if not isinstance(sp, dict) or "kind" not in sp:
        return None
    domain = entity_id.split(".", 1)[0]
    kind = sp["kind"]
    if kind == "scene":
        return {"kind": "scene", "scene": sp["scene"]}
    if kind == "service":
        return _service(sp["service"], dict(sp.get("data") or {}))
    if kind == "action":
        return _service(sp["action"], dict(sp.get("data") or {}))
    if domain == "climate":
        if kind == "temperature":
            return _service("climate.set_temperature", {"temperature": sp["temperature"]})
        if kind == "preset":
            return _service("climate.set_preset_mode", {"preset_mode": sp["preset"]})
        if kind == "off":
            return _service("climate.set_hvac_mode", {"hvac_mode": "off"})
        if kind == "hvac_mode":
            return _service("climate.set_hvac_mode", {"hvac_mode": sp["hvac_mode"]})
    if domain == "cover":
        if kind == "open":
            return _service("cover.open_cover")
        if kind == "close":
            return _service("cover.close_cover")
        if kind == "position":
            return _service("cover.set_cover_position", {"position": sp["position"]})
        if kind == "tilt":
            return _service("cover.set_cover_tilt_position", {"tilt_position": sp["tilt"]})
    if domain in ("light", "switch", "input_boolean", "fan", "media_player"):
        if kind == "off":
            return _service(f"{domain}.turn_off")
        if kind in ("on", "auto"):
            data: dict[str, Any] = {}
            if domain == "light" and kind == "on":
                if sp.get("brightness") is not None:
                    data["brightness_pct"] = sp["brightness"]
                if sp.get("color_temp_kelvin") is not None:
                    data["color_temp_kelvin"] = sp["color_temp_kelvin"]
                if sp.get("effect"):
                    data["effect"] = sp["effect"]
            if domain == "fan" and sp.get("percentage") is not None:
                data["percentage"] = sp["percentage"]
            return _service(f"{domain}.turn_on", data)
        if domain == "media_player" and kind == "volume":
            return _service("media_player.volume_set", {"volume_level": sp["volume"] / 100})
        if domain == "media_player" and kind == "source":
            return _service("media_player.select_source", {"source": sp["source"]})
    if domain == "water_heater":
        if sp.get("temperature") is not None:
            return _service("water_heater.set_temperature", {"temperature": sp["temperature"]})
        if sp.get("operation_mode"):
            return _service("water_heater.set_operation_mode", {"operation_mode": sp["operation_mode"]})
    if domain == "input_number" and kind == "value":
        return _service("input_number.set_value", {"value": sp["value"]})
    if domain == "input_select" and kind == "option":
        return _service("input_select.select_option", {"option": sp["option"]})
    return None


def _mode_setpoint(modes: dict[str, dict], mode_id: str | None, entity_id: str) -> dict | None:
    mode = modes.get(mode_id or "")
    if mode is None:
        return None
    return (mode.get("exceptions") or {}).get(entity_id, mode.get("value"))


# 12 distinct colours; new labels take the next unused one
PALETTE = (
    "#f44336", "#ff9800", "#ffc107", "#8bc34a", "#26a69a", "#03a9f4",
    "#3f51b2", "#9c27b0", "#e91e63", "#795548", "#607d8b", "#009688",
)

NAMES = {
    "fr": {"open": "Ouvrir", "close": "Fermer", "position": "Position {n} %", "on": "Allumer", "off": "Éteindre"},
    "en": {"open": "Open", "close": "Close", "position": "Position {n} %", "on": "Turn on", "off": "Turn off"},
}


def _number(value: Any, language: str = "en") -> str:
    text = f"{value:g}" if isinstance(value, (int, float)) else str(value)
    return text.replace(".", ",") if language.startswith("fr") else text


def label_name(action: dict, language: str = "en", names: dict[str, str] | None = None) -> str:
    """Short name generated from an action: "18 °C", "Fermer", "Position 30 %", the scene name…"""
    words = NAMES["fr" if language.startswith("fr") else "en"]
    if action["kind"] == "scene":
        return action["scene"].split(".", 1)[1].replace("_", " ").capitalize()
    service, data = action["service"], action.get("data") or {}
    name = service.split(".", 1)[1]
    if service.endswith(".set_temperature") and "temperature" in data:
        return f"{_number(data['temperature'], language)} °C"
    if service == "cover.open_cover":
        return words["open"]
    if service == "cover.close_cover":
        return words["close"]
    if service == "cover.set_cover_position" and "position" in data:
        return words["position"].format(n=_number(data["position"], language))
    if name in ("turn_on", "turn_off") and service.split(".")[0] in ("light", "switch", "input_boolean", "fan"):
        text = words["on" if name == "turn_on" else "off"]
        if "brightness_pct" in data:
            text += f" {_number(data['brightness_pct'], language)} %"
        return text
    return (names or {}).get(service, service)


def label_color(action: dict, position: int) -> str:
    """Warm for hot / on / open, cool or grey for cold / off / close, else the palette in order."""
    if action["kind"] == "service":
        service, data = action["service"], action.get("data") or {}
        if service.endswith(".set_temperature") and isinstance(data.get("temperature"), (int, float)):
            return _temperature_color(data["temperature"])
        if service in ("cover.open_cover",) or service.endswith(".turn_on"):
            return "#ffb300"
        if service in ("cover.close_cover",) or service.endswith(".turn_off"):
            return "#607d8b"
    return PALETTE[position % len(PALETTE)]


TEMPERATURE_STOPS = ((10, (21, 101, 192)), (16, (66, 165, 245)), (18, (255, 193, 7)), (21, (255, 152, 0)), (24, (244, 67, 54)))


def _temperature_color(value: float) -> str:
    """Blue when cold, amber then orange, red when hot (linear between fixed stops)."""
    value = max(TEMPERATURE_STOPS[0][0], min(TEMPERATURE_STOPS[-1][0], value))
    for (t0, c0), (t1, c1) in pairwise(TEMPERATURE_STOPS):
        if value <= t1:
            f = (value - t0) / (t1 - t0)
            return "#{:02x}{:02x}{:02x}".format(*(round(a + (b - a) * f) for a, b in zip(c0, c1)))
    return "#f44336"


def migrate_config_v1(data: dict, language: str = "en", names: dict[str, str] | None = None) -> dict:
    """Configuration of version 1 -> version 2: modes resolved and setpoints converted to actions,
    identical actions merged into ONE shared label, slots and defaults pointing at labels."""
    data = deepcopy(data)
    modes = {m["id"]: m for m in data.pop("modes", [])}
    labels: list[dict] = []
    by_action: dict[str, dict] = {}
    previous: list[str] = []
    dropped: list[str] = []

    def label_of(action: dict) -> str:
        import json

        key = json.dumps(action, sort_keys=True)
        if key not in by_action:
            name = label_name(action, language, names)
            # Same names are fine ("Allumer" for a lamp and for a plug): a device only lists the
            # labels it is compatible with.
            by_action[key] = {"id": uuid.uuid4().hex[:12], "name": name,
                              "color": label_color(action, len(labels)), "action": action}
            labels.append(by_action[key])
        return by_action[key]["id"]

    for program in data.get("programs", []):
        program.pop("main_type", None)
        for entity in program["entities"]:
            eid = entity["entity_id"]
            entity.pop("force_permanent", None)
            entity.pop("grace_s", None)
            default = entity.pop("default", None) or {"kind": "none"}
            kind = default.get("kind", "none")
            action = None
            if kind == "mode":
                action = convert_setpoint(eid, _mode_setpoint(modes, default.get("value"), eid))
            elif kind == "setpoint":
                action = convert_setpoint(eid, default.get("value"))
            elif kind == "previous":
                previous.append(f"{program['name']}: {eid}")
            entity["default_label"] = label_of(action) if action else None
            entity["label_overrides"] = {}
        entity_ids = [e["entity_id"] for e in program["entities"]]
        for profile in program["profiles"]:
            for day in profile["days"]:
                kept = []
                for slot in day:
                    actions = slot.pop("actions", None) or {}
                    by_type = actions.get("by_type") or {}
                    resolved: dict[str, dict] = {}
                    for eid in entity_ids:
                        direct = (actions.get("by_entity") or {}).get(eid)
                        setpoint = direct if direct is not None else _mode_setpoint(
                            modes, by_type.get(eid.split(".", 1)[0]), eid)
                        if (action := convert_setpoint(eid, setpoint)) is not None:
                            resolved[eid] = action
                    if not resolved:
                        dropped.append(f"{program['name']}: {slot.get('id')}")
                        continue
                    first = next(iter(resolved.values()))
                    slot["label"] = label_of(first)
                    for entity in program["entities"]:
                        action = resolved.get(entity["entity_id"])
                        if action is not None and action != first:
                            entity["label_overrides"].setdefault(slot["label"], action)
                    kept.append(slot)
                day[:] = kept
    data["labels"] = labels
    if previous:
        _LOGGER.warning(
            "Weekly Planner 0.6: the default \"previous state\" no longer exists, "
            "these entities now have no default: %s", "; ".join(previous))
    if dropped:
        _LOGGER.warning("Weekly Planner 0.6: slots without any convertible action were removed: %s", "; ".join(dropped))
    return data


def migrate_config_v2(data: dict, active_profiles: dict[str, str] | None = None) -> dict:
    """Configuration of version 2 -> version 3: the mode becomes global (docs/adr/0001).

    1. ``mode_source`` and ``active_profile`` are dropped from every program.
    2. When every program that had a ``mode_source`` used the SAME entity, that entity becomes the global
       ``mode_selector``; otherwise it stays null and the repair issue names those programs.
    3. The FIRST profile of each program is its default profile; the other profiles are kept untouched
       and are matched to the selector options by name from now on.
    4. With a selector and no ``default_mode``, ``default_mode`` becomes the name of the active profile of
       the first program (its first profile when none is recorded). The real active profile of a program lives
    in the runtime (``active_profiles``: program id -> profile id); the ``active_profile`` kept in the
    configuration is only the fallback. Then each default profile is renamed
       to ``default_mode`` unless a profile already has that name, so the existing schedules move under
       the default option.

    Programs that had a mode source, or several profiles (so a ``select`` entity with a real choice), are
    listed in ``data["mode_migration"]`` as ``{"programs": [{"name", "mode_source"}]}``: the integration turns
    it into ONE repair issue at setup and then removes the key. Pure function.
    """
    data = deepcopy(data)
    programs = data.get("programs", [])
    data.setdefault("mode_selector", None)
    data.setdefault("default_mode", None)
    sources: list[str] = []
    active_name: str | None = None
    concerned: list[dict] = []
    for index, program in enumerate(programs):
        source = program.pop("mode_source", None)
        active_id = (active_profiles or {}).get(program["id"]) or program.pop("active_profile", None)
        program.pop("active_profile", None)
        profiles = program["profiles"]
        if index == 0:
            active_name = next((p["name"] for p in profiles if p["id"] == active_id), profiles[0]["name"])
        entity = source.get("entity_id") if isinstance(source, dict) else None
        if entity:
            sources.append(entity)
        if entity or len(profiles) > 1:
            concerned.append({"name": program["name"], "mode_source": entity})
    if sources and len(set(sources)) == 1 and not data["mode_selector"]:
        data["mode_selector"] = sources[0]
    if data["mode_selector"]:
        if not data["default_mode"] and active_name:
            data["default_mode"] = active_name
        apply_default_mode(programs, data["default_mode"])
    if concerned:
        data["mode_migration"] = {"programs": concerned}
    return data


OLD_CONDITION_OPS = ("eq", "ne", "lt", "gt")
# The option removed by #62: it becomes the ``for:`` of the converted ``eq`` conditions (spec § 5.6 "Migration").
OLD_DEBOUNCE_OPTION = "debounce_min"
OLD_DEBOUNCE_DEFAULT_MIN = 2


def _jinja_text(value: str) -> str:
    """A Jinja string literal holding ``value`` exactly (backslash, quote and line breaks escaped).

    Jinja decodes its literals with ``unicode-escape`` after turning non-ASCII characters into escapes, so only the
    backslash, the quote and the control characters need escaping here.
    """
    escaped = value.replace("\\", "\\\\").replace("'", "\\'")
    escaped = "".join(ch if ch >= " " else f"\\x{ord(ch):02x}" for ch in escaped)
    return f"'{escaped}'"


def _convert_old_condition(cond: dict, debounce_min: int) -> dict | None:
    """Home Assistant condition equivalent to an old ``{entity_id, attribute?, op, value}``, None if none."""
    entity_id, attribute = cond.get("entity_id"), cond.get("attribute")
    op, value = cond.get("op", "eq"), cond.get("value")
    if (not isinstance(entity_id, str) or op not in OLD_CONDITION_OPS
            or not isinstance(attribute, (str, type(None))) or not isinstance(value, (str, int, float))):
        return None  # bool is an int: the old schema accepted it
    target: dict[str, Any] = {"entity_id": entity_id}
    if attribute:
        target["attribute"] = attribute
    if op in ("lt", "gt"):
        try:
            threshold = float(value)
        except ValueError:
            return None
        return {"condition": "numeric_state", **target, "below" if op == "lt" else "above": threshold}
    if attribute and not isinstance(value, str):
        # The old code compared texts (str(attribute) == str(value)); HA's state condition compares the raw values.
        compare = "==" if op == "eq" else "!="
        template = (f"{{{{ (state_attr({_jinja_text(entity_id)}, {_jinja_text(attribute)}) | string) "
                    f"{compare} {_jinja_text(str(value))} }}}}")
        return {"condition": "template", "value_template": template}
    state = {"condition": "state", **target, "state": str(value)}
    if op == "ne":
        return {"condition": "not", "conditions": [state]}
    if not attribute and debounce_min > 0:
        state["for"] = {"minutes": debounce_min}
    return state


def convert_conditions(conds: list, debounce_min: int) -> tuple[list, dict]:
    """Old conditions -> Home Assistant automation conditions (spec § 5.6 "Migration", #62).

    ``eq`` without attribute becomes ``state`` (value as text) with ``for:`` = the old debounce; ``ne`` becomes ``not`` +
    ``state``; ``lt``/``gt`` become ``numeric_state`` ``below``/``above``; an attribute keeps ``state``/``numeric_state``
    with ``attribute`` and no ``for:``, except a non-text value compared with ``eq``/``ne``, which becomes a ``template``
    comparing texts. A condition already in HA format (it has ``condition``) is kept as is, so a second pass changes
    nothing. Anything else is kept unchanged: HA validation refuses it later and its slot is skipped (owner, Q3).

    Report: ``converted`` (how many), ``invalid`` (indexes kept unchanged), ``debounce_dropped`` (a converted condition
    lost the debounce). Pure function, the input is not modified.
    """
    converted: list = []
    report: dict[str, Any] = {"converted": 0, "invalid": [], "debounce_dropped": False}
    for index, cond in enumerate(conds):
        if isinstance(cond, dict) and "condition" in cond:
            converted.append(deepcopy(cond))
            continue
        new = _convert_old_condition(cond, debounce_min) if isinstance(cond, dict) else None
        if new is None:
            converted.append(deepcopy(cond))
            report["invalid"].append(index)
            continue
        converted.append(new)
        report["converted"] += 1
        if debounce_min > 0 and "for" not in new:
            report["debounce_dropped"] = True
    return converted, report


def old_debounce_min(options: Any) -> int:
    """The removed ``debounce_min`` option of the entry (minutes), its old default when absent or unusable."""
    value = options.get(OLD_DEBOUNCE_OPTION, OLD_DEBOUNCE_DEFAULT_MIN) if isinstance(options, Mapping) else None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value < 0:
        return OLD_DEBOUNCE_DEFAULT_MIN
    return int(value)


def _lists(value: Any) -> list:
    return value if isinstance(value, list) else []


def _slots(program: Any) -> list:
    """Every slot of a program, day-off days included; a malformed shape gives nothing (validation refuses it)."""
    if not isinstance(program, dict):
        return []
    slots: list = []
    for profile in _lists(program.get("profiles")):
        if not isinstance(profile, dict):
            continue
        holiday = profile.get("holiday")
        days = [*_lists(profile.get("days")), holiday.get("day") if isinstance(holiday, dict) else None]
        slots.extend(slot for day in days for slot in _lists(day))
    return slots


def convert_programs_conditions(programs: list[dict], debounce_min: int) -> tuple[list[dict], dict]:
    """Every program and slot condition list converted (:func:`convert_conditions`), with a report by program name:
    ``converted``, ``invalid`` and ``debounce_dropped`` list the names of the programs concerned (for the one-time
    Repairs notice). Pure function, the input is not modified."""
    programs = deepcopy(programs)
    names: dict[str, list[str]] = {"converted": [], "invalid": [], "debounce_dropped": []}
    for program in programs:
        seen: set[str] = set()
        for owner in [program, *_slots(program)]:
            if not isinstance(owner, dict) or not isinstance(owner.get("conditions"), list) or not owner["conditions"]:
                continue
            owner["conditions"], report = convert_conditions(owner["conditions"], debounce_min)
            seen.update(key for key in ("converted", "invalid", "debounce_dropped") if report[key])
        for key, listed in names.items():
            if key in seen:
                listed.append(program.get("name", program.get("id")))
    return programs, names


def migrate_runtime_v1(data: dict) -> dict:
    """Runtime of version 1 -> version 2: manual-change bookkeeping and Adaptive Lighting state dropped."""
    data = deepcopy(data)
    data.pop("adaptive", None)
    for rt in (data.get("entities") or {}).values():
        for key in RUNTIME_DROPPED:
            rt.pop(key, None)
        if (retry := rt.get("service_retry")) and "setpoint" in retry:
            retry["action"] = retry.pop("setpoint")
        rt.pop("suppressed", None)
        if isinstance(rt.get("target"), dict) and rt["target"].get("kind") not in ("service", "scene"):
            rt["target"] = None  # rebuilt at the next recompute
    return data
