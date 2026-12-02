"""Program and slot conditions run by Home Assistant's own condition checkers (spec § 5.6, #62).

A list of automation conditions is validated on a deep copy (the raw YAML stays what is stored), then turned
into one HA checker per condition, so the first false condition gives the reason. Unavailable or unknown
entities follow HA's rules (false); a condition HA cannot evaluate (removed entity, state that is not a number,
a checker that fails…) counts as false with the reason kind ``invalid``. A warning is logged at most once per list, condition and local
day. Duration is only HA's ``for:``. Nothing is remembered between two evaluations.
"""

from __future__ import annotations

import hashlib
import json
import logging
from collections.abc import Callable, Iterable, Mapping
from contextvars import copy_context
from copy import deepcopy
from datetime import date, timedelta
from typing import Any

import voluptuous as vol
from homeassistant.core import CALLBACK_TYPE, HomeAssistant
from homeassistant.exceptions import ConditionError, HomeAssistantError
from homeassistant.helpers import condition as ha_condition
from homeassistant.helpers import trace
from homeassistant.util import dt as dt_util

from .validation import HA_CONDITIONS, InvalidCondition, async_validate_conditions, condition_lists

_LOGGER = logging.getLogger(__name__)

UNAVAILABLE = ("unavailable", "unknown")
_JSON_TYPES = (str, int, float, bool, type(None))

Reason = dict[str, Any]  # {kind: "false" | "invalid", index, type, entity_id?, detail?}, JSON-safe


def _json_safe(value: Any) -> Any:
    if isinstance(value, (list, tuple)):
        return [_json_safe(item) for item in value]
    return value if isinstance(value, _JSON_TYPES) else str(value)


def _walk(config: Any, parts: list[str]) -> Any:
    """The validated sub-configuration a trace path points to (``conditions/0/entity_id/1``), or None."""
    for part in parts:
        if isinstance(config, list) and part.isdigit() and int(part) < len(config):
            config = config[int(part)]
        elif isinstance(config, dict) and part in config:
            config = config[part]
        else:
            return None
    return config


def _longest_for(config: Any) -> timedelta:
    """Longest ``for:`` written in a condition tree (a template duration is unknown and not counted)."""
    if isinstance(config, list):
        return max((_longest_for(item) for item in config), default=timedelta(0))
    if not isinstance(config, dict):
        return timedelta(0)
    own = config.get("for") if isinstance(config.get("for"), timedelta) else timedelta(0)
    return max(own, _longest_for(config.get("conditions")))


def list_hash(conditions: list) -> str:
    """Stable fingerprint of a raw condition list: same content, same checker."""
    text = json.dumps(conditions, sort_keys=True, default=str, separators=(",", ":"))
    return hashlib.sha1(text.encode(), usedforsecurity=False).hexdigest()


def values_check(values: Mapping[str, bool]) -> Callable[[list], bool]:
    """A check over values read beforehand (list hash -> truth now): an empty list holds, a list not evaluated
    (not compiled yet, unknown) does not."""
    return lambda conditions: not conditions or values.get(list_hash(conditions)) is True


class CompiledList:
    """The HA checkers of one condition list. Call ``async_unload`` when the list is edited or removed."""

    def __init__(self, hass: HomeAssistant, name: str, raw: list, configs: list, checkers: list,
                 error: Reason | None = None) -> None:
        self.hass = hass
        self.name = name
        self.raw = raw  # deep copy of the stored YAML
        self._configs = configs
        self._checkers = checkers
        self._error = error  # set when HA refused the list: every evaluation is false, kind "invalid"
        self._warned: dict[int, date] = {}
        self.unloaded = False
        entities: set[str] = set()
        for config in configs:
            entities |= ha_condition.async_extract_entities(config)
        # Cited entities; entities read by a template, zone, label or device target are not found (known limit).
        self.entities: frozenset[str] = frozenset(entities)
        self.max_for: timedelta = _longest_for(configs)

    @property
    def valid(self) -> bool:
        return self._error is None

    @property
    def needs_polling(self) -> bool:
        """The result can change with no entity change (time, sun, template, ``for:`` elapsing)."""
        return any(checker.needs_polling for checker in self._checkers)

    async def async_track_changes(self, action: Callable[[], None]) -> CALLBACK_TYPE:
        """Call ``action`` when the result may have changed; returns the callback that stops tracking."""
        unsubs = [await checker.async_track_changes(action) for checker in self._checkers]

        def unsubscribe() -> None:
            for unsub in unsubs:
                unsub()

        return unsubscribe

    def async_unload(self) -> None:
        """Release HA's resources (listeners, history priming); HA's checkers accept a second call."""
        self.unloaded = True
        for checker in self._checkers:
            checker.async_unload()

    def evaluate(self) -> tuple[bool, Reason | None]:
        """True when every condition is true; otherwise False and the reason of the first one that is not.

        Runs in a copied context: HA's trace helpers reset context variables, and the caller's own trace (an
        automation that called a service, say) must not be touched.
        """
        if self._error is not None:
            self._warn_once(self._error.get("index") or 0, self._error.get("detail"))
            return False, dict(self._error)
        return copy_context().run(self._evaluate)

    def _evaluate(self) -> tuple[bool, Reason | None]:
        for index, checker in enumerate(self._checkers):
            trace.trace_clear()
            with trace.trace_path(["condition", str(index)]):
                try:
                    result = checker.async_check()
                    error: Exception | None = None
                except ConditionError as err:
                    result, error = False, err
                except Exception as err:  # noqa: BLE001 - any checker (custom integration): false, never stops the engine
                    result, error = False, err
            if result is not False and error is None:
                continue
            reason = self._reason(index, error)
            if error is not None:
                self._warn_once(index, str(error))
            elif (reason.get("detail") or {}).get("state") in UNAVAILABLE:
                self._warn_once(index, f"{reason.get('entity_id')} is {reason['detail']['state']}")
            return False, reason
        return True, None

    def _reason(self, index: int, error: Exception | None) -> Reason:
        """The first false condition as plain data, with what HA's trace says it compared."""
        config = self._configs[index]
        reason: Reason = {"kind": "invalid" if error is not None else "false", "index": index,
                          "type": config.get("condition") if isinstance(config, dict) else None}
        path, detail = self._trace_detail()
        entity_id = _walk(config, path) if "entity_id" in path else None
        if entity_id is None and isinstance(config, dict) and len(config.get("entity_id") or ()) == 1:
            entity_id = config["entity_id"][0]
        if isinstance(entity_id, str):
            reason["entity_id"] = entity_id
        if error is not None:
            reason["detail"] = {"error": str(error)}
        elif detail:
            reason["detail"] = detail
        return reason

    @staticmethod
    def _trace_detail() -> tuple[list[str], dict]:
        """Deepest element of the trace of the condition just checked that says what was compared (semi-internal
        HA API, pinned by tests)."""
        found: tuple[list[str], dict] = ([], {})
        for path, elements in (trace.trace_get(clear=False) or {}).items():
            parts = path.split("/")[2:]  # drop "condition/<index>": the trace holds only this condition
            result = elements[-1].as_dict().get("result") or {}
            detail = {key: _json_safe(value) for key, value in result.items()
                      if key != "result" and value not in (None, [], {})}
            if detail and len(parts) >= len(found[0]):
                found = (parts, detail)
        return found

    def _warn_once(self, index: int, text: Any) -> None:
        today = dt_util.now().date()
        if self._warned.get(index) == today:
            return
        self._warned[index] = today
        _LOGGER.warning("Condition %s of %s cannot be checked, counted as false: %s", index + 1, self.name, text)


