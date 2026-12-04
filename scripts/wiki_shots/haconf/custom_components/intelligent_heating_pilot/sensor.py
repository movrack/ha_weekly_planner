from homeassistant.components.sensor import SensorEntity


async def async_setup_entry(hass, entry, add):
    sensor = SensorEntity()
    sensor._attr_name = entry.title
    sensor._attr_unique_id = entry.entry_id
    sensor._attr_native_value = "prêt"
    add([sensor])
