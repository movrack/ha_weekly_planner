"""Persistence: configuration (programs, modes), runtime state and decision journal.

Three versioned stores (spec § 8). The configuration store refuses to start from scratch
when a file existed but could not be read, so a corrupt file never silently wipes the
user's programs.
"""

from __future__ import annotations

import inspect
import logging
import shutil
import uuid
from collections.abc import Callable, Mapping
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store
from homeassistant.helpers.translation import async_get_translations
from homeassistant.util import dt as dt_util

from .const import DOMAIN, STORAGE_MINOR_VERSION, STORAGE_VERSION
from .decisions import RUNTIME_KEY as DECISIONS_KEY
from .migration import (
    convert_programs_conditions,
    migrate_config_v1,
    migrate_config_v2,
    migrate_runtime_v1,
    old_debounce_min,
)
from .priorities import renumber_all

_LOGGER = logging.getLogger(__name__)

JOURNAL_DAYS = 14
HA_CONDITIONS_MINOR = 5  # first minor version whose conditions are Home Assistant conditions (#62)

def new_id() -> str:
    return uuid.uuid4().hex[:12]


def empty_config() -> dict[str, Any]:
    """Fresh configuration."""
    return {"vacation": False, "mode_selector": None, "default_mode": None, "holiday_entity": None,
            "holiday_invert": False, "published_schedules": {}, "labels": [], "programs": []}


class ConfigStoreError(Exception):
    """The configuration file exists but cannot be used."""


