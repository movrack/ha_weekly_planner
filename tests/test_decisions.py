"""Decision of the day of conditional slots (spec § 5.6, #62): decisions.py."""

from __future__ import annotations

import json
from datetime import UTC, date, datetime

import pytest

from custom_components.weekly_planner.decisions import (
    DecisionBook,
    Piece,
    inherit_after_edit,
    key,
    reason,
)

DAY = date(2026, 12, 1)
AT = datetime(2026, 12, 1, 6, 30, tzinfo=UTC)


def test_a_decision_is_found_by_program_slot_and_local_date():
    runtime: dict = {}
    book = DecisionBook(runtime)
    book.record(key("heat", "morning", DAY), "started", AT)

    assert book.get(key("heat", "morning", DAY)) == {"outcome": "started", "at": "2026-12-01T06:30:00+00:00"}
    assert book.get(key("heat", "morning", date(2026, 12, 2))) is None
    assert book.get(key("heat", "evening", DAY)) is None
    assert book.get(key("covers", "morning", DAY)) is None
    assert runtime == {"condition_decisions": {"2026-12-01": {"heat": {"morning": {
        "outcome": "started", "at": "2026-12-01T06:30:00+00:00"}}}}}


@pytest.mark.parametrize(("recorded", "expected"), [("started", "started"), ("skipped", "skipped"), (None, None)])
def test_the_outcome_of_an_occurrence_is_read_without_its_record(recorded, expected):
    book = DecisionBook({})
    if recorded is not None:
        book.record(key("heat", "morning", DAY), recorded, AT)

    assert book.outcome(key("heat", "morning", DAY)) == expected


def test_a_decision_is_never_overwritten():
    book = DecisionBook({})
    why = reason("false", 0, "state", "binary_sensor.window")
    first = book.record(key("heat", "morning", DAY), "skipped", AT, why)
    again = book.record(key("heat", "morning", DAY), "started", datetime(2026, 12, 1, 7, 0, tzinfo=UTC))

    expected = {"outcome": "skipped", "at": "2026-12-01T06:30:00+00:00",
                "reason": {"kind": "false", "index": 0, "type": "state", "entity_id": "binary_sensor.window"}}
    assert first == expected
    assert again == expected
    assert book.get(key("heat", "morning", DAY)) == expected


def test_a_returned_decision_is_a_copy_that_cannot_change_the_book():
    book = DecisionBook({})
    book.record(key("heat", "morning", DAY), "skipped", AT, reason("invalid", 1, "device"))
    book.get(key("heat", "morning", DAY))["reason"]["kind"] = "false"

    assert book.get(key("heat", "morning", DAY))["reason"]["kind"] == "invalid"


def test_an_unknown_outcome_is_refused():
    book = DecisionBook({})
    with pytest.raises(ValueError, match="unknown outcome"):
        book.record(key("heat", "morning", DAY), "maybe", AT)
    assert book.get(key("heat", "morning", DAY)) is None


@pytest.mark.parametrize(("kind", "args", "expected"), [
    ("false", (2, "numeric_state", "sensor.temp", "below 18"),
     {"kind": "false", "index": 2, "type": "numeric_state", "entity_id": "sensor.temp", "detail": "below 18"}),
    ("invalid", (0, "template"), {"kind": "invalid", "index": 0, "type": "template"}),
    ("invalid", (0, "state", None, ValueError("Unknown entity")),
     {"kind": "invalid", "index": 0, "type": "state", "detail": "Unknown entity"}),
])
def test_a_reason_names_the_first_failing_condition(kind, args, expected):
    assert reason(kind, *args) == expected


def test_a_reason_of_an_unknown_kind_is_refused():
    with pytest.raises(ValueError, match="unknown reason kind"):
        reason("maybe", 0, "state")


def test_decisions_survive_a_json_round_trip_of_the_runtime():
    runtime: dict = {}
    book = DecisionBook(runtime)
    book.record(key("heat", "morning", DAY), "skipped", AT, reason("false", 0, "state", "x.y", ValueError("off")))
    book.record(key("heat", "evening", DAY), "started", AT)

    reloaded = DecisionBook(json.loads(json.dumps(runtime)))

    assert reloaded.get(key("heat", "morning", DAY)) == book.get(key("heat", "morning", DAY))
    assert reloaded.skipped_keys() == {key("heat", "morning", DAY)}


