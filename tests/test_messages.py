"""Notification texts follow the Home Assistant language."""

import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from custom_components.weekly_planner.messages import condition_error, message

TRANSLATIONS = Path(__file__).parent.parent / "custom_components" / "weekly_planner" / "translations"


def _hass(language):
    return SimpleNamespace(config=SimpleNamespace(language=language))


@pytest.mark.parametrize(
    ("language", "expected"),
    [
        ("fr", "light.a est indisponible : son action planifiée est toujours en attente."),
        ("fr-CA", "light.a est indisponible : son action planifiée est toujours en attente."),
        ("en", "light.a is unavailable: its scheduled action is still waiting."),
        ("xx", "light.a is unavailable: its scheduled action is still waiting."),
        (None, "light.a is unavailable: its scheduled action is still waiting."),
    ],
)
def test_unavailable(language, expected):
    assert message(_hass(language), "unavailable", entity="light.a") == expected


def test_failed_placeholders():
    assert message(_hass("fr"), "failed", entity="light.a", action="light.turn_on") == (
        "light.a : light.turn_on n'a pas pu être exécuté."
    )
    assert message(_hass("en"), "failed", entity="light.a", action="light.turn_on") == (
        "light.a: light.turn_on could not be run."
    )


def test_storage_languages():
    assert "Restaurez" in message(_hass("fr"), "storage")
    assert "Restore" in message(_hass("en"), "storage")


def test_resync_texts_use_the_names_of_the_screen_not_one_shot_jargon():
    """The schedule without an end time is **At this time only** / **À cette heure seulement** everywhere."""
    for language, word in (("fr", "ponctuel"), ("en", "one-shot")):
        text = message(_hass(language), "resync_reason_too_old")
        assert word not in text
        assert ("À cette heure seulement" if language == "fr" else "At this time only") in text
        options = json.loads((TRANSLATIONS / f"{language}.json").read_text(encoding="utf-8"))
        assert word not in options["options"]["step"]["resync"]["description"]


@pytest.mark.parametrize(("code", "key", "placeholders"), [
    ("too_many_conditions", "too_many_conditions", None),
    ("conditions_too_deep", "conditions_too_deep", None),
    ("trigger_condition", "trigger_condition", None),
    ("too_many_conditions @ data['conditions']", "too_many_conditions", None),
    ("invalid_condition @ data['conditions']", "invalid_condition", None),
    ("trigger_condition at 'conditions'", "trigger_condition", None),
    ("invalid_condition:program:2:expected float: a: b", "invalid_program_condition",
     {"number": "2", "error": "expected float: a: b"}),
    ("invalid_condition:s1:1:expected float: a: b", "invalid_slot_condition", {"number": "1", "error": "expected float: a: b"}),
    ("invalid_condition:s1:expected float", "invalid_slot_condition", {"number": "?", "error": "expected float"}),
])
def test_a_condition_code_becomes_a_translated_error(code, key, placeholders):
    err = condition_error(code)
    assert (err.translation_key, err.translation_placeholders) == (key, placeholders)


def test_other_codes_are_not_condition_errors():
    assert condition_error("overlapping_slots:cover.a") is None


@pytest.mark.parametrize(("language", "key", "word"), [
    ("fr", "invalid_program_condition", "programme"),
    ("fr", "invalid_slot_condition", "horaire"),
    ("en", "invalid_program_condition", "program"),
    ("en", "invalid_slot_condition", "schedule"),
])
def test_a_refused_condition_names_the_program_or_the_slot_in_the_user_language(language, key, word):
    texts = json.loads((TRANSLATIONS / f"{language}.json").read_text(encoding="utf-8"))["exceptions"]
    text = texts[key]["message"]
    assert word in text and "{where}" not in text and "{error}" in text and "{number}" in text
    assert text.startswith("Home Assistant ") and "condition" in text  # a plain sentence first; the card reads "condition"