class _VersionedStore(Store):
    """Store that migrates older versions (docs/SPEC.md § 8.1), keeping a copy of the old file."""

    def __init__(self, *args: Any, migrate: Callable[[dict], dict] | None = None, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self._migrate = migrate
        self.old_major = 0  # major version of the file being migrated
        self.active_profiles: dict[str, str] = {}  # runtime: program id -> active profile id (migration 2 -> 3)
        self.debounce_min = 0  # the removed option, ``for:`` of the converted conditions (minor 5, #62)
        self.conditions_report: dict[str, list[str]] | None = None  # programs concerned by that conversion

    async def _async_migrate_func(self, old_major: int, old_minor: int, old_data: dict) -> dict:
        if old_major == self.version and old_minor > self.minor_version and self.key == DOMAIN:
            # Written by a newer Weekly Planner (for example 3.2 adds the day off, issue #54): this version
            # would drop what it does not know at its next save. Refuse it: read-only, nothing is lost.
            raise ConfigStoreError(
                f"{self.key} was saved by a newer version ({old_major}.{old_minor} > "
                f"{self.version}.{self.minor_version}); restore the backup or update Weekly Planner")
        _LOGGER.info("Migrating %s from %s.%s", self.key, old_major, old_minor)
        older = old_major < self.version
        if self.key == DOMAIN and not older and old_minor < HA_CONDITIONS_MINOR:
            await self._async_backup(f"v{old_major}.{old_minor}")  # the conditions change format (#62)
        data = await self._migrate_data(old_major, old_data)
        if self.key == DOMAIN:
            data.setdefault("published_schedules", {})  # minor 4: publication is opt-in (#95)
            if (older or old_minor < 3) and isinstance(data.get("programs"), list):
                renumber_all(data["programs"])  # minor 3: priorities become ranks, order kept (#60)
            if (older or old_minor < HA_CONDITIONS_MINOR) and isinstance(data.get("programs"), list):
                # minor 5: old conditions become HA conditions; an unconvertible one is kept, invalid (#62, Q3)
                data["programs"], self.conditions_report = convert_programs_conditions(
                    data["programs"], self.debounce_min)
        return data

    async def _async_backup(self, version: str) -> None:
        """Copy the file about to be migrated next to it (``<name>.<version>-backup-<UTC stamp>``)."""
        path = Path(self.path)
        stamp = dt_util.utcnow().strftime("%Y%m%d%H%M%S")
        if await self.hass.async_add_executor_job(path.exists):
            await self.hass.async_add_executor_job(
                shutil.copy2, path, path.with_name(f"{path.name}.{version}-backup-{stamp}"))

    async def _migrate_data(self, old_major: int, old_data: dict) -> dict:
        if old_major < self.version and self._migrate is not None:
            await self._async_backup(f"v{old_major}")
            self.old_major = old_major
            result = self._migrate(old_data)
            return await result if inspect.isawaitable(result) else result
        return old_data


class PlannerStore:
    """Configuration, runtime and journal stores."""

    def __init__(self, hass: HomeAssistant, options: Mapping[str, Any] | None = None) -> None:
        """``options``: those of the config entry; its old ``debounce_min`` is read by the migration to minor 5."""
        self.hass = hass
        self._config = _VersionedStore(hass, STORAGE_VERSION, DOMAIN,
                                       minor_version=STORAGE_MINOR_VERSION, atomic_writes=True,
                                       migrate=self._migrate_config)
        self._config.debounce_min = old_debounce_min(options or {})
        self._runtime = _VersionedStore(hass, 2, f"{DOMAIN}.runtime", atomic_writes=True,
                                        migrate=migrate_runtime_v1)
        self._journal = _VersionedStore(hass, 1, f"{DOMAIN}.journal", atomic_writes=True)
        self.config: dict[str, Any] = empty_config()
        self.runtime: dict[str, Any] = {"entities": {}, "programs": {}}
        self.journal: list[dict[str, Any]] = []
        self.read_only = False
        self.on_config_saved: Callable[[], None] | None = None  # YAML mirror (yaml_file.py)

    async def _migrate_config(self, data: dict) -> dict:
        """Version 1 -> 2 (label names of other actions taken from the translated service names), then 2 -> 3."""
        if self._config.old_major >= 2:
            return migrate_config_v2(data, self._config.active_profiles)
        language = self.hass.config.language
        try:
            texts = await async_get_translations(self.hass, language, "services")
        except Exception:  # noqa: BLE001 - names are a nicety, the ids are a fine fallback
            texts = {}
        names = {
            f"{key.split('.')[1]}.{key.split('.')[3]}": value
            for key, value in texts.items()
            if key.startswith("component.") and key.count(".") == 4 and key.endswith(".name")
        }
        return migrate_config_v2(migrate_config_v1(data, language, names), self._config.active_profiles)

    @property
    def _config_path(self) -> Path:
        return Path(self.hass.config.path(".storage", DOMAIN))

    async def async_load(self) -> None:
        existed = await self.hass.async_add_executor_job(self._config_path.exists)
        # The runtime is read first: the configuration migration needs the real active profiles.
        self.runtime = await self._runtime.async_load() or self.runtime
        # #62: no condition value is kept any more (HA reads them); the decisions of the day replace them.
        self.runtime.pop("conditions", None)
        self.runtime.setdefault(DECISIONS_KEY, {})
        self._config.active_profiles = {
            pid: rt["active_profile"] for pid, rt in (self.runtime.get("programs") or {}).items()
            if rt.get("active_profile")}
        try:
            data = await self._config.async_load()
        except Exception as err:
            self.read_only = True
            raise ConfigStoreError(str(err)) from err
        if data is None and existed:
            # Home Assistant renamed a corrupt file aside: never start from scratch silently.
            self.read_only = True
            raise ConfigStoreError("configuration file unreadable")
        self.config = data if data is not None else empty_config()
        self.journal = (await self._journal.async_load() or {}).get("segments", [])

    @property
    def conditions_report(self) -> dict[str, list[str]] | None:
        """Programs whose conditions the load converted (minor 5, #62), None when no conversion ran."""
        return self._config.conditions_report

    def save_config(self, *, mirror: bool = True) -> None:
        """Persist the configuration; ``mirror=False`` skips the YAML file (it was just imported)."""
        if self.read_only:
            raise ConfigStoreError("configuration is read-only")
        self._config.async_delay_save(lambda: self.config, 1)
        if mirror and self.on_config_saved is not None:
            self.on_config_saved()

    async def async_flush_config(self) -> None:
        """Write the configuration to disk now (a delayed save would be lost by a reload of the entry)."""
        await self._config.async_save(self.config)

    async def async_flush_runtime(self) -> None:
        """Write the runtime now (native schedule revisions are reserved before a reload, #95)."""
        await self._runtime.async_save(self.runtime)

    def save_runtime(self) -> None:
        self._runtime.async_delay_save(lambda: self.runtime, 1)

    def record_segment(self, entry: dict[str, Any]) -> None:
        """Append a decided segment to the journal (keeps 14 days)."""
        limit = (dt_util.utcnow() - timedelta(days=JOURNAL_DAYS)).isoformat()
        self.journal = [e for e in self.journal if e.get("at", "") >= limit]
        self.journal.append(entry)
        self._journal.async_delay_save(lambda: {"segments": self.journal}, 5)

    async def async_remove(self) -> None:
        for store in (self._config, self._runtime, self._journal):
            await store.async_remove()

    # -- helpers -----------------------------------------------------------------

    @property
    def programs(self) -> list[dict]:
        return self.config["programs"]

    def program(self, program_id: str) -> dict | None:
        return next((p for p in self.programs if p["id"] == program_id), None)

    def entity_runtime(self, entity_id: str) -> dict[str, Any]:
        return self.runtime["entities"].setdefault(entity_id, {})

    @staticmethod
    def parse(value: str | None) -> datetime | None:
        return dt_util.parse_datetime(value) if value else None
