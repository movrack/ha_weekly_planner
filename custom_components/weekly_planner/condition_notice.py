"""One-time Repairs notice: the old conditions became Home Assistant conditions (#62, spec § 5.6 "Migration").

Not named ``repairs.py`` (see ``package_notice.py``). The notice is shown once: a flag in the runtime remembers it,
so a later conversion (an old YAML file imported) does not show it again. The user dismisses it in Repairs.
"""

from __future__ import annotations

from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import issue_registry as ir

from .const import DOMAIN
from .modes import profile_slots
from .store import PlannerStore

ISSUE = "conditions_migrated"
INVALID_ISSUE = "invalid_conditions"
SHOWN = "conditions_notice_shown"  # runtime flag
WIKI_URL = "https://github.com/movrack/ha_weekly_planner/wiki/Guide-conditions"
NONE = "—"


@callback
def async_conditions_migrated(hass: HomeAssistant, store: PlannerStore, names: dict[str, list[str]] | None) -> bool:
    """Show the notice for the conversion report ``names`` (see ``convert_programs_conditions``); True when shown."""
    if not names or not any(names.values()) or store.runtime.get(SHOWN):
        return False
    ir.async_create_issue(
        hass, DOMAIN, ISSUE, is_fixable=False, is_persistent=True, severity=ir.IssueSeverity.WARNING,
        translation_key=ISSUE,
        translation_placeholders={
            key: ", ".join(dict.fromkeys(names.get(key) or [])) or NONE
            for key in ("converted", "debounce_dropped", "invalid")
        } | {"wiki": WIKI_URL},
    )
    store.runtime[SHOWN] = True
    store.save_runtime()
    return True


def _label(program: dict, slot_id: str | None) -> str:
    """``Program`` for its own list, ``Program (08:00)`` for a slot's (its start time, never its id)."""
    name = str(program.get("name") or program["id"])
    if slot_id is None:
        return name
    for profile in program.get("profiles") or ():
        for slot in profile_slots(profile):
            if slot.get("id") == slot_id:
                return f"{name} ({(slot.get('start') or {}).get('time') or '?'})"
    return name


@callback
def async_invalid_conditions(hass: HomeAssistant, programs: list[dict], invalid: set[tuple[str, str | None]]) -> list[str]:
    """Keep the Repairs issue ``invalid_conditions`` in step with the lists Home Assistant refuses (spec § 5.6):
    shown with the programs and schedules concerned, replaced when the set changes, cleared when all are fixed.
    Returns the names listed."""
    names = []
    for program in programs:
        found = sorted({slot_id for pid, slot_id in invalid if pid == program["id"]}, key=lambda s: (s is not None, s or ""))
        names += [_label(program, slot_id) for slot_id in found]
    if not names:
        ir.async_delete_issue(hass, DOMAIN, INVALID_ISSUE)
        return names
    ir.async_create_issue(
        hass, DOMAIN, INVALID_ISSUE, is_fixable=False, is_persistent=False, severity=ir.IssueSeverity.WARNING,
        translation_key=INVALID_ISSUE, translation_placeholders={"lists": ", ".join(names)},
    )
    return names
