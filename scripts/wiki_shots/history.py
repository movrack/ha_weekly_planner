"""Fictional measurements of the two last days, written into the recorder of the throwaway instance.

The charts of the wiki need a past; a freshly started instance has none.
"""

from __future__ import annotations

import datetime as dt
import json
import sqlite3
import time
import zoneinfo
from itertools import pairwise
from pathlib import Path

ZONE = zoneinfo.ZoneInfo("Europe/Brussels")
ROOM = "sensor.temperature_du_salon"
THERMOSTAT = "climate.thermostat_du_salon"
WINDOW = "binary_sensor.fenetre_du_salon"
CURVE = [(0, 17.4), (6.5, 17.0), (7, 18.2), (7.6, 19.4), (8.5, 20.1), (10, 19.0), (10.3, 18.9),
         (10.75, 17.2), (12, 17.9), (15, 17.6), (17, 17.3), (18.5, 19.8), (22, 20.0), (24, 18.0)]


def temperature(hour: float) -> float:
    for (a, low), (b, high) in pairwise(CURVE):
        if a <= hour <= b:
            return round(low + (high - low) * (hour - a) / (b - a), 1)
    return 18.0


def target(hour: float) -> int:
    return 20 if 6.5 <= hour < 8.5 or 17 <= hour < 22 else 17


def points() -> dict[str, list[tuple[float, str, dict]]]:
    today = dt.datetime.now(ZONE).date()
    series: dict[str, list] = {ROOM: [], THERMOSTAT: [], WINDOW: []}
    for back in (2, 1, 0):
        day = today - dt.timedelta(days=back)

        def stamp(hour: float, day: dt.date = day) -> float:
            return (dt.datetime.combine(day, dt.time(), ZONE) + dt.timedelta(hours=hour)).timestamp()

        for quarter in range(96):
            hour = quarter / 4
            value, wanted = temperature(hour), target(hour)
            series[ROOM].append((stamp(hour) + 1, str(value), {}))
            series[THERMOSTAT].append((stamp(hour) + 1, "heat", {
                "temperature": wanted, "current_temperature": value,
                "hvac_action": "heating" if value < wanted - 0.2 else "idle"}))
        for hour, state in ((0, "off"), (10.25, "on"), (10.75, "off"), (14, "on"), (14.2, "off")):
            series[WINDOW].append((stamp(hour) + 2, state, {}))
    return series


def inject(config: Path, timeout: float = 60) -> None:
    """Add the points older than the first real state of each entity (waits for the recorder)."""
    database = sqlite3.connect(config / "home-assistant_v2.db", timeout=30)
    deadline = time.monotonic() + timeout
    try:
        for entity, values in points().items():
            while True:
                found = database.execute(
                    "select m.metadata_id, min(s.last_updated_ts), a.shared_attrs from states_meta m "
                    "join states s using(metadata_id) join state_attributes a using(attributes_id) "
                    "where m.entity_id=?", (entity,)).fetchone()
                if found[0] is not None:
                    break
                if time.monotonic() > deadline:
                    raise RuntimeError(f"no recorded state yet for {entity}")
                time.sleep(1)
            metadata, first, attributes = found
            for stamp, state, change in values:
                if stamp >= first:
                    continue
                row = database.execute(
                    "insert into state_attributes(hash, shared_attrs) values(0, ?)",
                    (json.dumps({**json.loads(attributes), **change}),)).lastrowid
                database.execute(
                    "insert into states(metadata_id, state, attributes_id, last_updated_ts, origin_idx) "
                    "values(?,?,?,?,0)", (metadata, state, row, stamp))
        database.commit()
    finally:
        database.close()
