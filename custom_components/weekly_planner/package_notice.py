"""Repairs notices of the native schedule package (#95).

Not named ``repairs.py``: Home Assistant loads such a module as a repairs platform and requires a
fix flow, while these notices only explain what to do. ``configuration.yaml`` is never edited.
"""

from __future__ import annotations

import logging
from pathlib import Path

from homeassistant import config as conf_util
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import issue_registry as ir

from .const import DOMAIN

_LOGGER = logging.getLogger(__name__)

PACKAGES_ISSUE = "schedule_packages_missing"
FOREIGN_ISSUE = "schedule_package_foreign"
PACKAGE_NAME = "weekly_planner_schedules"
PACKAGES_LINE = "packages: !include_dir_named packages"


async def async_packages_enabled(hass: HomeAssistant) -> bool | None:
    """Does the loaded configuration include our package? None when the configuration cannot be read."""
    try:
        config = await conf_util.async_hass_config_yaml(hass)
    except (HomeAssistantError, OSError) as err:
        _LOGGER.warning("Home Assistant configuration unreadable, packages not checked: %s", err)
        return None
    core = config.get("homeassistant") or {}
    packages = core.get("packages") if isinstance(core, dict) else None
    return isinstance(packages, dict) and PACKAGE_NAME in packages


@callback
def async_packages(hass: HomeAssistant, path: Path, missing: bool | None) -> None:
    """Show the one line to add when HA packages do not load our file (``missing``); None: unknown, unchanged."""
    if missing:
        ir.async_create_issue(
            hass, DOMAIN, PACKAGES_ISSUE, is_fixable=False, severity=ir.IssueSeverity.WARNING,
            translation_key=PACKAGES_ISSUE,
            translation_placeholders={"path": str(path), "line": PACKAGES_LINE},
        )
    elif missing is False:
        ir.async_delete_issue(hass, DOMAIN, PACKAGES_ISSUE)


@callback
def async_foreign(hass: HomeAssistant, path: Path, foreign: bool) -> None:
    """A file Weekly Planner did not write (or a link) occupies the package path: it is left alone."""
    if foreign:
        ir.async_create_issue(
            hass, DOMAIN, FOREIGN_ISSUE, is_fixable=False, severity=ir.IssueSeverity.ERROR,
            translation_key=FOREIGN_ISSUE, translation_placeholders={"path": str(path)},
        )
    else:
        ir.async_delete_issue(hass, DOMAIN, FOREIGN_ISSUE)
