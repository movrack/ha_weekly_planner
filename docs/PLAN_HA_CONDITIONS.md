# Conditions as Home Assistant automation conditions (#62)

Status: spec approved by the owner on 2026-12-01 (SPEC § 5.6 "revu par #62", DECISIONS last row). Plan to be approved.
Tracking: https://github.com/movrack/ha_weekly_planner/issues/62. Worktree `../weekly-planner-wt/62-conditions`,
branch `feat/62-ha-conditions` (from `feat/126-bar-zoom`).

## 1. Contract (summary of SPEC § 5.6; the spec is authoritative)

- `conditions:` on a program and on a slot is a raw list of HA automation conditions, every type except `trigger`, at
  most 10 per list and 3 levels of `and`/`or`/`not`; a slot runs if program list AND slot list are true.
- Validation on a deep copy: `cv.CONDITIONS_SCHEMA` then `async_validate_conditions_config`; the raw YAML is stored.
  Refused with a simple message on websocket save and YAML import. A condition that became invalid at load is never
  refused from storage: kept, slot skipped as "condition invalide", Repairs notice.
- Evaluation: one HA checker per list (`async_conditions_from_config`), `async_unload` on edit/delete/unload; conditions
  evaluated one by one so the reason is the first false one (trace). Unavailable / unknown / removed = false (HA rules),
  log warning at most once per condition per day. Duration only through `for:`; no own debounce, no stored condition value.
