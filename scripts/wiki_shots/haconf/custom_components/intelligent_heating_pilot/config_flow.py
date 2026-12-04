import voluptuous as vol
from homeassistant import config_entries


class Flow(config_entries.ConfigFlow, domain="intelligent_heating_pilot"):
    VERSION = 1

    async def async_step_user(self, user_input=None):
        if user_input:
            return self.async_create_entry(title=user_input["name"], data=user_input)
        return self.async_show_form(step_id="user", data_schema=vol.Schema(
            {vol.Required("name"): str, vol.Required("vtherm_entity_id"): str}))
