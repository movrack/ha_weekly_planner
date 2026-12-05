"""Decision of the day of conditional slots (spec § 5.6 "Décision du jour", #62).

A slot with conditions reads them once, when its start really applies: true, the occurrence starts and runs to its
end; false (or invalid), the occurrence is skipped. The decision is keyed by (program id, slot id, local date of the
occurrence start), one for every device, and kept in the runtime (``runtime["condition_decisions"]``), stored as JSON:
``{date: {program: {slot: {"outcome", "at", "reason"?}}}}``. Pure module, no Home Assistant import.
"""

from __future__ import annotations

from copy import deepcopy
from datetime import date, datetime, timedelta
from typing import Any, Literal, NamedTuple

RUNTIME_KEY = "condition_decisions"
OUTCOMES = ("started", "skipped")
REASON_KINDS = ("false", "invalid")
PURGE_AFTER_DAYS = 2  # a decision older than this is dropped (a slot crossing midnight still needs yesterday's)

Outcome = Literal["started", "skipped"]


class DecisionKey(NamedTuple):
    """Identity of one occurrence: program, slot and local date of its start."""

    program: str
    slot: str
    day: date


def key(program: str, slot: str, day: date) -> DecisionKey:
    return DecisionKey(program, slot, day)


def reason(kind: str, index: int, condition_type: str, entity_id: str | None = None,
           detail: Any = None) -> dict[str, Any]:
    """JSON-safe reason of a skip: the first false (``"false"``) or invalid (``"invalid"``) condition of the list."""
    if kind not in REASON_KINDS:
        raise ValueError(f"unknown reason kind: {kind}")
    result: dict[str, Any] = {"kind": kind, "index": int(index), "type": str(condition_type)}
    if entity_id is not None:
        result["entity_id"] = str(entity_id)
    if detail is not None:
        result["detail"] = str(detail)
    return result


def _day(text: str) -> date | None:
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


class DecisionBook:
    """Read and write the decisions of ``runtime["condition_decisions"]`` in place."""

    def __init__(self, runtime: dict) -> None:
        self._days: dict[str, dict[str, dict[str, dict]]] = runtime.setdefault(RUNTIME_KEY, {})

    def get(self, k: DecisionKey) -> dict | None:
        """Copy of the decision of the occurrence, None when it is not decided yet."""
        record = self._days.get(k.day.isoformat(), {}).get(k.program, {}).get(k.slot)
        return deepcopy(record) if record is not None else None

    def outcome(self, k: DecisionKey) -> str | None:
        """``"started"``, ``"skipped"`` or None (not decided): the read of every lookup, without copying."""
        record = self._days.get(k.day.isoformat(), {}).get(k.program, {}).get(k.slot)
        return record.get("outcome") if record is not None else None

    def record(self, k: DecisionKey, outcome: Outcome, at: datetime, why: dict | None = None) -> dict:
        """Record the decision unless one exists (a decision is never overwritten); return the one that holds."""
        if outcome not in OUTCOMES:
            raise ValueError(f"unknown outcome: {outcome}")
        if (existing := self.get(k)) is not None:
            return existing
        entry: dict[str, Any] = {"outcome": outcome, "at": at.isoformat()}
        if why is not None:
            entry["reason"] = deepcopy(why)
        self._days.setdefault(k.day.isoformat(), {}).setdefault(k.program, {})[k.slot] = entry
        return deepcopy(entry)

    def inherit(self, source: DecisionKey, target: DecisionKey) -> bool:
        """A cut or split piece takes the decision of its origin; False when there is none or the piece has one."""
        decision = self.get(source)
        if decision is None or self.get(target) is not None:
            return False
        self._days.setdefault(target.day.isoformat(), {}).setdefault(target.program, {})[target.slot] = decision
        return True

    def decided_days(self, program: str) -> list[date]:
        """Local dates that hold a decision of the program."""
        return sorted(day for text, programs in self._days.items()
                      if program in programs and (day := _day(text)) is not None)

    def decided_slots(self, program: str, day: date) -> frozenset[str]:
        return frozenset(self._days.get(day.isoformat(), {}).get(program, {}))

    def purge(self, today: date) -> None:
        """Drop the decisions of days more than ``PURGE_AFTER_DAYS`` before ``today`` (and unreadable days)."""
        oldest = today - timedelta(days=PURGE_AFTER_DAYS)
        for text in list(self._days):
            if (day := _day(text)) is None or day < oldest:
                del self._days[text]

    def skipped_keys(self) -> frozenset[DecisionKey]:
        """Every occurrence decided ``skipped``."""
        return frozenset(
            DecisionKey(program, slot, day)
            for text, programs in self._days.items()
            if (day := _day(text)) is not None
            for program, slots in programs.items()
            for slot, record in slots.items()
            if record.get("outcome") == "skipped"
        )


class Piece(NamedTuple):
    """One placed occurrence of a slot: its id and its UTC start and end (None for a one-shot)."""

    slot: str
    start: datetime
    end: datetime | None


def inherit_after_edit(book: DecisionBook, program: str, day: date, old: list[Piece], new: list[Piece],
                       tz: Any) -> int:
    """A new slot id whose occurrence starts inside a decided occurrence of the stored version takes its decision.

    ``old`` and ``new``: the occurrences of the program's day before and after the edit. A slot id that exists in
    ``old`` keeps its own decision (a moved slot keeps its id, so its key follows), a decided piece is never replaced.
    Returns how many pieces inherited.
    """
    old_ids = {piece.slot for piece in old}
    origins = [piece for piece in old if book.outcome(key(program, piece.slot, day)) is not None]
    inherited = 0
    for piece in new:
        if piece.slot in old_ids:
            continue
        for origin in origins:
            inside = origin.start <= piece.start < origin.end if origin.end is not None else piece.start == origin.start
            if inside and book.inherit(key(program, origin.slot, day),
                                        key(program, piece.slot, piece.start.astimezone(tz).date())):
                inherited += 1
                break
    return inherited