async def async_compile(hass: HomeAssistant, raw_list: list, name: str) -> CompiledList:
    """Validate ``raw_list`` (deep copy; shape rules, ``cv.CONDITIONS_SCHEMA``, HA validation) and build one HA
    checker per condition. Raises ``vol.Invalid`` (shape code) or ``InvalidCondition`` (HA refused it)."""
    raw = deepcopy(raw_list) if raw_list else []
    HA_CONDITIONS(raw)
    configs = await async_validate_conditions(hass, raw)
    # A checker built before a failing one is unloaded by HA when it is garbage collected.
    checkers = [await ha_condition.async_from_config(hass, config) for config in configs]
    return CompiledList(hass, name, raw, configs, checkers)


async def async_compile_or_invalid(hass: HomeAssistant, raw_list: list, name: str) -> CompiledList:
    """``async_compile``, or a list that is always false with the reason ``invalid`` (a stored list is never
    refused: it may have become invalid since it was saved, spec § 5.6)."""
    try:
        return await async_compile(hass, raw_list, name)
    except vol.Invalid as err:
        error: Reason = {"kind": "invalid", "index": None, "type": None, "detail": {"error": str(err.msg)}}
    except InvalidCondition as err:
        error = {"kind": "invalid", "index": err.index, "type": err.kind, "detail": {"error": err.message}}
    except HomeAssistantError as err:  # a checker that cannot be built (template of ``enabled:``…)
        error = {"kind": "invalid", "index": None, "type": None, "detail": {"error": str(err)}}
    return CompiledList(hass, name, deepcopy(raw_list) if raw_list else [], [], [], error)


Key = tuple[str, str | None, str]  # (program id, slot id or None for the program's own list, list hash)


class ConditionRegistry:
    """One compiled list per (program, slot, content); a list that changes or disappears is unloaded."""

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        self._lists: dict[Key, CompiledList] = {}

    async def async_sync(self, programs: Iterable[dict], *, recompile: bool = False) -> None:
        """Compile the lists not seen yet and unload those no program holds anymore. ``recompile`` rebuilds every
        list (an entity or device was removed: a list valid before may be invalid now)."""
        wanted: dict[Key, tuple[str, list]] = {}
        for program in programs:
            for slot_id, raw in condition_lists(program):
                name = f"{program.get('name') or program['id']}" + (f" / {slot_id}" if slot_id else "")
                wanted[(program["id"], slot_id, list_hash(raw))] = (name, raw)
        for key in [key for key in self._lists if key not in wanted or recompile]:
            self._lists.pop(key).async_unload()
        for key, (name, raw) in wanted.items():
            if key not in self._lists:
                self._lists[key] = await async_compile_or_invalid(self.hass, raw, name)

    def get(self, program_id: str, slot_id: str | None, raw: list) -> CompiledList | None:
        """The compiled list of this content, or None when it is empty or not synced yet."""
        return self._lists.get((program_id, slot_id, list_hash(raw))) if raw else None

    def invalid(self) -> set[tuple[str, str | None]]:
        """(program id, slot id or None) of every list Home Assistant refuses."""
        return {(pid, slot_id) for (pid, slot_id, _hash), item in self._lists.items() if not item.valid}

    def lists(self) -> list[CompiledList]:
        return list(self._lists.values())

    def async_unload(self) -> None:
        for compiled in self._lists.values():
            compiled.async_unload()
        self._lists.clear()
