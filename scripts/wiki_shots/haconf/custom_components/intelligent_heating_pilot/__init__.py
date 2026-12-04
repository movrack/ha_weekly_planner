"""Stand-in for Intelligent Heating Pilot in the throwaway instance of the wiki screenshots: always 45 minutes ahead."""

from datetime import timedelta

from homeassistant.core import SupportsResponse
from homeassistant.util import dt as dt_util

DOMAIN = "intelligent_heating_pilot"
SERVICE = "calculate_anticipated_start_time"


async def async_setup_entry(hass, entry):
    async def calculate(call):
        target = call.data["target_time"]
        if isinstance(target, str):
            target = dt_util.parse_datetime(target)
        return {"anticipated_start_time": (target - timedelta(minutes=45)).isoformat(), "confidence_level": 0.8}

    hass.services.async_register(DOMAIN, SERVICE, calculate, supports_response=SupportsResponse.ONLY)
    await hass.config_entries.async_forward_entry_setups(entry, ["sensor"])
    return True


async def async_unload_entry(hass, entry):
    hass.services.async_remove(DOMAIN, SERVICE)
    return await hass.config_entries.async_unload_platforms(entry, ["sensor"])
