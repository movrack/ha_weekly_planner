"""One-time Repairs notice: the old conditions became Home Assistant conditions (#62, spec § 5.6 "Migration").

Not named ``repairs.py`` (see ``package_notice.py``). The notice is shown once: a flag in the runtime remembers it,
so a later conversion (an old YAML file imported) does not show it again. The user dismisses it in Repairs.
"""

from __future__ import annotations

from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import issue_registry as ir

from .const import DOMAIN
from .store import PlannerStore

ISSUE = "conditions_migrated"
SHOWN = "conditions_notice_shown"  # runtime flag
WIKI_URL = "https://github.com/movrack/ha_weekly_planner/wiki"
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