- Decision of the day: read once when the start really applies (after stabilisation, after the day-off midnight wait;
  at the anticipated start = earliest effective start of the slot's devices). True: runs to its end. False: occurrence
  skipped — neither start nor end (incl. #93 committed end), anticipation/estimates/IHP calls cancelled.
- Key (program, slot id, local start date), one for all devices; cut/split pieces inherit; moving keeps it; runtime,
  purged after 2 days. Restart, re-enable, edit, vacation end, mode change, `apply_now`, resync keep it; without one,
  read then and recorded. No decision during pause/vacation/disabled program. Decided whether the program wins or loses.
  "Skipped by condition" ≠ `skip_next`.
- Startup: first read of an undecided slot waits until cited entities are not `unavailable`/`unknown` and their longest
  `for:` has elapsed since startup, at most 10 min.
- Card: program form (General) and slot form show one sentence per condition plus "Modifier les conditions", which opens
  HA's condition editor (`ha-selector {condition:{}}` after `hass.loadFragmentTranslation('config')`) in a dialog.
  Skipped slot stays greyed on the bar with its reason (bubble + spoken). Every conditional slot carries a ✓/✗ round
  light (`--success-color` / `--error-color`), refreshed through a channel that does not trigger publication.
- Publication: upcoming conditional slot published as if it will start; started published; skipped removed at decision.
- Migration: storage minor version + backup + converter below; YAML mirror import uses the same converter; one-time
  Repairs notice; `debounce_min` option removed. Rights: writing conditions is admin-only.

## 2. How the code changes

- `conditions.py` (ConditionTracker) is deleted; new `ha_conditions.py` (wraps HA checkers) and `decisions.py` (decision book).
- Pure modules: `ConditionCheck = Callable[[list[dict]], bool]` becomes a gate
  `SlotGate = Callable[[dict program, dict slot, Occurrence], bool]` ("does this occurrence count as running"); the
  resolver stays pure. Engine: true when no conditions or decision `started`. Publication: true unless `skipped`.
  Resync: engine rule plus a read when there is no decision.
- Engine recompute order: anticipation refresh → decision phase (new; every program whatever the priority; idle during
  pause, vacation, disabled, held day-off, before `_ready`) → overlay and segments → one-shots and ends. The "condition"
  recompute reason disappears.
- The light has its own websocket subscription; a condition entity change never runs a full recompute nor calls
  `on_plan_change`. Only a new decision does.

## 3. Tasks

Every task ends green: `uv run --group test pytest -q` (Python) and
`cd frontend && npx tsc --noEmit && npx vitest run && npm run build` (card). Tests follow AGENTS.md (one file per module,
sentence names, tables). "Parallel with" = separate worktrees, disjoint files, merged one at a time by the coordinator.

### T0. Preparation (coordinator)
- Commit SPEC § 5.6 and the DECISIONS row (`docs: specify HA conditions (#62)`) with the owner's go-ahead.
- Fix the two SPEC passages that still contradict § 5.6 in "Planning daté effectif (#95 T3.1)": conditions as "projection
  des entrées courantes" → "a conditional slot is published unless skipped"; "Le début suit les règles des ponctuels
  (… conditions …)" → "unless skipped by condition".
- Add a "#62 tasks" checklist to the SPEC, save this plan, put the T-list on #62.

### T1. Old→new condition converter (pure) — parallel with T2, T3, T4
- `migration.py`: `convert_conditions(conds, debounce_min) -> (converted, report)`; `tests/test_migration.py`.
- `eq` without attribute → `state` (value `str()`), `for: {minutes: debounce}` when > 0; `ne` → `not` + `state`;
  `lt`/`gt` → `numeric_state` `below`/`above`; attribute → `state`/`numeric_state` with `attribute`, no `for:`; non-text
  attribute with `eq`/`ne` → `template` comparing strings; anything else kept as invalid (Q3). Idempotent.
- Tests: table `test_old_conditions_convert_to_ha_conditions`, `test_ha_conditions_are_left_untouched`,
  `test_conversion_report_names_the_programs_whose_debounce_was_dropped`. Each converted list passes HA validation.

### T2. Decision book (pure) — parallel with T1, T3, T4
- `decisions.py` over `runtime["condition_decisions"]`: `key`, `get`, `record(outcome, reason, at)`, `purge(today)`,
  `inherit(...)`, `skipped_keys()`; reason `{kind: "false"|"invalid", index, type, entity_id?, detail?}` JSON-safe.
- Tests: found by program/slot/local date; purge after 2 days (boundary table); never overwritten; JSON round trip.
  No HA import, 100 % lines and branches.

### T3. HA condition adapter — parallel with T1, T2, T4
- `ha_conditions.py`: `async_compile(hass, raw_list, name)` (deep copy, schema, validate, one checker per condition);
  `CompiledList.evaluate(hass) -> (bool, reason)` (first false, trace detail, `ConditionError` = false + warning once per
  list/index/day); `entities`, `max_for`, `needs_polling`, `async_track_changes`, `async_unload`; registry keyed by
  (program, slot or None, hash of raw list).
- Tests (real `hass`): state/numeric/template/time/sun table, unavailable false, removed entity warns once a day, reason =
  first false, `numeric_state` + `for:` refused, `trigger` refused, edit unloads only its checker, template entities not
  tracked (documented limit). Trace behaviour pinned by tests (semi-internal HA API).

### T4. Validation — parallel with T1, T2, T3
- `validation.py`, `messages.py`, translations: sync shape (dicts, ≤ 10, depth ≤ 3, no `trigger`; codes
  `too_many_conditions`, `conditions_too_deep`, `trigger_condition`) for SLOT and PROGRAM; `async_check_conditions(hass,
  program)` raising `invalid_condition:<where>:<HA message>`.
- Tests: shape table, HA refusal with a simple message, stored raw conditions unchanged.

### T5. Format switch, interim live semantics (alone)
- `engine.py`, `publisher.py`, `registry.py`, `websocket.py`, `yaml_file.py`, `__init__.py`; delete `conditions.py`;
  move test fixtures (≈18 files) to HA format. `registry.rename_entity` walks nested conditions.
- Tests: rename inside nested conditions, program save refuses invalid condition, YAML import refuses and changes nothing.
- Risk: never deploy between T5 and T6b (minor-4 data not converted yet).

### T6a. Decision of the day in the engine — parallel with T6b
- `resolver.py` (gate), `engine.py` decision phase `_decide`, `_fire_one_shots` (start needs `started`, no #93 end when
  skipped), remove the condition recompute, `reapply` never sends a skipped slot, `next_actions`/`current_slots` ignore
  skipped occurrences.
- Tests: true at start runs to end; false skips for the day; skipped sends neither start nor end; #93 end not sent;
  skipped one-shot; decision survives restart/re-enable/edit/vacation end/mode change; program enabled mid-slot reads then;
  no decision during pause/vacation/disabled; losing program decides and resumes with it; false program still gives the
  rest of the time; skip across midnight; condition skip ≠ `skip_next`; held day-off decides after the midnight wait.

### T6b. Storage minor 5, migration wiring, Repairs notice, option removal — parallel with T6a
- `const.py` (minor 5, drop debounce constants after migration), `store.py` (backup on minor migration, runtime drops
  `conditions`, adds `condition_decisions`), `migration.py`, `yaml_file.py` (import converts), new `condition_notice.py`
  (one-time `conditions_migrated` issue), `config_flow.py` (remove `debounce_min`), translations.
- Tests: migration converts + backup; newer minor refused; notice once; YAML import converts; options form without
  debounce (config_flow 100 %); runtime drops old values. Bronze still green.

### T7. Startup wait — after T6a
- Typed wake-up "condition wait": undecided due occurrence waits for cited entities and `started_at + max_for`, capped at
  10 min; entity change or timer resumes the decision phase only.
- Tests: waits for entities; longest `for:` and never > 10 min; decided slot not read again after restart.

### T8. Edits keep or inherit decisions — parallel with T9, T10
- Server rule (Q6): after a save, a new slot id whose occurrence starts inside a decided occurrence of the stored version
  (same program, same date) takes that decision; moved slot keeps its id.
- Tests: cut started → both started; cut skipped → both skipped; move keeps; fixing a condition does not restart a skipped
  slot today; card: a cut piece keeps the conditions.

### T9. Anticipation reads at the anticipated start — parallel with T8, T10
- Effective start = earliest record `start` across devices; `overlay` uses the decision; `refresh` drops records,
  projections and IHP asks of skipped occurrences.
- Tests: read at anticipated start; earliest device decides for all; skipped cancels anticipation/estimates/IHP; an
  anticipated start the day before keys on the slot date.

### T10. Published schedules — parallel with T8, T9
- `publish_plan.py` gate, `publisher.py` snapshot carries skipped keys, a new decision calls `on_plan_change`, lights do not.
- Tests: upcoming published whatever its condition now; skipped removed at decision; skipped #93 publishes no end;
  condition entity change does not regenerate the package. `publish_plan.py` stays 100 %.

### T11. Resync and apply_now — parallel with T12
- Current occurrence uses its decision; without one, read and recorded. Tests: resync never replays a skipped slot;
  `apply_now` reads an undecided running slot once.

### T12. Invalid conditions at load and their notice — parallel with T11
- Invalid list kept; occurrence decided `skipped` with `reason.kind = "invalid"`; `invalid_conditions` Repairs issue
  updated at load/save/import/registry removal.
- Tests: kept and skips its slot; notice lists programs and clears when fixed.

### T13. Rights: conditions admin-only — parallel with T14
- `rights.py` `conditions_changed(existing, program)`; snapshot `can_edit_conditions`; non-admin may only save condition
  lists that already exist (cut, copy, delete allowed; new or changed content refused, Q8).
- Tests: non-admin cannot add/change; can still cut or move; admin saves any.

### T14. Light channel (server) — parallel with T13
- `weekly_planner/conditions/subscribe`, payload `{date, programs: {pid: {slots: {slot_id: {state, reason?, at}}}}}`,
  states `will_start | started | false_now | skipped | invalid`; refresh on `async_track_changes`, a 1-minute interval only
  while subscribed and needed, every new decision; coalesced to one push per second; never publishes or recomputes.
- Tests: will_start / false_now; follows decisions; minute refresh only while subscribed; condition change does not publish.
  Perf: `test_a_condition_burst_refreshes_only_the_lights_within_budget` (< 50 ms loop hold, 20 conditioned programs).

### T15. Server closure (coordinator)
- All Python checks, coverage at or above the floor, Bronze; fix the AGENTS.md sentence about the condition recompute
  after verifying; read the clock; commit `feat(engine): …`.

### T16. Card data and pure logic — parallel with T17
- `types.ts` (`HaCondition`, `ConditionLight`), new `conditions.ts` (subscription, `lightOf`, `isConditional`), `i18n.ts`.
- Tests: conditional slot detection (Q9); light states → mark, colour token, sentence; EN/FR key parity.

### T17. One sentence per condition — parallel with T16
- Spike first: can a card reach HA's `describeCondition` sentences at runtime (HA 2026.10.4)? Fallback: our sentences for
  `state`, `numeric_state`, `time`, `sun`, `zone`, `and`/`or`/`not`; "Condition d'appareil"; "Condition avancée" otherwise.
- `condition-text.ts`, tests; c3po on wording.

### T18. Conditions field and HA editor dialog — after T16, T17
- `components/conditions-field.ts` (summary + "Modifier les conditions"), dialog with `ha-selector {condition:{}}`,
  `planner.ts` (`ensureHaSelector` + `loadFragmentTranslation('config')`, memoised), program editor and slot form use it,
  delete `WpConditionsEditor`. Apply/Cancel inside the dialog; server refusal under the field; non-admin greyed with reason;
  HA editor unavailable greyed with reason.
- Acceptance: real browser 360 px inside `wp-dialog` (z-index, focus trap, entity picker overlay). Fallback `ha-dialog`
  needs an owner decision (§ 10.3 "our own modal").

### T19. Bars: light and greyed skipped slot — parallel with T18
- `day-bar.ts` (`light?`, `skipped?`, `.skipped` style distinct from `.ignored` / `.paused`), `weekly-planner-card.ts`,
  bar editor / schedule dialog, tokens.
- Tests: skipped slot stays greyed with reason in bubble and speech; check/cross light on every conditional slot;
  condition skip reads differently from skip next. Narrow span: light falls back to the bubble (Q11).

### T20. Card closure
- `npm run coverage`, build, real browser via `scripts/dev_ha.sh` (program condition, slot condition with `for:`,
  template, skipped slot, non-admin), 360 and 1440 px dark; commit `feat(card): …`.

### T21. Docs and wiki — parallel with T22
- SPEC (§ 9 websocket, § 10 card, tick tasks), DECISIONS (implemented), CHANGELOG, README EN/FR, wiki (REGLAGES, CARTE,
  REFERENCE, LEXIQUE, ANNEXE_MESSAGES, SCREENS, every recipe using conditions re-checked against "read once at start"),
  `AI_GUIDE.md`, `example.yml`; wiki link of the migration notice points to a real anchor; resync the GitHub wiki.

### T22. Reviews
- parker → mamy ‖ ally → c3po → fixes → nemesis on the full diff; heimdall if the owner wants it. Every finding verified
  before any fix.

## 4. Parallelism
A: T1 ‖ T2 ‖ T3 ‖ T4 → T5 → T6a ‖ T6b → T7 → T8 ‖ T9 ‖ T10 → T11 ‖ T12 → T13 ‖ T14 → T15.
Card: T16 ‖ T17 → T18 ‖ T19 → T20. Then T21 ‖ T22. At most two agents at once.

## 5. Risks
- Server must ship with or before the card (old card sends the old format, Q12). Never deploy T5 without T6b.
- HA internals (trace helpers, `needs_polling`, `async_track_changes`, `loadFragmentTranslation('config')`) pinned by
  tests or a browser check; re-verify on each HA bump.
- `async_extract_entities` misses templates, zones, labels, devices (documented; minute poll covers templates).
- Abrupt stop before the runtime write makes a condition be read again (documented). IHP "Drive Native Schedules" may
  preheat a slot later skipped (documented).

## 6. Open questions

Owner decisions 2026-12-01 (blocking ones): Q1 accept HA semantics (`not` + `state` true when unavailable), said in the
migration notice. Q2 decide by the stored value's type (non-string → template). Q3 keep the old dict as is (fails HA
validation → invalid, slot skipped, listed). Q4 HA start only, not an integration reload or entry setup. Q5 removed entity
= "condition invalide" (✗ light, Repairs notice). Q19 decided at the end of the day-off hold with the current state.
Others: the option closest to Home Assistant, listed as the tasks reach them.

1. Migration of `ne`: `not` + `state` is true when unavailable; add a not-unavailable guard or accept HA semantics?
2. Non-text attribute at migration: decide by the stored value's type, or always a template for attribute `eq`/`ne`?
3. Unconvertible condition kept as invalid: keep the old dict as is, or wrap it in a marker?
4. "Since startup": HA start only, or also integration reload / entry setup?
5. Removed entity: "false" or "invalid" (light and reason)?
6. Cut/split inheritance: server rule by time overlap, or explicit origin sent by the card?
7. Resync of a past one-shot (< 24 h) with no decision: read now, skip, or apply?
8. Non-admin: no new or changed condition content, cutting/copying/deleting still allowed?
9. Light on slots that only inherit program conditions too?
10. Editor dialog Apply/Cancel above the program editor's Save/Cancel: within the "one pair visible" rule?
11. Light on a very narrow span at 360 px: bubble only, or minimum size?
12. Old card sending the old format: refuse ("update the card") or convert on save?
13. Per-device trimmed occurrences: decision at the earliest device start?
14. Mode change to a mode sharing slot ids: carry the decision over?
15. Skip by condition in the logbook / journal?
16. Light during the startup wait: a "waiting" state?
17. Program-level list now limited to 10?
18. If HA's `describeCondition` is unreachable, are our sentences for common types enough?
19. Day-off hold: an occurrence starting during the hold decided at release with the current state?
20. `program/holiday` with conditional day slots: same admin rule as `program/save`?