@pytest.mark.parametrize(("decided", "kept"), [
    (date(2026, 12, 3), True),   # a day ahead (clock moved back): kept
    (date(2026, 12, 1), True),   # today
    (date(2026, 11, 30), True),  # yesterday: a slot crossing midnight still runs today
    (date(2026, 11, 29), True),  # two days ago: the last day kept
    (date(2026, 11, 28), False),  # more than two days ago: purged
])
def test_decisions_are_purged_after_two_days(decided, kept):
    book = DecisionBook({})
    book.record(key("heat", "morning", decided), "started", AT)

    book.purge(DAY)

    assert (book.get(key("heat", "morning", decided)) is not None) is kept


def test_an_unreadable_day_is_ignored_then_purged():
    runtime = {"condition_decisions": {"garbage": {"heat": {"morning": {"outcome": "skipped", "at": "x"}}}}}
    book = DecisionBook(runtime)

    assert book.skipped_keys() == frozenset()
    book.purge(DAY)
    assert runtime == {"condition_decisions": {}}


def test_a_cut_piece_inherits_the_decision_of_its_origin():
    book = DecisionBook({})
    book.record(key("heat", "morning", DAY), "skipped", AT, reason("false", 0, "state"))

    assert book.inherit(key("heat", "morning", DAY), key("heat", "piece", DAY)) is True
    assert book.get(key("heat", "piece", DAY)) == book.get(key("heat", "morning", DAY))


@pytest.mark.parametrize(("origin_decided", "piece_decided"), [
    (False, False),  # nothing to inherit
    (True, True),    # the piece already has its own decision: kept
])
def test_a_piece_inherits_nothing_without_an_origin_decision_or_with_its_own(origin_decided, piece_decided):
    book = DecisionBook({})
    if origin_decided:
        book.record(key("heat", "morning", DAY), "skipped", AT)
    if piece_decided:
        book.record(key("heat", "piece", DAY), "started", AT)

    assert book.inherit(key("heat", "morning", DAY), key("heat", "piece", DAY)) is False
    assert book.get(key("heat", "piece", DAY)) == (
        {"outcome": "started", "at": "2026-12-01T06:30:00+00:00"} if piece_decided else None)


def test_skipped_keys_list_only_skipped_occurrences():
    book = DecisionBook({"condition_decisions": {}})
    book.record(key("heat", "morning", DAY), "skipped", AT)
    book.record(key("heat", "evening", DAY), "started", AT)
    book.record(key("covers", "morning", date(2026, 11, 30)), "skipped", AT)

    assert book.skipped_keys() == {key("heat", "morning", DAY), key("covers", "morning", date(2026, 11, 30))}


@pytest.mark.parametrize(("piece_start", "piece_slot", "inherits"), [
    (10, "s2", True),   # starts inside the decided occurrence
    (8, "s2", True),    # starts with it
    (12, "s2", False),  # starts at its end: outside
    (7, "s2", False),   # starts before it
    (10, "s1", False),  # an existing id keeps its own decision, never takes another
])
def test_a_new_slot_inherits_when_it_starts_inside_a_decided_occurrence(piece_start, piece_slot, inherits):
    def at(hour: int) -> datetime:
        return datetime(2026, 10, 26, hour, tzinfo=UTC)

    book = DecisionBook({})
    book.record(key("p", "s1", date(2026, 10, 26)), "skipped", at(8))
    old = [Piece("s1", at(8), at(12))]
    new = [Piece("s1", at(8), at(10)), Piece(piece_slot, at(piece_start), at(piece_start + 1))]
    found = inherit_after_edit(book, "p", date(2026, 10, 26), old, new, UTC)
    assert found == (1 if inherits else 0)
    assert (book.outcome(key("p", "s2", date(2026, 10, 26))) == "skipped") is inherits
