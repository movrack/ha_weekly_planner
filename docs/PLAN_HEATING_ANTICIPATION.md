# Heating anticipation (#95)

Approved for implementation on 2026-11-25. Tracking: https://github.com/movrack/ha_weekly_planner/issues/95.

## Contract

Weekly Planner alone applies thermostat settings. IHP is an optional calculator and learner, configured without schedulers or wake-up sources. Automatic mode is unavailable when IHP is absent or disabled, with a visible explanation. Existing scheduling remains unchanged unless anticipation is enabled.

Programs choose automatic IHP, fixed anticipation or disabled; slots inherit or override. Automatic mode uses a configured fixed anticipation when IHP is unavailable or returns no result. A valid zero lead never falls back. The maximum automatic anticipation defaults to 60 minutes and caps IHP only. Fixed anticipation applies the requested setting early without filtering temperature increases. Automatic mode asks IHP for the requested target, including resolvable presets, without a Weekly temperature-increase filter. Unknown target temperatures are not anticipated automatically.

Recalculate every 15 minutes and on scheduling changes. Follow changed IHP answers, including during active anticipation. A postponed future start restores the normally scheduled setting and restarts at the new time. A newly past start applies immediately. Preserve manual temperature/off changes until the original slot start. An already off thermostat can be activated early when its scheduled setting activates it.

Each anticipated start applies its target in chronological order. Active anticipation survives intermediate normal boundaries of the same program. Existing inter-program priorities apply. Conditions are checked at anticipated start and followed normally. Pause, mode/holiday changes, deletion and explicit IHP disable cancel affected anticipation, respecting manual intervention. Slots without end are supported. Runtime survives restart.

Use small dots in the setting colour, never pause hatching. Show planned source/time and actual start; live subscription updates the card.

## Tasks

- [x] Validate IHP service contract and discovery keys against upstream code (2026-11-28, upstream main: services.py, domain/constants.py, heating_application.py).
- [x] Add validated global/program/slot settings and optional IHP discovery/mapping.
- [x] Implement per-device anticipation, recalculation, fallback and persisted runtime.
- [x] Cover conditions, manual changes, priorities, holidays, pause, restart and one-shots.
- [x] Add global/program/slot controls, disabled reasons and FR/EN translations.
- [x] Add dotted day/today zones and planned/actual start details.
- [x] Update SPEC, DECISIONS, glossary, CHANGELOG and user documentation.
- [x] Run Python/Bronze, frontend typing/tests/build and meaningful regression checks.
- [x] Verify changed screens in a real local HA browser at 360 px and desktop; retain captures (dark theme; light theme still to capture).

## Dependencies and risks

The current tree contains unrelated in-progress changes: preserve them. Server and card changes must ship together. IHP internals are optional and version-sensitive: prefer registered services and registry metadata; tolerate missing integration and malformed responses. No commit, push or deployment is authorized by this implementation request. Wiki publication must follow repository commit rules.
