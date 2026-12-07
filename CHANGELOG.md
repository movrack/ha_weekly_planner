# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project follows
[Semantic Versioning](https://semver.org/) (`0.x` until `1.0.0`).

## [Unreleased]

## [1.0.0] - 2026-12-07

First stable version. The integration and the card are the ones of 0.31.0 (tried on a real installation by the maintainer); what changes is the documentation and the tooling.

### Changed
- User guide (wiki): every screenshot is shot by `scripts/wiki_shots` on the current screens, the screen atlas is numbered S01 to S49 without gaps (`scripts/renumber_atlas.py` redoes it), and each page says which version it was tried with.

### Added
- User guide: a **Troubleshooting** page (card or panel missing, a schedule that did nothing, nothing can be edited, after a power cut, Home Assistant messages).

### Fixed
- Tests: a delayed save no longer leaves a timer pending at the end of a configuration flow test (it failed now and then in CI).

## [0.31.0] - 2026-12-04

### Added
- Edit in YAML (#132): a ⋮ menu on each setting, schedule, day, mode, day-off schedule and program opens Home Assistant’s YAML editor (“Edit in YAML” / “Edit in visual editor”, as in the automation editor), with the part it is about shown under the entry. Hidden ids are kept; lists of schedules show each schedule’s `id:`. The card checks the text as its forms do (YAML 1.1 traps, unknown keys, days, devices, settings, overlaps, sun limits, conditions reserved to administrators) and says what is wrong and where (“Where: Monday, schedule at 8 am, label”), politely once the typing pauses; an unchanged text saves nothing; a text that removes schedules, a device or a day off asks first with the numbers; a change made elsewhere meanwhile refuses the save and keeps the text. In one device’s view a new schedule written without `entities` is for that device, and removing the day off or following another mode is refused when other devices would lose schedules (the message says how to reach the program’s text). A user who may not manage reads and copies every text (read-only editor, Save greyed with “Reserved for managers”, Close instead of Cancel), including the programs panel and the day-off schedules. A typed text is never dropped without a question. EN and FR.
- Conditions are Home Assistant conditions (#62): a program and a schedule take the same conditions as an automation (state, numeric state, template, time, sun, zone, device, and / or / not; every type except trigger; at most 10 per list and 3 levels), edited with Home Assistant's own condition editor in a dialog of the card, with one plain sentence per condition. A schedule starts if the conditions of its program and its own are true.
- A condition is read once, when the start of the schedule really applies (at the early start when heating anticipation applies). True: the schedule runs to its end. False: it is skipped for that day, neither its start nor its end is sent, even if the condition turns true later. The decision survives a restart, an edit, the end of Vacation and a mode change. After a restart the first reading waits for the cited devices to be available and for the longest `for:` (10 minutes at most).
- Condition light (#62): every conditional schedule shows a check or a cross in a round on the bars (will start, started, false right now, skipped today, invalid condition), with the reason in the bubble and in the speech; a skipped schedule stays on the bar, greyed. New read-only websocket subscription `weekly_planner/conditions/subscribe` and snapshot field `can_edit_conditions`; the light never recomputes nor republishes the schedules.
- Repairs: a one-time notice after the conversion of old conditions (programs converted, wait dropped, conditions kept as they were) and a notice **conditions to fix** when a condition no longer works (a removed device or entity): its schedules are skipped until it is fixed.
- Migration: storage minor version 5, with a backup of the previous file; old conditions (and the YAML file) are converted automatically: `equals` becomes `state` (keeping the old wait as `for:`), `is not` becomes `not` + `state`, `below` / `above` become `numeric_state`, a condition that cannot be converted is kept and its schedule is skipped.
- Zoom of the bars (#126), review corrections: the zoom buttons are **Zoom in**, **Zoom out** and **Show the whole day** (visible text, 44 px targets, 8 px apart, wrapping, contrasted border); a button that cannot act stays, `aria-disabled` (never `disabled`, so the keyboard focus does not fall) and a short visible sentence says why ("Whole day shown", "Closest zoom reached"); one help sentence until the first zoom; the window reads "Showing 7 am to 2 pm" (14 px, rounded to 15 minutes for display and speech only, spoken 500 ms after the gesture); "Nothing planned in this part of the day" under a bar or dial with nothing in the window; a bar or dial announces `aria-keyshortcuts` and its keys; the Week zoom has a title ("Week zoom") and the Comparison tools sit just above the bars; the zoomed dial says "Zoomed dial: 8 am to 4 pm, one turn = 8 hours" and draws its hour labels (12 px or more) outside the ring; fixed under real touch: a tip stopping the pointer events no longer breaks the pinch (capture phase), dial labels are no longer cut, the centre of a zoomed dial shows the real hour, never "24 h" (EN and FR).
- Zoom of the day bars and dials (#126): pinch with two fingers or Ctrl + wheel, drag to move the zoomed window, double tap or double click to reset, keys + - 0 and the arrows, plus zoom buttons, the visible window ("7 am – 11 am") and a **Reset zoom** button announced politely (EN and FR). The bars of a view (Today, Week of a device, Comparison, week of the schedule dialog) share one window, which is never saved and starts again on the whole day when the view or the day changes; on a dial the window fills the whole turn. A pinch never counts as a tap or a long press. A bar being edited is not zoomed ("Zoom off while editing").
- Published Home Assistant schedules (#95): for each device where it is switched on, Weekly Planner writes a read-only `schedule.weekly_<device>` helper in its own package `packages/weekly_planner_schedules.yaml` (atomic write only on change, reload in system context, rolling seven days, midnight and DST splitting, one-minute blocks for one-shots, scalar values plus program/setting metadata and an `actions: "rev-<n>"` refresh marker). The schedules follow every plan change (edits, modes, conditions, pause, vacation, day off, skip, local midnight, live data sources) through coalesced generations; a stale generation never overwrites a newer one. Option off or device removed drops its schedule, unload publishes empty schedules, removing the integration deletes the package.
- A schedule **With an end setting** is published as a block from its start to its end (or to an earlier change of the device's plan), followed by its end setting as a one-minute block (#93, #95).
- Device editor: "Share this device’s times" and "Also share the rest of the time" (off by default: the rest of the time stays a gap) switches, with the published entity, its revision and a greyed state with its reason when the user cannot change them (EN and FR). Settings are stored per device (storage minor 4), saved through `published_schedules/save` with Home Assistant control rights and mirrored in the YAML file (a missing key keeps the choices, an empty map clears them).
- Repairs notices when Home Assistant packages do not load the schedules file (with the one line to add; `configuration.yaml` is never edited) or when a file Weekly Planner did not write occupies its path.
- Intelligent Heating Pilot v0.8.0 compatibility contract test, the native codec checked against Home Assistant's schedule schema, an effective-plan test matrix and a publication performance test (50 programs: one write and one reload per change); the Python coverage floor is 95 %.
- Wiki recipes for the office thermostat read by Intelligent Heating Pilot and for heating anticipation, and a README section "Publish a Home Assistant schedule".
- Heating anticipation (#95): when IHP answers "no lead needed" (the room is already warm enough), a thin tick is drawn at the slot's start on the bars and on the day chart (solid; hollow dashed for an estimate), with a conditional legend entry, an accessible name and a sentence in "Anticipation today". Nothing is drawn for a fixed 0 min lead.
- Heating anticipation (#95): optional Intelligent Heating Pilot (IHP) calculations or a fixed anticipation (hours and minutes), with program/slot overrides, per-thermostat starts, live recalculation, manual-change protection during preheating, anticipation zones drawn as a warming gradient on the bars, global options in the programs panel, program and slot choices (Automatic stays visible, greyed with its reason, without IHP) and the planned/actual early start in the slot form (EN and FR). Before IHP has confirmed (start still outside the anticipation window, next 24 hours), the planner asks IHP for an estimate, drawn as a pale gradient with a dashed outline, a dashed band on the day chart and "Estimate: the heating would start around …" in the schedule dialog; an estimate never commands the thermostat. Weekly Planner remains the only actor applying thermostat settings; the published schedule keeps the planned start.
- Third kind of schedule, **With an end setting** (#93), after "At this time only" and "Until a time": one setting is sent at the start and another one at the end (for example start, then stop, a car's climatization), instead of the rest of the time. Same time rules as a schedule with an end (fixed or sun time, random delay, next day, minimum length, no overlap). Conditions and a pause block the start only; once the start went out, the end is committed, stored (it survives a restart) and goes out at its time even after a mode change, an edit or switching the program off. The bar shows one segment in the two colours, named "Start → End". New optional slot key `end_label`; existing schedules are unchanged. EN and FR.

### Fixed

- The name of a schedule skipped by its conditions stays readable in both themes.
- Zoom buttons take one row; the week axis keeps “0 h” and “24 h” inside the bar; the “Now” bubble no longer covers the times of the selected slot.
- “Add a schedule” opens a schedule when settings already exist; the priority block stays visible, greyed with its reason, when no device is shared.
- A start / stop schedule whose two settings share a name shows it once; “Read only” is no longer styled as an error; attribute names are shown as in Home Assistant; no warning about a display nobody chose in the card editor; French wording fixes.
- Development only: security updates of Pillow (forced to 13.0.0), cross-spawn, qs and minimatch; the card mutation tests start again.
- Setting form: choosing another entity of the same kind keeps the chosen action.
- Day chart: time labels no longer overlap on a narrow screen.
- French: the card picker description is translated and condition sentences read “name : state”.
- Compare view: names are no longer cut down to “de la chambre”.
- Resend screen: actions are shown with their Home Assistant name.
- A button, input button or scene that has never been activated is now activated by its schedule.
- A one-time action missed during a pause, or while the program was off, no longer runs when the program resumes.
- Schedule form: today's heating anticipation is shown for a schedule repeated on several days.
- Setting form: a long entity name no longer widens the form past the screen.
- Schedule form: the end time has a visible label (“End”), like the start time.
- Removing a device from a program, deleting one device’s schedules, the counts shown before it and the commands taken off a device now also cover the own schedules of a day off, as the server does; a duplicated program gives them new ids.
- Leaving a program with unsaved changes in the programs panel now asks first (“Abandon the changes of this program?”).
- The day-off schedule form no longer overwrites a change made elsewhere: Save is greyed with the reason (“Nothing was saved…”) and the input is kept.
- The schedule form no longer replaces what was typed when its schedule was changed or deleted elsewhere: the input stays, Save is greyed with the same reason above the buttons (decision 9, as Home Assistant's automation editor).
- In one device's view the day-off section shows only that device's day-off schedules (shared ones included); a new one is for that device, and changing or deleting a shared one asks “Only …” / “All devices” (decision 8).
- In one device's view, a line under the day-off switch says it applies to every device of the mode; copying a mode whose source has disappeared now says so.
- A long day or mode text refused by the card or the server shows the precise reason in its sticky Save bar too (wrapped, bounded height), announced once.
- Keyboard: Tab from a title given the focus in a dialog goes on from there instead of back to the first control; a ⋮ menu entry is read "Edit in YAML, <part>".

### Changed
- Heating anticipation: **Same as the program** / **Same as the general setting** read **Inherited from the program** / **Inherited from Weekly Planner**, followed by the value actually inherited.
- Program editor wording (#128): undo / redo read **Annuler** / **Rétablir** in French (replacing **Annuler la modification** / **Refaire**, so redo now matches "Rien à rétablir"); the bottom button says **Close without saving**, or **Discard changes** when the editor is embedded; its greyed note no longer repeats the history note. EN and FR.
- Breaking-ish (#62), conditions follow Home Assistant: an unavailable or unknown device makes a condition false (an `is not` condition is then true, as in Home Assistant) instead of keeping the last known value; a device that no longer exists makes the list invalid (schedules skipped, Repairs notice); a condition no longer ends a schedule that is already running; the form of a schedule now has its own conditions field.
- Writing conditions is reserved to administrators (read-only, greyed with the reason for the others; cutting, copying and deleting a schedule stay allowed).

### Removed
- Option **Wait before applying a change of condition** (`debounce_min`): a duration is now set in the condition itself with `for:` (the old wait is kept as `for:` on converted `equals` conditions only).

## [0.30.0] - 2026-11-23

### Added
- Card option `show_group_labels` (default on, switch “Show the type names” in the card editor, EN and FR): the Comparison view sorted by type or room shows the type (or room) name above each group of devices when there are two groups or more; off keeps the small gap. The switch stays visible, greyed with its reason, when it has no effect (owner, 2026-11-23).
- Card, bars editor: when **Split in two** is greyed while something is selected, its own visible reason now says why (a single moment, no end time, no default setting for the empty space, or too short: 15 minutes per part), EN and FR (owner rule: nothing disappears, greyed with a reason).
- Card editor: the label of the **Display** field follows the number of selected programs: **Display of one program** (exactly one), **Display of several programs** (two or more), the generic **Display** when none is selected or before the data arrives (EN and FR). The label stays tied to its select with `for`/`id`.
- Card option `week_collapsed` (default `true` = folded, so existing cards do not change): the sub-option **Week open by default** (EN and FR) in the **Week** fieldset of the card editor. It folds under the **Week button** switch when that one is off (same `collapse()` as **Chart open by default**: inert, `aria-expanded`, not focusable), and `false` makes the week bars of every card view start open. A click on the Week button still opens or folds it, and the browser remembers that choice per card and device, like the chart; changing the option raises a hidden `week_epoch` counter so every device starts afresh (owner, 2026-11-22).
- Card option `show_week_button` (default on, so existing cards do not change): a **Week** fieldset in the card editor with a **Week button** switch (EN and FR, same wording pattern and hint as the Chart one). Off: no Week button (and no week panel) under the devices, in every view; the schedule window keeps its week, which is where the days are edited. The week has no open-by-default state (it always starts folded), so there is no second option. The deprecated `show_week` key stays ignored.
- Card option `show_schedule_list` (#65, default off, switch “Show the schedules” in the card editor, EN and FR): a **Schedules** list (the rows of Daily times) under the bars, the 24 h dial or the 12 h dials of each program, between the main graphic and the Week and Today’s chart buttons. Always visible; a row opens the schedule only when editing is allowed. Not on the compact list, Comparison or Daily times. Daily times rows are now at least 48 px high (were 44 px).
- **Programs panel**: a "Weekly Planner" entry in the sidebar lists the programs and opens the same editor as the card (create, edit, delete). The gear of the integration (Settings → Devices & services) shows a link to it. EN and FR.
- Setting "Show the Weekly Planner link in the sidebar" (on by default): off hides the sidebar link, the panel stays reachable from the integration's options menu, where the link is now a heading.
- Settings, **Show the value after the name**: when an action reads a value from an entity (a field set to “Value of an entity”, for example a favourite shutter position in %), an option under the name adds that value with its unit to the name shown, for example “Favourite (40 %)”. For a setting that sets a thermostat's preset mode, it adds the preset's temperature (“Comfort (19 °C)”, read from `preset_temperatures` or the preset's number entity). It is a display only (the stored name does not change), follows the value when it changes, and is off by default. EN and FR.

### Changed
- Card, Comparison view sorted by type: a program with devices of several types (for example a thermostat and a shutter) is listed under each type, with the devices of that type. The **Edit** button still lists each program once.
- Card: a paused program no longer hides its bars. The week, the **Today** bar, the comparison, the schedule window, the 24 h / 12 h dials and the daily times show the same schedules in the colours of their settings, drawn as 45° stripes on a pale ground, to say "planned but paused" (the bar is also read as "paused"; no animation). Display only: a paused program still runs nothing, a running one looks as before, the red **Paused** badge stays (owner, 2026-11-23).
- Novice review 2 (2026-11-22), devices and day off: the device pickers say **Choose a device** instead of Home Assistant's “Select an entity”; the day-off switch **Special schedule on days off** and its choice **Use the schedule of:** no longer contradict each other. EN and FR.
- Novice review 2, programs: **Delete this program** (the button that deletes a whole program), the program sheet is titled **Program details** (not **Settings**, the word of Comfort / Night), **Redo** reads **Refaire** in French, room, conditions, offered actions and saving notes shortened, **Delete this condition** and **Edit** / **Delete this setting** carry a visible text. EN and FR.
- Novice review 2, schedules: the compare rows start with the device name, the program switch no longer says “on” twice, no more “(Active)” after the mode, the copy-conflict dialog says **Monday already has schedules**, **At this time only** replaces **Single action**, the undo toast says **Schedule added / deleted / changed**, the chart legend says **Requested from the device** (no second “target temperature”), one bubble instead of two on the bar. EN and FR.
- Novice review 2, Home Assistant dialogs: the resync dialog is titled **Send the state to the devices again**, lists devices by their name and says **Will be sent now**; the mode selector and day-off sensor hints lose their technical words. EN and FR.
- Novice review (2026-11-22), modes and pause: the card line says **Mode: Vacation (same schedules as Present)** when the active mode reuses another one; the mode list shortens that note to **same as Present** so it is no longer cut; **Followed by** becomes **Vacation uses the same schedules**; a pause reads **Paused until Wed 25 Nov at 6:57 pm** or **Paused (no resume date)** everywhere; the pause choice **Until resumed** becomes **Until I resume it**. EN and FR.
- Novice review, schedules and settings: **Erase** becomes **Delete** (one word for one action); **Also used by: X** becomes **Careful: changing this setting also changes X.**; **Random delay** explains itself (**a few minutes, at random**); **One-time** / **Until…** become **Single action** / **Until a time**; the day-off note under the bar no longer repeats the day-off line above it. EN and FR.
- Novice review, program editor and panel: condition form in plain words (**What to check**, **Comparison** with **is / is not / is below / is above**, **Expected value**); **Re-apply** becomes **Send the current setting again after a restart or a change**; **Alone on their devices** becomes **Only one program on these devices** and a greyed program there says **Paused**; the filter **Reset** button explains why it is greyed; EN **Summary** becomes **Preview** like FR **Aperçu** (it shows how the programs will look, owner, 2026-11-22); the empty line button **Create a setting** becomes **Add a schedule** (it creates a schedule); two long card-editor hints shortened; the single **Edit** button of the comparison view names its program.
- Card editor: the helper texts of **Chart button** and **Week button** no longer repeat what “off” does (owner, 2026-11-22). EN and FR.
- Card editor: the **Week** group now comes before the **Chart** group (owner, 2026-11-22).
- Card editor, **Programs to display**: the list of programs is grouped by type. Under **All programs**, one fold per type (icon, name, selected of total, a button with `aria-expanded`) holds its program rows; a program with devices of two types is listed under both, like the type chips. Folded by default, except the types that hold selected programs (with **All programs** nothing is chosen yet, so all start folded); the user's choice wins while the editor is open. The **All types** chip and the type chips are unchanged.
- Card editor, **Programs to display**: the Type filter now has an **All types** chip first, like **All rooms** (same look, on while nothing restricts, a click clears the types and the programs picked and keeps the room). EN and FR.
- Card editor: the **Chart button** and **Chart open by default** switches sit in a **Chart** fieldset with a visible legend. The second one folds under the first (same fold as the rest of the card; `aria-expanded` and `aria-controls` on the parent switch, folded content inert) instead of being greyed when the chart button is off. No **Week** fieldset: the card has no week option to put in it.
- Card editor: the list of **Display** views depends on the number of selected programs. Two or more: **Compact list** and **Comparison**. Exactly one: Bars, 24 h dial, Double 12 h dial and Daily times. None: every view (nothing is drawn, and a forced choice would lose the pick while the user is selecting). When a change of the selection makes the saved view unavailable, it is replaced by the first view offered and a visible note says so; a card already saved that way keeps its view, shown with a note, and is not rewritten.
- Card editor: **List order** (and the personal order list) folds away, like the chart sub-option, when fewer than two programs are shown, and unfolds as soon as two are selected.
- Card editor: the question “One program only / Several programs” is removed. The card editor always offers **Programs to display** and the user can pick just one. A saved `program: <id>` keeps working unchanged in the card (same programs as `filter: {programs: [id]}`); the editor shows it as that selection and rewrites it to `filter.programs` only when the selection is changed there.
- Card editor: the **Show the schedules** switch is greyed, with the reason “Only for bars and dials.”, on the views that never draw that list (Daily times, compact list, comparison). Verified in `_scheduleList`: only bars, 24 h dial and 12 h dials use it.
- Card, Today's schedules view (`schedule_view: times`): the **Add a schedule** button of the empty day is removed (owner, 2026-11-21). A day with no schedule only says “Nothing planned today” and the setting of the rest of the time; schedules are added with the **Modify** icon of the device line. EN and FR.
- Bars editing strip, nothing selected: the reason of the greyed buttons now reads “Tap a gap or a schedule on the bar above.” (FR: « Touchez un espace vide ou un horaire dans la barre au-dessus. »), as they need a target (owner, 2026-11-22).
- Bars strip (compact setting picker): the pencil, bin and "+" buttons are no longer shown greyed for ever, since settings are managed in the Settings box and they can never be used there (owner, 2026-11-21).
- Nothing of the card or the panel is reserved to administrators any more (owner decision, 2026-11-21): the **Weekly Planner** sidebar panel is registered for everyone (`require_admin=False`) and no longer shows “Only administrators can manage the programs.”; the **Manage programs** link of an empty card and of the card editor is shown to everyone who can edit, and greyed with “Read only” otherwise (the “Admins only” reason is removed). Unchanged: the integration option “Only administrators can edit programs” (off by default).
- Schedule window, accordion: the headers of Mode, Settings and Schedules now behave the same, open or folded (the summary stays on one line with an ellipsis, same height, full text in the accessible name). Read only: the mode selector stays active to browse the other modes; the advanced options of the Mode panel stay greyed with “Read only”.
- Rights: everybody keeps their own Home Assistant rights, no more list of sensitive domains (owner decision, 2026-11-21). Saving a setting, a program, priorities or a day off is allowed only if the user could make each call in plain Home Assistant: control of every targeted entity, read access to value sources, and, for a non-administrator, no service registered as administrator-only. A plain user can now schedule a lock (as in Home Assistant); a user whose permissions deny a device is refused it. The error says “Your Home Assistant rights do not allow this action.”

### Fixed
- Settings of a program, schedule setting picker and **Replace everywhere by**: a setting aimed at another device (`target_entity_id`, for example a favourite position of a shutter) is no longer offered to a program that does not have that device (a vacuum no longer lists shutter settings). A setting the program already uses always stays. Settings without a target and scenes are unchanged.
- Resync dialog and its option text: the reason and the explanation say **At this time only** / **À cette heure seulement** (the name of the schedule without an end time on the screen) instead of “one-shot” / « ponctuel ». EN and FR.
- Card editor: the helper texts of **Chart open by default** and **Week open by default** no longer say “starts closed” while the switch is on (they say what the switch sets); the settings form says “Settings section” instead of “Settings panel”, which was confused with the side panel (found while writing the wiki).
- Integration options (French): the checkbox that gives the default of **Renvoyer le réglage en cours après un redémarrage ou un changement** was worded **Refaire … une modification**; it now uses the same words as the program sheet (the English text already matched). The README option tables follow, list the sidebar-link option and name the menu entry **Send the state to the devices again** (**Renvoyer l’état aux appareils**).
- Day off: the message under today's bar named the button **Schedule** (**Horaires**) while the button says **Edit** (**Modifier**); it now says “tap Edit (calendar icon), then Day off” (EN and FR).
- Wording: the message about moving an end-less schedule and the description of the **Apply now** service (EN and FR), and the README, used “one-time” / “ponctuel” / “one-shot”; they now use the name of the option, **At this time only** (**À cette heure seulement**).
- Setting editor: the field that chooses what the setting does was labelled **Setting** (**Réglage**), the name of the thing being edited; it now says **Action** (EN and FR), like **Offered actions**. The schedule form keeps **Setting** for the choice of the setting.
- Schedule window: the delete button at the bottom says **Delete the schedules of this device** when the program has several devices and only that device's schedules go (it said “Delete this program”, which was wrong there); it says **Delete this program** when the whole program goes (found while writing the wiki).
- Priority order: the programs that compete with no other keep their Up and Down buttons, greyed, with the reason “Nothing to rank here: these programs do not compete with another one.” (owner rule: nothing disappears, 2026-11-23).
- Accessibility (live review 2, 2026-11-22), card editor: the switches get a real accessible name (the label is slotted in the switch instead of an `aria-label` on its host), so Lighthouse no longer reports them.
- Accessibility (live review 2), undo bar: it stays 20 s instead of 6 s, waits while the pointer or the focus is on it, and sits right after the edited bar in the tab order.
- Accessibility (live review 2), bars editing: moving the focus from handle to handle no longer changes the selected schedule, so Delete, Split and Copy keep acting on the schedule being edited (arrow keys, Enter or a pointer select).
- Accessibility (live review 2), bars: the bar images (the Before and After of the copy-conflict dialog, the day-off week bar) say the times of each schedule, not only its names.
- Accessibility (live review 2), touch targets and contrast: the sun icons get a 44 px tap area, the hour axis no longer covers the tap area of the bar, and the placeholder of the device picker reads at 7.5:1 (was 4.35:1) in the dark theme.
- Accessibility (live review 2), small screens and motion: at 180 px the schedule window keeps its title and the **Program running** switch on screen, the 23:59 handle no longer widens the page at 320 px, the copy-conflict dialog opens on **Cancel** instead of **Replace**, and the scroll to a refused field is not animated when reduced motion is asked for.
- Settings form: Save is greyed, with the reason shown under the fields (“Give it a name.”, “Choose what it does.”, “Fill in the required fields.”), until the form is valid; before, it stayed active and only showed the error after a click (novice review, owner, 2026-11-22).
- Card, Today's schedules view: a paused program now says “Paused: the schedules are not applied.” instead of “Nothing planned today” and the rest setting, which wrongly suggested nothing was scheduled (novice and accessibility reviews, owner choice 2026-11-22).
- Card: the next change of the day always says “at 23:00” (not just “23:00”), so a novice cannot read it as a duration; the delete confirmation of a whole program now says it deletes the program and all its schedules; the greyed Cancel of the program editor says “Nothing to cancel: no changes.” (novice review, 2026-11-22).
- Accessibility (review 2026-11-22), Programs panel: the selected **List / Overview** button and the **Done** button use the white-text fill colour (contrast 3.3:1 became at least 4.5:1).
- Accessibility, card editor: the switches are a real 48 px target (the label part of the switch itself, so a tap on the padding toggles it).
- Accessibility, program sheet: the icon picker is named **Icon** (not the raw `mdi:desk`); it now shows a clear button (HA's own).
- Accessibility, bars and dials: the day zone says “Opens the editor” (FR « Ouvre l’éditeur ») instead of “Keep your finger down to edit”, which was wrong for the keyboard and the mouse; the visible touch hint is unchanged.
- Accessibility, schedule window: the read-only Week schematic is no longer seven tab stops (its sun markers keep their accessible names).
- Accessibility, Programs panel on a narrow screen: the page title (h1) follows the open sheet (the program name, or **New program**) instead of staying **Programs** above **Settings**.
- Card: **Chart open by default** now takes effect on every device. The editor raises a hidden counter, `chart_epoch`, each time the option changes; it is part of the card identity, so a chart choice saved earlier in any browser no longer wins over the new default. Closing or opening a chart afterwards is still remembered (owner, 2026-11-22).
- Bars editing strip: it no longer disappears when nothing is chosen on the bar or while the “This device / All” question is open: its buttons and settings are greyed with a short reason (“Tap a schedule or a gap on the bar.”, “Answer the question first.”). It is still hidden while a schedule is being dragged, so that the other day bars stay within reach.
- Schedule window on a wide screen (two columns): the week and the day chart stay on the right when the Mode or Settings panel is open (the right column used to be empty). On a phone they still fold with the Schedules panel.
- Schedule window at 360 px: a setting with a very long name (chip, summary, details) is cut inside its panel instead of widening the window with a horizontal scroll; its full name stays the accessible name.
- Schedule window: nothing disappears any more, and only one form is active at a time (owner rule, 2026-11-21). What cannot be used right now stays shown, greyed and disabled (`disabled` + `aria-disabled`), with a short visible reason that the element points to (`aria-describedby`), in full contrast outside the greyed zone. While a schedule is edited: the **Settings** box stays between Mode and Schedules (folded by default) with its controls greyed, the **Program on** switch, Add, Delete, the chart, the chart options, the holiday section, the mode options, the day-view “Whole week” button and the device chips stay shown and greyed, with “Finish the schedule first.”. While a setting form is open: the whole Schedules section, the week, the chart, Delete, the mode options and the Mode selector are greyed and inert (no focus, click, long press or keyboard), with one message at the top, “Finish the setting first.”; Escape on the schedule is ignored. Nothing typed is lost and the close confirmation covers both forms. Also kept shown, greyed with their reason: Duplicate of a new schedule (“Save the schedule first.”), Copy from another mode and Follow a mode when there is nothing to pick, or read only, or the mode follows another one; for a mode that is not the active one, the switch, the Settings box, “The rest of the time” and Delete; in the setting pickers of the schedule form, the pencil, the bin and “New setting” (“Settings are managed in the Settings box.”); the Delete button of a setting that is in use. In read only, the switch points to the read-only notice. EN and FR.
- Settings box (#82): the **Create a setting** button of an empty screen now opens the window with the Settings box unfolded and the form of a new setting already open (the schedule form no longer creates settings); the add button of an empty window reads **Add a schedule**. Closing the window (Escape, backdrop, close button, swipe) while the setting form or the schedule form has unsaved changes now asks first (once), with the same choices as abandoning a schedule edit; Escape on a modified schedule form asks too. Nothing changed closes silently. EN and FR.
- Card, bars view: the **Week** and **Today’s chart** buttons are now stacked, each followed by its own panel (Week, week bars, Today’s chart, chart). Before, when the two buttons wrapped on a phone, the week bars opened below the chart button.
- Adjacent schedules remain visually distinct even when they use the same setting and colour: a small vertical separator on bars and a radial separator on both clock layouts, including the schedule window and quick editing (#66). A continuous schedule is not split visually at noon on the double dial.
- Lights: the action **Turn on** now offers the colour, the colour temperature and the brightness (%) of the light once each, with no forced transition and no duplicate fields (brightness 0-255, named colours, hs/xy/rgbw). A service whose fields are all optional needs at least one of them, instead of forcing its first field. EN and FR.
- Program settings, **Devices** tab: each device shows its device name (Settings → Devices) with its type in brackets, for example “Bathroom shutter (Cover)”, and the entity name below when it differs; a short name such as “Bathroom” no longer reads like a room. EN and FR.
- Program settings: the **Modes** tab is gone (the modes are shared by every program and their hours are edited with **Edit** on the card); only General and Devices remain.
- Comparison view: the "Mode : …" line and the **Edit** button now share one row, which removes the empty band above the first day.
- On a phone, the schedule window in edit mode now fills the whole screen width: the two-column variant kept a 16 px margin on each side and left a strip of the dashboard visible on the right.
- Settings, **delete a setting that is still in use**: the box no longer ends on “Close”. It names the programs that use it and offers **Replace it everywhere with…** (chips of the other settings) then **Replace and delete**: each program is saved with the replacement (its own checks apply; the first refusal stops everything and the setting stays), then the setting is deleted. Its values for a device go with it. An open schedule window follows (its draft, its row, its revision). EN and FR.
- Schedule window, setting form (pencil): the form now has its own **Save the setting** and **Cancel** buttons, so it is no longer mistaken for part of the window's own Save. Save the setting saves it at once (it is shared by every program) and closes the form.
- Card, editor in a pop-up (for example a Bubble Card): the dialog opens in the browser's top layer (and, where that is not available, is sized to the box that holds it), so it is no longer cut off on the sides or hidden under the pop-up's header; the two-column layout now depends on the dialog's own width (736 px), not on the screen width.

### Changed
- Schedule window: the **Mode** section becomes the first panel of the same accordion, above **Settings** and **Schedules** (owner, 2026-11-21): three panels, one open at a time, the window opens on Schedules with Mode and Settings folded. The Mode panel holds the mode choice, the inactive-mode warning and the mode's advanced options (follow, copy from another mode); its header always shows the opened mode and whether it is active (“Home (Active)”, “Away · not active”), open or folded. Opening it while a schedule form holds unsaved changes asks the same single question; picking a mode still opens Schedules again. The notice of a mode that no longer exists stays above the accordion. Every header keeps one height (56 px): its summary stays on one line, cut with an ellipsis, the full text being the header's accessible name (the folded Settings header grew to two lines at 360 px). When a panel folds under the focused control (a mode just picked), the focus goes to that panel's header instead of the page. EN and FR.
- Card and card editor: nothing disappears any more (#85, owner rule 2026-11-21). The **Manage programs** entry stays on screen for those who cannot use it, as a greyed disabled button (an anchor cannot be disabled) with “Admins only” (or “Read only”), linked by `aria-describedby`. In read only, the program switch of the card points to the read-only notice. The Today’s chart button is left as is: it is absent only when the owner turns the chart off in the editor (configuration) or while the data loads. EN and FR.
- Programs panel: nothing disappears any more (#85). With no program, **Duplicate a program**, **Sort**, **Filter** and the narrow-screen **List / Summary** toggle stay shown, greyed and disabled, with “Create a program first.”; **Reset** stays shown and greyed with “No filter set.” while no filter is on. Each points to its reason (`aria-disabled`, `aria-describedby`). On a wide screen the List / Summary toggle remains absent (it does not exist there). EN and FR.
- Program editor: nothing disappears any more (#85). **Cancel** of an intact draft (“No changes.”) and **Delete** of a new program (“Save the program first.”) stay shown, greyed. **Undo** and **Redo** say why they are greyed (“Nothing to undo.”, “Nothing to redo.”, “Nothing to undo or redo.”). **Save** and **Delete** in read only now point to the read-only notice. In the compact, read-only setting picker (the strip of the bars), the pencil, the bin and **New setting** stay shown, greyed, with “Settings are managed in the Settings box.”. The text of Undo/Redo on a new program stays an icon with its name (exception: the control itself stays). EN and FR.
- Bars editing strip: **Clear** and **Copy to** stay shown, greyed, with “No schedule here.” when the selected range holds no schedule (#85). Left as is, on purpose: the day chip of the current day in the copy list (it is the source), the “now” target (absent when the current time is not on this day: absence of data), the long-press gestures. EN and FR.
- Schedule window: **Settings** and **Schedules** are now the two panels of one accordion under the Mode section (owner, 2026-11-21). Only one panel is open at a time and only the open one can be edited; the window opens on Schedules (on Settings from “Create a setting” or when no setting exists yet). A closed panel keeps its header, with its chevron and a short summary (the settings' dots and names; the number of schedules). The week, the chart and its options belong to the Schedules panel and fold with it. Opening the other panel while the open form (setting, schedule or “The rest of the time”) has unsaved changes asks once (“Yes, abandon them” / “No, keep editing”): No keeps the panel and what was typed, Yes drops the changes without saving; with no change it switches at once. Picking a mode asks the same way and opens Schedules. In a mode that is not the active one, or read only, Schedules is open and Settings can be opened to look, its controls greyed with the reason. This replaces the two-way lock added earlier the same day: “Finish the setting first.”, the inert Schedules section while a setting is edited, the greyed Settings controls while a schedule is open, the greyed Mode selector and the “Edit settings” fold are gone. The close confirmation now also covers a changed “The rest of the time”. EN and FR.
- Card, Comparison view (#58, owner decision 2026-11-21): back to **one day at a time with a row of day chips** (today by default, one choice only, Monday to Sunday plus a **Day off** chip), replacing the whole-week list, which was too long on a phone. The chips wrap at 360 px, are 44 px high and work with the arrow keys; the Day off chip is always shown and is greyed with a visible note under the chips (“No day off set.”) when no program has a day off. A bar or the day title still opens its day by a long press or Enter / Space, never by a plain click. EN and FR.
- Releases (#63): each release, and each beta pre-release (`0.30.0-beta.1`), carries `weekly_planner.zip`, built by the release workflow with the card inside; HACS installs that file. The card bundle is no longer in the repository: installing a branch or a commit gives no card, and the integration then starts with a warning in the log (schedules keep running, no card or panel). Manual install: unzip `weekly_planner.zip` into `custom_components/weekly_planner`.
- Docs and test (#76): an outside change to a device (user, another automation) stays until the next segment boundary, where the planner sends the new action without reading the device (SPEC 5.3, README, guide, reference); example 18 °C 10:00-20:00 then 17 °C 20:00-21:00, a change to 20 °C at 12:00 stays until 20:00. New engine test.
- **Settings are managed in one box between Mode and Schedules** (#75). Add, edit, delete and replace-and-delete of a setting move out of the slot form into a **Settings** box of the schedule screen. Closed, it only lists the settings that exist; **Edit settings** opens (animated fold) the controls, with the setting form's own Save / Cancel. The slot form and the rest-of-the-time editor only choose a setting. The box stays open while there is no setting yet, and is hidden while a slot form is open (one Save / Cancel pair at a time).
- **Programs are managed in the Programs panel only** (#59). The card editor keeps display options (title, programs shown, view, colours); creating, editing and deleting programs moved out of it, and the card YAML is unchanged. A card with no program shows a **Manage programs** link to the panel for administrators. EN and FR.
- **Priority is a rank, set by drag and drop** (#60). Programs that share a device compete (grouped transitively; schedules and modes are ignored). Their priority becomes a rank 1, 2, 3… (1 wins, no upper limit; `priority` is unchanged in YAML and the WebSocket API) and the number field is gone. The Programs panel has a **Priority order** screen (one block per group, drag by the handle or use the up/down buttons, saved on drop; an "Order saved · Put it back" banner stays at the bottom until the next move, and a **Done** button closes the screen; the entry button reads "Priority order: who wins when two programs drive the same device"); the program editor shows a collapsible "Shares a device with N programs · 2nd" block (a moved row is tagged "not saved" until Save) with the same reorder, saved with the program. A program that starts competing goes last (merged groups are interleaved by rank). Storage is renumbered once on upgrade (3.3), order unchanged; new command `weekly_planner/program/priorities` and optional `group_order` on `program/save`. EN and FR.
- Programs panel: the list screen has an **Actions** section (**New program**, the new **Duplicate a program**, **Priority order**) and a **Program list** section; on a phone a **List | Summary** toggle (FR “Liste | Aperçu”) next to the section label swaps the rows for the Weekly Planner card itself as a compact list, for the programs the list shows, in the same order and with the same filters, schedules editable, without leaving the screen (the actions, **Sort** and **Filter** stay); on a wide screen the summary fills the right column while no program is open, and the top of that column is titled **Summary** (FR “Aperçu”) or, with a program open, **Settings** (FR “Réglages”). The priority button no longer looks like a program. Two separate buttons on the list open their own window: **Sort** (creation order by default, name or priority) and **Filter** (type, room or no room, device; each is a section of an accordion: opening one closes the others); the list says how many programs are shown and **Reset** clears the filters and keeps the sort. **Duplicate a program** opens a screen where you choose one program and press **Duplicate**: the copy, named “Copy of <name>” (“Copie <nom>”, numbered if the name exists), keeps the devices, settings and schedules, is saved at once, goes last in the priority order and appears at the very end of the list. The Duplicate button of the program editor is gone. EN and FR.
- Program editor: **Program room** is now a choice list (the Home Assistant rooms, the rooms programs already use, and **Another room…** to type a new one); bold labels **Priority** (above the shared-device block) and **Other settings** (above Reapply); the sentence “This section is for the person who installs or manages the card.” is removed from the editor. EN and FR.
- Folds and accordions now **animate** when they open and close (the height slides; native “details” blocks too where the browser supports it), and the week, chart and compact-list details, the copy panel and the per-device value box fade in. Nothing moves when the system asks for reduced motion. The advanced-options and service folds are drawn while closed (hidden from the keyboard and screen readers) so they can slide shut.
- Schedule window, **Mode** section: the green “Active mode: these schedules apply now” notice is gone (the active mode is already marked in the list); the blue “This mode is not active” notice stays. EN and FR.
- Schedule window: while a setting is being edited (its own **Save the setting** / **Cancel** buttons are showing), the **Save** and **Cancel** of the schedule, and of “The rest of the time”, are disabled until the setting form is closed. EN and FR.
- Tooling: dead-code detection (`npm run deadcode`, `scripts/deadcode.py`, #64): one read-only list of unused code, code used only by tests, needless exports, unused parameters and imports, unread translation keys and commented-out code, with a whitelist for what Home Assistant or Lit call by name. The first pass removed about 300 lines of unused code and 23 unread translation keys, with the tests that only exercised them; nothing visible changes.
- Tooling: the card coverage floors are 90 % statements, 80 % branches, functions and lines, **for each file** and for the total (`frontend/vite.config.ts`). Tests added for the history loading and life cycle of the chart, the day-off section, the choice and pause dialogs, the history cache and the page reload. `npm run test:all` (tests with coverage) and `npm run mutation:all` (Stryker and mutmut) run each suite from `frontend/`.
- Card, all layouts: a plain click or tap never opens an editor any more. On a bar it only reminds “Press and hold to edit”; the quick edit in place starts with a long press (mouse too) or the keyboard; the full schedule window opens with the icon at the top right of each program. The rows of the “Daily times” layout are plain text. EN and FR.
- Card editor, **Programs to display**: the block reads in one order, intro, **Room** (single-choice chips, “All rooms” first, like the types), **Type** (chips), then the **Programs** list that starts with the **All programs** switch (“On: the card also shows the programs you create later”). Several rooms can be chosen (the chips add and remove rooms; in YAML `filter.area` is one text or a list); the type chips and the program list are limited to the chosen rooms and the other programs keep their state. The room help now says where a program is filed (Program settings → General → Program room). “Room” no longer says “optional”, the field “Day layout” is called “Display”, and every form label has one size (14 px, bold) with the help text below in normal weight. EN and FR.
- Card, rooms: the room filter of the card editor, the filter itself and the headings of a list sorted by room merge the spellings of one room (`bureau` and `Bureau`; case, accents, `_` and `-` are ignored) and show the Home Assistant room name when a program’s room text is the id or the name of a Home Assistant area (`chambre_celine_manu` appears as “Chambre Céline Manu”). Choosing such a room stores the area id; older card configurations still select the right room. Nothing stored in the programs changes.

- Card, compact list: each device takes two lines (its name, then in small type the next action and its time), without the separator line between devices; the word shared by every device of a group (“Volet …”) is dropped from the line, the full name stays in the tooltip and for screen readers. Sun icons on the bars give the sunset or sunrise time the server computed (the same for every device on a given day), then “plus up to n min at random” when the schedule has a random delay. Each device line reads “Close at 4:55 pm” (not “next: …”). The “keep your finger down to edit” reminder shows for the first 5 taps and stays 6 s; the edit icon of each program carries the word “Edit” under it. In the bars view the day-off row only appears for a device that has a day-off setting (the Comparison view says “like a normal day” for the others). A screen reader, Switch Access or the voice command “click” opens the quick edit of a bar like the Enter key does. In the Comparison layout, a bar tells a screen reader its stretches and times, the name column follows the text size, and the button reads “Edit” and the choice screen “What do you want to edit?”. EN and FR.

- Card, sun icons: the tooltip is shorter and on two lines, the device name on its own first line when there is one, then the sun time (“Sunset · 4:54 pm”), then “+ up to 30 min at random” (FR “+ jusqu’à 30 min au hasard”). It no longer runs off a phone screen. EN and FR.

- Schedule form: the **Advanced options** (sun time, limits, random delay) of the start now sit right under the start, and those of the end under the end, instead of one block after “End” that mixed the two. A new schedule has **One-time** (FR “Ponctuelle”, formerly “No end”) selected by default, under a section now titled **Duration** (FR “Durée”, formerly “Fin”) (it ran one hour before); the end is added with “Until…”. EN and FR.

### Added
- New card layout `schedule_view: compare` (“Comparison”, #58): the **whole week** for the whole card, one group per day Monday to Sunday with the day name as its title (today in bold, with the “now” line on its bars), one bar per device with every program mixed (in the order of the card’s `sort` and `order` options, devices of one program together). A bar or a day title opens that day in the schedule window by a **long press** (mouse included) or Enter / Space, never by a plain click, which only shows the “Keep your finger down to edit” hint (like the bars and the Schedules list); when editing is not allowed the rows are not buttons. An icon at the top right opens a choice of the program to edit. The bars of a paused program (or of all programs when they are suspended) are greyed and say “paused”; a **Day off** group closes the week when a day off is switched on for a program of the card, with an empty “not configured” bar for the other devices (a copied day shows its bar and “like Sunday”). Choose it in the card editor (“Display”) or in YAML. EN and FR.

## [0.29.0] - 2026-11-14

### Added
- Day off on the card (#54): when today is a day off that changes a program, a line under “Mode” says “Day off today: Sunday’s schedule” (or “own schedule”); today’s bar, today’s week row and the Daily times view show what really runs, and are not edited in place that day (the header calendar icon still opens the window). New collapsible **Day off** section in the schedules window (hidden without a day-off entity), at the end of the Schedules box, after the list of schedules (never inside the form of one schedule: a day off can hold several schedules): one switch “Different schedule on days off” (off = normal day, the setting is kept in memory and comes back when the switch is turned on again; on for the first time = Sunday’s schedule), then “Same as: [day]” or “My own schedule” with a midnight warning; read-only for a mode that follows another. After a novice review: the form of an own schedule is titled “Day-off schedule” and has no weekday buttons, deleting an own schedule asks first (“Yes, delete it” / “No, keep it”), a line under the week says when today’s row shows the day-off schedule, and the note under today’s bar says where to change it (the copied weekday, or the Day off section). Nothing is lost when you change your mind: “Same as” keeps your own schedules in memory, so the switch and the two choices ask no question. The Day off section is shown for every mode, active or not (each mode has its own setting). A day off that copies the real weekday changes nothing: no lock and no note that day. When a mode has a day-off setting switched on, the week schematics (schedules window and the card’s Week block) show it as an eighth row, “Off” (« Férié »), under Sunday; the row is display only and a schedule that passes midnight stops at 24:00 in it. EN and FR.
- Day off (“Jour férié”, #54), server side: one optional entity for the house (`binary_sensor`, `input_boolean`, `switch` or `calendar`, with a box for an entity that is on during working days, such as Workday), set in the integration options by an administrator. Each mode can have a day-off setting (`holiday`: same times as a weekday, or its own day, per-device schedules allowed) that replaces the weekday on a day off; a mode that follows another uses the day off of its source. Yesterday and tomorrow are always normal days and nothing crosses midnight next to a day off. Only the on/off value counts; unavailable keeps today’s value; a change waits 30 s; just after midnight, programs with a day-off setting wait up to 2 minutes for the entity. New websocket command `weekly_planner/program/holiday`; the snapshot gains `holiday_entity`, `holiday_invert`, `holiday_today` and a per-program `status.holiday`; `preview` returns `holiday` for the date. Repair issue when the entity is missing. Configuration file: `holiday_entity`, `holiday_invert` and `holiday` per mode. A day-off setting can be kept without being applied (`off: true`), and a copied weekday can keep the own day written before (`day` beside `copy`).
- Integration options: the mode selector, the day-off entity and its working-days box sit in one sub-section, **Mode and day off** (EN/FR), below the general settings. Nothing changes in what they do. The box is labelled “This entity is on during working days, not on days off” and its help says to leave it unticked when in doubt; the help of the day-off entity gives examples instead of entity domains. Text of the sub-section: the mode has priority over the day off, which only applies to the current mode (when the mode changes, the new mode uses its own day-off setting).
- Integration options: saving them (for example to choose the day off entity) no longer asks “Default mode” again when the mode selector is unchanged and the saved default mode still fits; the question is asked only for a new or changed selector.
- Order of the card list (#55): option `sort` = `type` (default), `area`, `name` or `custom`, and `order` for the personal order, set in the card editor (“List order”, with a drag handle and move up/down buttons). Types are named by Home Assistant (raw domain as fallback) and sorted in the card language; rooms A→Z with programs without a room under “Others”; a small heading above each type or room. Cards without the option now show the type-then-name order. The list orders programs (what the card shows); a program’s type is that of its first device.
- Resynchronise the devices after an outage (#52): a global step in the integration options (administrators only, never on the card) first lists what would be sent and what is left alone, and sends nothing before you confirm. Expected state: the running timed schedule, or the last one-shot started less than 24 h ago unless a person changed the device since (read from the history); paused or off programs are ignored; one spaced command per device, never the same command twice. `weekly_planner.apply_now` follows the same rules and returns the entities sent and skipped.
- New card layout `schedule_view: times` (“Daily times”): today as a plain list, one row per time with its setting, until when and a “Now” mark; a row opens today in the schedule window when editing is allowed (#51); the header calendar icon opens it too, and only an empty day keeps an “Add a schedule” button. After the review by the novice tester: neighbouring stretches of the same setting are one row; sun rules in words (“30 min before sunset”, “at sunset”); “varies, a few minutes apart”; every text at least 16 px with a darker secondary grey; the header calendar icon (no text button under the list); an empty day says “Nothing planned today”; a failure says what to do and offers “Try again”.

### Changed
- Card, Week block: each day row is a 48 px touch row filled by a taller bar (44 px instead of 28), with 4 px between two bars instead of 26; Saturday and the day-off row stand slightly apart; the name of today is level with its bar. In the schedules window, day names are level with their bars on every row.
- README (English and French) rewritten as the page HACS shows before an install: what it does, requirements, installation with the My Home Assistant buttons (HACS and manual), first program, options summary, entities and actions, examples, updating, known limitations, troubleshooting, removal. The integrator reference moves, text unchanged, to `wiki/REFERENCE.md` (English) and `wiki/REFERENCE.fr.md` (French); development notes move to `CONTRIBUTING.md`. `hacs.json` drops `render_readme`, a key HACS no longer lists.
- Mode recipes (wiki, French): new recipe 6, a "Jour férié" toggle (`input_boolean`) used as the day-off entity, with an automation that turns it off at midnight and a variant that adds the public holidays calendar.
- Schedule form layout: Days first (Mon…Sun and the All days / Weekdays / Weekend shortcuts), then the Start and End times, then the “Advanced options” fold (before the setting picker), which holds the Sunrise / Sunset chips with their time limits and the random delay for each boundary (it opens by itself when the slot already uses one).
- Schedule window: the mode select stays enabled while a schedule is being edited. Picking another mode abandons the edit, after a “Abandon the changes of this schedule?” question when something was changed (declining puts the select back).
- Every time shown on the card follows the Home Assistant time format (`locale.time_format`): 12 h gives am/pm (“7 pm”), 24 h gives “19:00” (French keeps “19 h”), “language” keeps the previous per-language look. Chart ticks and tooltips, the day dial, the editor and the “Daily times” list included; no new option, stored data and engine unchanged (#53).
- Daily times: a random start reads “around 7:05 am” (“vers 7 h 05”) with “varies, a few minutes apart” kept; a row already over today is dimmed and says “done” (“terminé”); the header calendar icon is always shown, as in every other view. On every layout the header says “Next: …” (“Ensuite : …”) instead of an arrow, and the “Week” button has a calendar icon.
- Storage minor version 2: a file saved by a newer Weekly Planner is refused (entry not loaded, file untouched) instead of losing what this version does not know. Going back to 0.28 or older: restore `.storage/weekly_planner` from the backup taken before the update (0.28 ignores the day off and refuses to save a program that has one).

## [0.28.0] - 2026-11-09

### Added
- A pause can last hours: a “1 hour” chip and an hours field next to the days field in the pause dialog; the `weekly_planner.pause` action takes `days` and/or `hours` (1 hour to 365 days).
- Quality scale: Bronze badge in both READMEs (self-declared), kept as a permanent project rule.
- A mode can follow another one, per program and per mode (`follows`): its schedules are those of the source at all times, with no chain, no loop and not itself. New websocket command `weekly_planner/program/mode_follow` (`follows: null` stops following and keeps a copy). The schedules screen has a “This mode follows” choice, tabs show “follows <mode>”, editing a following mode asks to edit the source or stop following, and the card bars of such an active mode are read-only. When the source is deleted the following modes keep a copy of its last schedules with a notice for a week; renames update the links. Configuration file: `modes: {Name: {follows: Other}}`.
- Schedules screen: mode tabs are real tabs (no check mark), the active mode carries an “Active” badge, and a mode that is not active shows a clear warning that says which mode is active and when these schedules will apply.
- Global mode chosen by an external selector: one optional `input_select` or `select` entity, set once in the integration options (with a default mode among its options), gives the active mode of every program; its options are the modes. Weekly Planner only reads it and never changes it. Without a selector there is a single mode, the default mode, and the card shows no mode. When the selector is unavailable or has an unknown state, the last valid mode is kept (a log line when it is lost, one when it returns); with no valid mode known yet, the default mode applies. A program with no schedules for the active mode applies “the rest of the time” and shows “No schedule for this mode”. The suspension of all programs stays separate and wins over the mode.
- Card: the active mode is shown once on top (“Mode: …”), as text, in both the per-program and list views; the mode is chosen outside Weekly Planner.
- Schedules screen per mode: a “Mode” drop-down (the selector options, then the modes the selector no longer offers, marked “no longer exists”); it opens on the active mode, says “This mode is not active” for another one (editing it never activates it or resends actions) and offers “Copy from another mode” (with a confirmation when the open mode already has schedules). The mode management of the program settings (add, rename, copy, delete, manual choice) is gone.
- Mode rename detection: when exactly one selector option is renamed (same number of options, same order, a single difference), the schedules of every program follow the new name, the change is logged, “The mode X was renamed to Y” is shown in the schedules screen with Undo and OK buttons for a week. Any other change is never guessed: the old mode stays (marked “no longer exists”), nothing is erased, and a repair issue and buttons in the schedules screen propose each new option (or “No, delete it”).
- Configuration file: `mode_selector` and `default_mode` at the top level, and per program `modes:` keyed by mode name (the first mode is the one used when there is no selector). The former `profiles:` list is still accepted when importing.
- Card: a program with several devices shows one device at a time, chosen with tabs (one per device, the chosen one checked, arrow keys); the choice is kept per program while the card is open.
- Self-declared Bronze level on the Home Assistant Integration Quality Scale: `quality_scale.yaml` with a consistency test, an uninstall section and an action field table in both READMEs.
- Timed pause of a program (backend): `weekly_planner/program/pause` (1 to 365 days, or `null` to resume), services `weekly_planner.pause` and `weekly_planner.resume`, `paused_until` on the program, its status and its switch attributes; the program resumes by itself, even after a restart.
- Card: pausing a program (switch on the card or in the schedule screen) asks for the length with big buttons (1 day, 7 days, a number of days of your own, no limit); a paused program shows “Paused until <date, time>” instead of “Disabled”, and the switch resumes it without confirmation.
- Agent documentation shipped with the integration: `AI_GUIDE.md`, a validated annotated `example.yml` and a root `llms.txt`, so an AI agent can discover, configure (YAML file) and verify an installed release.
- Programs are mirrored in `/config/www/weekly_planner.yml`: written after every save in the card, re-imported when edited by hand (validated like the card; an invalid file changes nothing and raises a repair issue). The file is public at `/local/weekly_planner.yml`.
- Schedule bars and circular arcs show setting names and complete times on hover and keyboard focus, selected or not. The now marker has a wider hover area and a live minute-updating time tooltip, without intercepting edit gestures.
- Selected schedule bars and circular views show their start and end times, updating live while dragging, with resolved solar times, overnight and one-shot labels, matching tooltips and accessible labels.

- Card: every notification, banner, message and block-level error shares one look (rounded block, thin border in the tone colour, light tinted background, icon on the left, normal-coloured text) from the new shared stylesheet `frontend/src/styles.ts`; a "Mode active" success block and an information block for a mode that is not active replace the old pill and warning.
- Card: schedule and setting editors fold their technical controls (sunrise/sunset, random delay, time limit, target entity, value sources, per-device value) into one "Advanced options" fold that opens by itself when it is in use; the same fold replaces "Options of the mode".
- Accessibility (WCAG 2.2 AA, audited and re-checked): dialogs trap focus, make the page behind inert and give focus back to the opener; row editors keep focus and Escape closes the editor first; confirmation dialogs are alert dialogs; the dialog title is no longer a hidden control; colour swatches have names, a 44 px hit area, a custom-colour swatch and arrow keys; buttons and bar zones name their device; the hour axis and chart texts no longer sit inside buttons; the page reflows at 320 px; day buttons are 44 px; one 2 px focus ring everywhere; colours derived from the theme reach 4.5:1 for text and 3:1 for controls in light and dark.
- Pause dialog: "Until when?" with "Until resumed" / "For a set time", the custom hours and days fields follow the chosen chip, and a program paused without end shows "Paused".
- Mode actions (selector settings, resolving a missing mode, undo and dismiss of a rename, make a mode follow another) follow the same rights as saving a program: everybody unless "Only administrators can edit programs" is on.
- Options: "Alert me if a setting cannot be applied because the device has been unavailable for more than … minutes" and "Wait before applying a change of condition" (with helper texts and the unit in the field); the notifications of the engine follow the language of Home Assistant.
- Service errors ("Unknown program", "A pause lasts…", value-source errors, "not loaded") are translatable exceptions (`translation_key` + an `exceptions` section in `en.json` and `fr.json`), and the reason added to a failure notification follows the language of Home Assistant.
- Programme switch at the top of the schedules screen, named "Programme actif" (FR) / "Program on" (EN), before the "Mode" and "Schedules" frames; a "Mode" select replaces the tabs; the deletion dialogs say "Yes, delete it / No, keep it"; the bar strip says "Erase" and "Copy to other days".
- The switch text of the schedules screen for an open-ended pause is "En pause" / "Paused", as on the card (it was "À l’arrêt" / "Off").

### Changed
- BREAKING: the mode is now global. The per-program `select` entity is removed (it is deleted from the entity registry at start-up) and a repair issue `modes_now_global` names the programs concerned. The per-program `mode_source`, the program `active_profile`, the websocket mode-choice command and the `weekly_planner.set_profile` action no longer exist. Update automations, scripts and dashboards that called `select.select_option` on a program select entity: act on the mode selector entity instead (`input_select.select_option` or `select.select_option`), whose options are the mode names.
- Migration to the global mode: modes are matched to the selector options by name; when all programs followed the same entity through `mode_source`, it becomes the mode selector (otherwise set it in the integration options); the default mode is the mode that was active in the first program, and each program’s first mode, which holds the schedules of the default mode, takes its name unless a mode already has it or it is already named after another known option; modes that match no option are kept as they are, marked “no option” (nothing is erased automatically).
- `switch.py` and `select.py` share one entity base in `entity.py` (no change to unique IDs, names or entity IDs).
- Solar schedule times: an optional “Limit the time (not earlier / not later)” checkbox reveals the earliest/latest fields independently for start and end. Existing limits keep it selected; clearing it removes both limits (#39).
- `ConfigFlow` options: the delay and the stability fields are number selectors (minutes); the configuration store exposes `async_flush_config()` instead of an internal call.
- Wording: the day chart legend reads "Planned / Measured / Requested", the main card list shows "next:", the mode select reads "same schedules as …" and "no longer exists", the unavailable-mode notice says "in the list of modes", and a technical error is shown as a plain sentence.

## [0.27.0] - 2026-11-02

### Added
- Day chart: nonnumeric schedule settings appear as named, setting-coloured bands in a separate Schedule row, including active defaults, aligned with zoom and multi-day panning; numeric settings keep their staircase (#42).
- Optional display names for each extra chart source, shared across legends, state bands and tooltips; clear the name to use its Home Assistant name (#41).
- `Release` workflow: after a merge into `main` it creates the tag and the GitHub release from the CHANGELOG (fails on version mismatch, skips an existing tag).

### Changed
- The program bands row no longer repeats a small "Programme" label above the bands (the legend already names it).
- Chart legends identify the plotted quantity using Home Assistant field/class translations and the plotted unit, with generic fallback labels (#41).
- Removed the "Drag to browse · Pinch to zoom · Shift + drag to select" help line under the chart.
- The chart-options panel (extra entities) is offered in the schedule window only; the dashboard card no longer shows the selector but still draws the chosen curves and bands (#37).

### Fixed
- Day chart: midnight and day-end align with schedule bars on the dashboard and in the schedule window; extra axes and program/source bands share the same horizontal geometry.
- An action the device accepted but ignored (e.g. a virtual thermostat whose radiator is unavailable) is now verified once after 8 s and sent again when the entity changes, at most every 60 s and 10 times; a manual change is never forced and the program status reports `verification`.
- Schedule window (#41): chart options sit in the left settings column on desktop and keep their phone order, sharing the chart’s loaded history and unit without extra requests.
- Device legends distinguish the measured attribute from the requested and planned attribute, including current versus target temperature. Alias save errors identify schema refusals and expose other server error details; regression tests cover save and readback.
- Day chart (#40): one legend below the date navigation, with device curves before extra sources; percentage axes stay at 0–100, and numeric on/off sources explain their 100/0 mapping in English and French.
- Day chart: show a filled marker at midnight for the setting already in effect, including a slot carried from the previous day; hollow markers still identify returns to the default setting.

## [0.26.0] - 2026-11-01

### Added
- Chart options shared in Home Assistant per program and device (#37): add any entity as a recorded numeric curve or selected-state band. Numeric curves share scales by unit (one left and up to two right axes), with stable colours and an explicit refusal of a fourth unit. State bands support multiple highlighted states, translated labels and distinct gaps for unavailable data. Choices persist independently of the displayed day or mode, preserve missing entities/states, save automatically on fresh data with one conflict retry, and respect read-only access. External histories use a bounded, connection-scoped batched cache, follow the visible dates and pan/zoom, and never extend into the future. A display-only save pushes the new options without re-evaluating schedules or sending device commands.

## [0.25.0] - 2026-11-01

### Added
- Card charts scroll continuously across days with one finger, a mouse drag, horizontal trackpad scrolling or arrow keys (#36). Zoom stays unchanged while panning; Shift + drag selects a zoom range and pinch/Ctrl + wheel still zoom. Visible dates, previous/next period buttons and Return to selected day keep navigation clear. Each visible local day loads its own bounded history and resolved device preview, respecting 23/25-hour days, ignoring stale responses and never loading future history.

## [0.24.0] - 2026-11-01

### Added
- Card: edit schedules directly on circular and double circular views (#35), with the same touch/mouse entry, 44 px handles, 15-minute dragging, whole-slot movement, setting selection, splitting, copying, device-scope confirmation and Undo as day bars. Noon endpoints stay on their corresponding rings; dragging through midnight does not jump.

## [0.23.0] - 2026-11-01

### Fixed
- Card: in a program with several devices (for example a thermostat and a cover), a slot whose action the device cannot take (a "set target temperature" setting on the cover) was drawn on that device's row although the engine ignores it. Bars, day view and chart now apply the engine's rule: a slot is drawn on a device only if its action (the device's own value, else the setting's) is accepted by that device and by its allowed services. A device with only such slots shows an empty bar, like a device without a slot.

### Added
- Independent schedules per device inside one program (#34). A slot may now target some devices of its program only (optional `entities` list; absent = every device, including ones added later). Stored data stays valid as it is: no migration, no storage version change. Server: two slots may overlap in time when they target different devices (the overlap check works per device pair and names the device, `overlapping_slots:<device>`), new refusals `empty_slot_entities`, `duplicate_slot_entity`, `unknown_slot_entity`, renaming an entity rewrites the lists, removing a device from a program removes it from every list in every mode (a slot left without device is deleted). Engine: each device runs only the slots that target it (priority between programs is decided among those slots only), one-shots and catch-up are per device, the next action is per device, and the random delay keeps its draw when a slot is split (`seed`). The preview gives a per-device list (`by_entity`) as soon as a program uses lists. Card: each device row shows only its own slots (bars, week, schedule screen, chart, setting choices). The schedule screen opens on the device it was opened from, with one chip per device (icon and name from Home Assistant); a new slot belongs to that device and "Also for: …" (fr: "Aussi pour : …") adds other devices, offering only the devices the chosen setting really acts on (the line is hidden when there are none). Editing a slot shared by several devices, in the screen or on a day bar, always asks one question with the real names: "Only <device>" / "All devices (N)" or "<device> and <others>" (fr: "Seulement <appareil>" / "Tous les appareils (N)"), plus "Change nothing" on the bar (fr: "Ne rien changer"); "Only <device>" splits the slot (the other devices keep it unchanged, same random-delay seed) and copies that become identical again are merged back. A shared slot row reads "Also: <names>" (fr: "Aussi : …"). "Create a setting" is shown per device without a slot it acts on. "Delete" in a multi-device schedule screen removes only that device's slots. Bar undo restores only the slots the edit wrote, keeps another device's change made meanwhile, and says so when it cannot undo. A skipped next change names the device and the action. Program settings: removing a device asks with the number of its own slots; an added device gets a note that it follows the shared slots; taking a command off a device offers to remove it from the slots it can no longer run (only those this change broke). A mode copy keeps the device lists.
- Card, day chart: zoom of the time axis. Pinch with two fingers on a phone (one finger then pans, the page still scrolls vertically), drag a range with the mouse, Ctrl + wheel, double click, or the `+` `-` `0` and arrow keys. Axis labels adapt (3 h down to 5 min), the window is at least 30 minutes and stays inside the day, data outside it is clipped, and a "Reset zoom" button (fr: "Réinitialiser le zoom") with the visible window appears only while zoomed. The zoom is forgotten when the day changes.
- Card, day bar: a slot can be moved as a whole. In edit mode, drag its body (or press and hold, then drag, also from the handle zones or in the same gesture that opened the edit mode): it keeps its duration, moves in 15-minute steps, stops against its neighbours and the day edges, and is saved on release with Undo. Dragged onto another day bar of the same program and device (week view) it moves to that day at the same time; an overlap there is refused with a message. Sun-based times shift by their offset; one-shots, slots crossing midnight and sun times with limits are refused with a message. Not available between devices.
- Card: a device with no setting at all in the active mode of its program shows one primary "Create a setting" button (fr: "Créer un réglage") instead of its empty bars; it opens the schedule screen straight on the new-setting form. Hidden when the user cannot edit or the card is read-only. In the schedule screen, an empty program's add button reads "Create a setting" and is filled.

### Changed
- Saving a program re-sends an action only to the devices whose current setting or target changed (it used to re-apply the whole program): editing a cover's slot no longer re-sends the thermostat setpoint nor overrides a manual change on it (#34).
- Card wording: the "rest of the time" row reads "The rest of the time: leave as is" (fr: "Le reste du temps : on ne touche à rien") when nothing is set; the solar buttons read "Sunrise" / "Sunset" in full (fr: "Lever du soleil" / "Coucher du soleil"); a setting used by other programs says "Also used by: <programs>" (fr: "Aussi utilisé par : …") instead of "Shared"; the confirmation after a change on a day bar reads "Saved · Undo" (fr: "Enregistré · Annuler"); the right end of the hour axis of bars and charts reads "24 h" instead of a second "0 h".
- Sunrise, sunset, dawn and dusk times are no longer rounded down to a 5-minute step: a solar slot starts at the exact computed minute (event, offset, earliest/latest limits, seconds dropped: a sunset at 16:17:12 starts at 16:17), then its random delay if any. Bars, previews and the "Today" time in the form show the same minute. Moving a slot or converting a sun time to a fixed time in the card also keeps the exact minute. Stored data needs no migration. Solar actions now run up to 4 minutes later than before. Only if the update restarts Home Assistant in the few minutes between a solar time's old rounded start and its new exact start: the "rest of the time" setting is applied until the new start, and a solar one-shot already sent may run once more.
- Card, slot action bar: the scissors button now reads "Split in two" (fr: "Couper en deux") with the `mdi:arrow-split-vertical` icon and a hint, grouped apart from "Copy to…" (`mdi:content-copy`, grouped as "On other days"), so that splitting a slot in time is no longer mistaken for copying it to other days.
- Card editor, programs to display: the list now shows each program once, with a single switch and its devices (names and type icons) underneath, instead of repeating a program under every device type. Quick selection by type is a separate "Select all by type" row of chips (with distinct-program counts). The mode "Several devices" is now "Several programs" (fr: "Plusieurs programmes"). Configuration keys and YAML are unchanged.
- Tooling only: frontend dev dependencies bumped together (vite 8, vitest 5, @vitest/coverage-v8 5, TypeScript 7) and `npm audit fix` applied. Pillow stays at 12.3.0 (pinned by homeassistant 2026.10.3). New component and editor tests raise the frontend coverage floors to 80 % statements and lines, 60 % branches and functions.

## [0.22.1] - 2026-10-31

### Changed
- Day chart: values that are set (cover position, light brightness, switch, requested temperature) are drawn as a staircase: a value holds until the next recorded change, then jumps vertically at the change time (and is held up to now), instead of an oblique line between sparse history points that made a shutter that opened at 9:30 look like it opened progressively from midnight. Measured values (probe temperature, numeric sensors) keep a continuous line through the recorded points.

### Fixed
- test: make the CI Python suite deterministic: performance operation counts are taken at fixed simulated times (day and night bounds) instead of the real clock, and the engine/reference trace records events with a loop-side `@callback` listener instead of an executor job (fixes CI failures between 23:00 and 02:00 Brussels time and a random "step N, events" flake).
- Card editor: the notice "Program updated on all cards." no longer appears after creating a program (only the "created and selected" banner does); it shows only after updating an existing program and is cleared when switching program or tab.

## [0.22.0] - 2026-10-31

### Added
- Schedule screen: a bin button next to the pencil deletes the chosen setting after a plain confirmation (it disappears for every device). A setting still used by a program is refused with the names of those programs.

### Fixed
- Create program: "The name is required." now appears under the Name field (focused and highlighted), the missing-device message under the device picker, and a server error just above the Create button; errors are 16 px, higher contrast, and clear when the field is edited.
- Create program: after creating, the card editor selects the created program in the mode in use (Single program: `program` set to it; Filtered list: added to the list so it is shown) and "Program to edit" points to it, even if a data update arrives late. In Home Assistant the choice was undone at once (the YAML kept the old `program` or id list, the selector went back to the old program): the edit dialog handed the editor its previous card config again; the editor now keeps its choice and sends it again.
- Day chart: the shading of the periods when the device was on was missing under a setting without a number ("Turn off", "Close") while the legend still named it, was only a few pixels high when the planned value sat at the bottom of the axis, and was missing outside any planned setting. It is now a full-height translucent band with a solid strip along the time axis, in one colour that stays visible in light and dark themes, drawn under the curves and at least 3 px wide.
- Day chart: a cover counts as active while it is open or moving (not only during the seconds it moves).
- Day chart legend: "On or open" with a swatch identical to the band (was a grey square named "Active").

### Changed
- Solar time form: the limits are now labelled "Au plus tôt à" / "Au plus tard à" ("Not earlier than" / "Not later than"), with a plain sentence giving the actual time and today's result.
- The random-delay help is one plain sentence ("Chaque jour, démarre au hasard entre 18:00 et 18:15.") instead of repeating the solar time and its limits.
- Card: settings are edited per program in the schedule screen only. The card no longer has a global "Settings" dialog.

### Removed
- Card: the "Settings" button at the top right of the card header, and the blank band it left above the first program. The header now appears only with a title or the vacation chip.

## [0.21.1] - 2026-10-31

### Fixed
- Schedule screen: an overlap error now says the day, the two schedules and their times instead of "Two schedules overlap." (French and English).
- Duplicating a schedule that would end after midnight keeps its length and ends at 24:00 instead of producing an empty copy.
- Card: the "now" clock above the day bars no longer touches the text above a long row.
- Stale spec reference in the gesture helpers.

## [0.21.0] - 2026-10-31

### Added
- Card: a collapsible "Chart" button under the week bars of each device shows the day chart without opening the schedule screen. Collapsed by default (no history is read while collapsed); the choice is remembered in the browser. Hidden when the card option "Show the chart" is off. The new card option `chart_collapsed` (default `true`) sets the initial state when the browser has no saved choice.

- Card YAML: `filter.programs` and `program` accept a program name as well as its ID (`filter: { programs: [Bureau, Lampe du salon] }`). An exact ID wins; otherwise the name matches ignoring case and accents, and every program with that name is shown. Unmatched entries are ignored. The visual editor counts a name as selecting that program and rewrites the selection as IDs on edit. Existing ID lists are unchanged.

### Changed
- Card editor: the chart option is now two switches, "Chart button under each device" (`show_chart`) and "Chart open by default" (`chart_collapsed`, inverted), each with a short explanation. The chart button is called "Today’s chart", uses the chart icon, is 16 px text with a 16 px gap from "Week", and its screen-reader label uses the name shown on the card.
- Card editor, programs to display: each type shows Home Assistant’s icon and the names of its programs; a type with a single program is one row with its switch (no expander); counts read "3 of 5"; a partly selected type says "partly" in text and keeps a crisp switch; turning something off while "All programs" is on explains that new programs will no longer appear automatically, with a one-tap way back.
- Plainer words: "Several devices", "One program only", "Room (optional)" (was "Area"), "Day layout", and a shorter hint. Configuration keys are unchanged.
- Chart legend: "Schedule", "Measured value", "Requested from device", "Active". The vertical axis shows the device’s own unit.
- A setting whose name is a raw service id (for example `vacuum.start`) is shown with Home Assistant’s service name; the stored name is not changed.

### Fixed
- Card editor on a narrow phone (360 px): the "Show all programs again" button wraps inside its notice instead of running off the edge, and a type's name is no longer cut letter by letter; its count ("2 of 3 · partly") now sits under the name so the name and program names get the full width.
- Chart: value labels of markers that are close together (for example "15 15" at the end of the day) no longer overlap.
- The remembered open/closed state of the card chart is now per card and device, not per device only (an older per-device choice is no longer read).
- Adding the card: the code editor now lists every setting the visual editor shows (`schedule_view: bars`, `show_chart: true`, `chart_collapsed: true`, `filter: {}`) instead of only `filter: {}`. Opening an existing card changes nothing; the first change in the visual editor writes the full configuration.

## [0.20.2] - 2026-10-31

### Fixed
- Reloading or unloading the integration no longer logs "Unable to remove unknown job listener" (the one-shot startup listener was removed a second time after it had fired).
- Schedule screen on tablets and computers: opening a slot no longer scrolls the overview out of sight and no longer leaves empty grid cells for the hidden chart and Delete button.

## [0.20.1] - 2026-10-31

### Changed
- Schedule screen on tablets and computers (from 768 px wide): two columns. Left: on/off switch, mode, the rest of the time, slots with Add, Delete. Right: the 7-day overview, then the day chart. The reading and keyboard order is unchanged; phones keep the single column.

### Fixed
- Day chart legend: the "Planned" symbol now shows the same filled dot as the start of each planned step, followed by the line.

## [0.20.0] - 2026-10-31

### Changed
- "Label" is now called "Setting" ("Réglage" in French) everywhere in the interface, README and guides. Keys, API and storage are unchanged.
- Bar panel (edit mode): None, cut and Copy to are above the list of settings; the selected setting card stays below.
- In the bar panel, settings can only be chosen. Creating, renaming, recolouring and per-device values stay in the schedule screen.
- Cutting a slot keeps its setting on the left part; the right part becomes None.
- Schedule screen order: on/off switch, mode, the rest of the time, slots with Add, the 7-day overview, the day chart, then Delete.

## [0.19.1] - 2026-10-31

### Fixed
- Duplicating a solar slot longer than 4 h gives a valid time: a solar offset beyond ±240 minutes becomes the fixed time it resolves to.
- Clearer save error when a time is out of range.
- Escape closes dialogs at any time, and the focus returns to the button that opened them.
- Bars are reachable with Tab; Enter or Space starts editing (or opens the day when read-only).
- Day buttons of the schedule form are at least 44 px wide.
- The card editor selector no longer shows "Continue creating" while "New program" is selected.
- The "press and hold" hint is drawn above the now line.
- Singular and plural of label usage ("1 use", "2 uses").
- Axis hours follow the locale.
- The random-delay text no longer repeats its limits.

### Changed
- Performance: a recompute over 200 entities no longer holds the Home Assistant event loop. About 6x less work (30 ms instead of 180 ms), and it yields at least every 10 ms. Program statuses and the card snapshot are about 4x faster. Behaviour is unchanged.

### Added
- Code coverage reports with floors (Python 85 %; card 49 / 78 / 45 / 49).
- Mutation testing (mutmut and StrykerJS) with a weekly `mutation.yml` workflow; informational only.
- Performance budget tests and `scripts/bench.py`.
- Visual control checklist rewritten, with the 2026-10-31 results.

## [0.19.0] - 2026-10-31

### Added
- Touch hint "Press and hold to edit" on the first three taps on a bar, remembered per device.
- Preview cache shared between cards and dialogs, invalidated when the configuration revision or card version changes.
- Server defaults (`defaults: {reapply, priority}`) in the `weekly_planner/get` and subscribe snapshot; new programs in the card start from them.
- Lovelace resource lifecycle tests (creation, version update, removal).

### Changed
- One default priority (10) everywhere; stored priorities are unchanged, only a missing priority key now resolves to 10 instead of 100.
- Missing-entity repairs are recomputed when programs or labels are saved, duplicated or deleted, when entities are renamed, created or removed, at startup and on reload.
- Program status is computed once per notification and occurrences are shared between the entities of a program (internal).
- `show_week` and `show_advanced` card options are deprecated: still accepted, now ignored.
- Specification: `00:00 → 00:00` is documented as an accepted 24-hour slot (behaviour unchanged).

### Fixed
- The `reapply_default` option now applies: a program saved without `reapply` takes the configured default.

### Removed
- Unused internal `PlannerStore.async_backup` (the pre-migration backup is made by the versioned store).

## [0.18.0] - 2026-10-31

### Changed
- Repository hardening: security policy, Dependabot updates, read-only CI token and actions pinned to commit SHAs.
- Internal backend cleanup (shared websocket edit guard, fewer repeated computations, dead code removed); no behaviour change.
- Rename the random-time option to “Random delay”, move it below the solar shortcuts and show the explicit fixed or solar-relative interval.
- Put New program immediately after the settings selector placeholder, between native separators, while preserving creation drafts.

### Added
- Not before / Not after limits on sunrise and sunset start or end times (for example "sunset, but not before 18:00 and not after 21:00"), set with two optional time fields under the solar choice. Limits survive offset, delay, sunrise/sunset switching, grouping and duplication; dragging a bar to an exact time still replaces the solar time.
- Reject a "Not before" later than "Not after" in the form and on the server.
- Choose the programs displayed by each filtered card in a collapsible checklist; combine the selection with type and area filters without changing program execution.
- French illustrated guide for 0.16.2 with nine current mobile captures, 49 explicitly historical screenshots, local demo provenance and links from both integrator READMEs.
- Track the guide's screenshots under a narrow image-ignore exception and document the screen coverage inventory.

## [0.17.0] - 2026-10-30

### Added
- Optional daily random delays on fixed or solar start/end times, with a configurable window up to 240 minutes and a 15-minute default when enabled. Delays are deterministic per occurrence and stable across recalculation and restart. See [#22](https://github.com/movrack/ha_weekly_planner/issues/22).
- Resolve delayed times consistently in previews and charts, including previous-day tails and actions delayed across midnight; preserve solar latest limits and validate fixed-time duration/overlap envelopes.

## [0.16.4] - 2026-10-30

### Fixed
- Keep Delete available in the schedule form while a label has unsaved changes. Confirm deletion of an existing slot using fresh data and its original mode/day, without saving the label draft; discard a new unsaved slot locally without a server write.
- Disable slot deletion while saving or when editing is forbidden.

## [0.16.3] - 2026-10-30

### Fixed
- Follow renamed entities in mode sources, explicit action targets, scenes and dynamic field sources, advancing affected configuration revisions.
- Accept typed times at any minute while retaining minimum slot duration and drag-step rules.
- Recheck program revisions after asynchronous metadata loading, returning clean conflicts for concurrent saves.
- Index condition dependencies and avoid rebuilding deadlines for unrelated state attributes; share derived websocket snapshots within each notification.
- Invalidate obsolete action generations on segment changes, including empty defaults and unavailable targets, without suppressing valid eagerly started tasks.
- Keep bar edits and Undo attached to their original mode, preserving concurrent changes to restored days.
- Refresh solar previews after runtime mode changes and recover preview/subscription failures without manual reloads.
- Keep week dates consecutive across daylight-saving transitions and refresh current-day charts on a shared visible-page clock.
- Bound chart history caches per connection, avoid oversized min/max argument lists, and replace repeated temporal scans with sorted lookups.

## [0.16.2] - 2026-10-29

### Fixed
- Replace free-text card area filters with existing program areas, preserving missing selections, and expose program area assignment in General settings.
- Explain filtered empty lists and distinguish missing or unavailable history from days without planned actions in charts.

## [0.16.1] - 2026-10-29

### Fixed
- Synchronize native selects after their dynamic options render: active mode, external-state associations and action-source attributes display their actual stored values without emitting edits. Preserve unavailable configured choices.
- Clearly separate immediate mode activation from unapplied settings and explain its effect next to the control.
- Mark additional device selection as optional, explain zero selected commands, and provide a direct schedule setup action after creating a program.
- Collapse external-state associations into a counted section and keep one primary Apply/Create action reachable while scrolling, separate from destructive actions.

## [0.16.0] - 2026-10-29

### Added
- Unified program modes with their own weekly schedules, including Vacation as an ordinary mode. Choose the active mode manually or map an external entity’s raw states to program modes; retain the last mode when the source is unavailable or unmapped.
- Edit inactive modes’ schedules without activating them or reapplying active device actions; capture the edited mode across concurrent external changes and refuse writes to deleted modes. Show the active mode in cards and expose live source status.
- Validate mode associations, reject circular Weekly Planner sources and prevent manual overrides while external control is configured.

### Changed
- Rename Seasons to Modes throughout the UI and Home Assistant selectors. Preserve entity IDs and existing schedules. Rename the legacy global Vacation suspension to All programs paused, preserving its behavior and automations.

## [0.15.1] - 2026-10-29

### Fixed
- Show Home Assistant action descriptions below each offered-action checkbox, with accessible descriptions and mobile wrapping. Use translated descriptions when available; do not invent missing descriptions.

## [0.15.0] - 2026-10-29

### Changed
- New devices start with no service actions selected. Show their action checklist during program creation and when adding a device, with guidance to choose the useful commands. Allow deselecting the last action.
- Use an explicit restriction flag to preserve historical empty-list behavior for existing programs. Keep configured service choices visible when their service/target disappears, including actions on other entities.

## [0.14.0] - 2026-10-29

### Added
- Label service actions can explicitly control another Home Assistant entity, such as pressing a shutter favorite-position button or starting a script. Discover actions and fields from the selected target, show its name in summaries, and retain per-device overrides and service restrictions.

## [0.13.0] - 2026-10-29

### Fixed
- Show a red Disabled badge below the program controls in bar, radial and compact-list views instead of the ambiguous pause icon.

### Added
- Read service field values from a Home Assistant entity state or attribute, including helpers, as an alternative to fixed values. Resolve and convert values when the action executes, without triggering actions when only the source changes.
- Show source selection and current value in the label editor; retain generic entity discovery and per-device action overrides. Refuse unavailable or invalid source values instead of sending an old fixed fallback.

## [0.12.0] - 2026-10-29

### Added
- Allow both radial schedule views in filtered lists, rendering each program with its own resolved device spans; remove disabled choices and the single-program restriction.
- Expand the clicked compact-list program in place into editable daily bars and optional week rows. Keep one program expanded at a time, with an explicit calendar button for schedule editing and an independent enable switch.

## [0.11.3] - 2026-10-29

### Fixed
- Simplify creation to a single name-and-devices form with an explicit Create program action, then select the saved program and return to card display. Show a resume action for retained drafts.
- Keep device management only in the Devices tab for existing programs.
- Make program creation visible beside the card program selector, with a direct edit shortcut. Always show a labelled program selector in program settings, listing every program independently of card filters and retaining existing drafts.

## [0.11.2] - 2026-10-29

### Fixed
- Restore live program-state subscriptions when Home Assistant reattaches a cached card or editor without replacing its hass object. Keep bar, dial, compact list and open schedule switches synchronized.
- Prevent duplicate toggle requests while confirmation or a request is pending; restore the schedule checkbox after cancellation or failure.
- Publish program enable changes to every WebSocket subscriber and the native HA switch during startup stabilization, without executing device actions early.

## [0.11.1] - 2026-10-29

### Fixed
- Put the morning on the inner 12-hour ring with 3/6/9/12 labels, and the afternoon on the outer ring with 15/18/21/24 labels. Keep solar and current-time markers on their corresponding ring.

## [0.11.0] - 2026-10-29

### Added
- Optional concentric 12-hour schedule rings, with morning outside and afternoon inside, alongside the existing 24-hour dial.
- Hourly dial ticks and the same sunrise, sunset and current-time icons and accessible tooltips as the linear view.

### Fixed
- Match linear schedule colours: unscheduled time stays grey regardless of the default action label colour. Split noon-crossing slots without duplicating solar endpoints.

## [0.10.0] - 2026-10-29

### Fixed
- Deploy tested working-tree changes independently of commit status, reporting the base revision, uncommitted state and card checksum. Keep the daytime commit restriction separate from deployment authorization.

### Added
- Undo and redo for unapplied program settings, including devices, conditions, season forms and duplication, retained across editor navigation.
- Keep up to 50 local draft steps, grouping short typing bursts; start a new redo branch after a new edit and reset history after a successful save.
- Keyboard shortcuts outside text fields; text inputs keep their native typing undo. Undo never reverses an action already applied to Home Assistant.

## [0.9.1] - 2026-10-29

### Fixed
- Retain unapplied program drafts when switching programs, card modes or editor tabs, including pending season names.
- Keep background saves attached to their own program without replacing the current selection.
- Make the radial option visible in list mode with guidance to select one program.
- Distinguish active seasons from the season being managed and open the actual Home Assistant profile selector directly.
- Use labelled season actions and one Apply action for season names and shared settings, with explicit scope and success feedback.
- Support keyboard tab navigation and related ARIA labels in both configuration editors.

## [0.9.0] - 2026-10-29

### Added
- Optional single-program 24-hour dial with a text legend and access to schedule editing.
- Compact program list and dashboard enabled switches.
- Notices naming other programs using a selected device and their priorities.
- Season and generic-action guides, configuration usability review.

### Changed
- Select devices before the icon; use Home Assistant icon metadata for the first device without a domain catalogue.
- Put New program after the placeholder, between separators.
- Click dialog titles to expand or reduce desktop width.
- Hide the global label manager in single-program cards; contextual editing stays available.
- Explain season management versus activation through the HA profile entity.

## [0.8.0] - 2026-10-28

### Changed
- Discover card filter types from program entity domains and existing selections, using Home Assistant domain titles. Remove the fixed type catalogue and the implicit thermostat filter for new cards.
- Record generic metadata-driven discovery as a shared contributor and AI-agent rule.
- Move shared program settings (General, Devices, Seasons), creation and duplication into the dashboard card editor. Remove program settings from the schedule screen.
- Apply shared settings explicitly, with fresh data and one retry on revision conflicts, preserving concurrent schedule edits.


### Added
- Show the schematic week above the schedule list, including unsaved slot edits.

### Changed
- Replace action chips with a compact dropdown and display the selected action’s Home Assistant description.
- Clicking the selected “Every day” shortcut clears the day selection in the slot editor.
- Document generic AI assistance in both READMEs and keep project guidance independent of any specific AI tool.
- Add a Git-ignored local project memory for context shared across AI tools.

## [0.7.10] - 2026-10-26

### Fixed
- CI: a valid `setup-uv` version.
- Manifest: the `categories` field is removed (refused by hassfest for custom integrations).

## [0.7.9] - 2026-10-26

### Added
- Integration brand icon.
- Contributor guidelines (`AGENTS.md`).
- Manifest categories (`helpers`, `productivity_information.calendars_todos`).

### Changed
- Repository renamed to `ha_weekly_planner`; documentation links updated.
- CI: GitHub Actions bumped to Node 24 versions.

### Security
- Service data can no longer retarget other devices.
- The list of admin-only domains is widened.
- Size limits added on incoming data.
- The preview date is validated.

## [0.7.8] - 2026-10-26

### Added
- Copy conflicts: each day shows its bar before and after the copy, following the choice (replace or skip).

## [0.7.7] - 2026-10-26

### Added
- Bars: a one-shot (a thin line) shows its label and time in a tooltip on hover or tap; a mouse click still goes to the bar.

## [0.7.6] - 2026-10-26

### Added
- Chart: a sun icon (with its tooltip) marks the actions that follow sunrise or sunset; an action hidden by another slot is still shown, faded.

## [0.7.5] - 2026-10-26

### Fixed
- A time typed in a slot's field can be any minute (e.g. 15:32); the − / + buttons and the bars keep their 15-minute steps.

## [0.7.4] - 2026-10-26

### Changed
- The label name stays visible in a bar crossed by the "now" line: it moves to the wider side of the slot.
- Service fields follow the device: fields it does not support (e.g. temperature range) are hidden, and an optional field that another service sets on its own (the mode in "set temperature") is left out.

### Fixed
- A label could be saved without any value when every field of its service is optional (e.g. "set temperature" without a temperature): the first field is now required.

## [0.7.3] - 2026-10-26

### Added
- « Offered actions » per device (settings, Devices tab): a checklist of the services a device may be given; the action picker and the labels offered follow it, and the server skips a label whose service is not allowed for a device (with a warning). Empty means all.
- Tooltips on the sun and « now » icons of the bars and the chart (sun event, offset and resolved time; hover, keyboard focus, or a 2 s tap), with the same text as accessible name.

### Changed
- The chosen label is shown read-only; one pencil opens one form (name, colour, action, value for this device). Inside a schedule row the form has no buttons of its own: the row's Save saves the label then the row, its Cancel discards both.

### Fixed
- The mode list (e.g. HVAC mode) of an action was empty: fields now get the device context and list the modes of the device.

## [0.7.2] - 2026-10-26

### Changed
- « Rien » on a bar asks for a confirmation before deleting the slot.

## [0.7.1] - 2026-10-26

### Changed
- The chosen label's settings (action, value for this device, pencil) are framed in the label's colour under its name, also in the strip under a bar.

## [0.7.0] - 2026-10-26

### Added
- Edit directly on the card's bars ("Today" and the week): long press (finger) or click (mouse) makes the bar taller with a handle on every boundary; drag to move it (15 min steps, a bubble shows the time, neighbours are never crossed, sun-based boundaries become fixed times); keyboard arrows move the selected handle by 15 min; Escape or a tap outside leaves the edit mode.
- Saved on release for that day only, rebuilt on the current program (one retry on a revision conflict, never a reload request); "Changed · Undo" for about 6 s; neighbouring slots with the same label are merged.
- Tap a slot or a gap: label chips, "None", scissors (cut in the middle) and "Copy to…" (days, with a Replace / Do not copy choice for days where the copy overlaps; existing slots are trimmed or split around the copied range).
- Sun icons (sunrise / sunset) at the boundary or marker of anything that follows the sun, even when the label does not fit.
- A clock icon above the "now" line (bars and chart), outside the clipped bar.
- Chart: the planned value is drawn as a staircase in the colour of each label, the hollow circle only where the value really returns to the default, and the periods where the device was really active are shaded under it (up to now).
- Rename a label in place (pencil in an open slot), with a discreet "Shared" when other programs use it.
- The card reloads the page by itself, once, when the integration serves a newer bundle and nothing is open (`card_version` in the websocket data).

### Changed
- In the week list the day name opens the schedule screen; the bar itself is editable.

## [0.6.5] - 2026-10-26

### Fixed
- A second schedule on the same day no longer replaces the first: tapping a day in the week list now shows that day's slots with an explicit "Add a schedule on <day>" button (new slot starting after the last one) instead of silently editing the existing slot.
- "Add a schedule" in the full screen always creates a new slot on all days; days already busy are dropped with a short note instead of refusing the save.
- Opening another row while editing no longer carries over the previous day-only state (could duplicate or refuse slots).
- Duplicate now keeps the edits made to the original slot.
- Overlaps hidden behind a long slot are detected.
- Saving builds the change on the current program and retries once on a revision mismatch; unrelated concurrent changes never block it. A changed slot shows its new version instead of a "reload" message.

## [0.6.4] - 2026-10-26

### Fixed
- Bars could show an earlier version of a slot after quick successive edits (stale sun-time previews were kept).

## [0.6.3] - 2026-10-26

### Changed
- The week list always shows Monday to Sunday (today in bold), each day at its next occurrence; today's bar stays on top.

## [0.6.2] - 2026-10-26

### Fixed
- Chart: a device coming back after a restart or a reload (same state, no user) is not a manual change.

## [0.6.1] - 2026-10-26

### Fixed
- Chart: the value carried over from the previous day is no longer shown as a manual change; round values on the vertical axis.
- Card: a long next action wraps instead of overflowing; a change a week or more ahead shows its date.
- Label names in French (decimal comma) and from the translated service names; same names allowed across devices; first install without a configuration file.

## [0.6.0] - 2026-10-26

### BREAKING
- **One model for every device.** A slot is a start, an optional end, days and a **label**. A label is shared by all programs and holds one action: a Home Assistant service on the device or a scene (the services offered come from the generic picker). A device can have its own value for a label. "The rest of the time" is a label too, sent when a slot with an end finishes; a slot without an end runs once and is never run again.
- Removed: typed setpoints (temperature, preset, HVAC, position, open/close, on/off, brightness, colour temperature, effect), common modes and their options flow, the "Automatic" light and everything Adaptive Lighting, the Evohome "permanent" option and the Versatile Thermostat special cases (lock, underlying devices, `requested_state`).
- Removed: manual-change detection, overrides, the `weekly_planner.override` and `weekly_planner.resume` services, the "Set by hand" line, state comparison and state-based retries. Retries after a failed service call (1, 2, 5, 10, 15 min, none for a refused value) and the notification are kept.
- Storage version 2: existing programs are converted automatically (typed setpoints and modes become actions, identical actions become one label named after the action, e.g. "18 °C", "Fermer"); a copy of the old file is kept next to it. The default "previous state" no longer exists (logged once).

### Added
- Labels: label picker with inline creation, value for one device, "Labels" screen (rename, recolour, change the action, delete refused while used), colours from a 12-colour palette on the day and week bars and the chart.
- A chart for every device: the Home Assistant history of the day (curve or band of states), the planned actions with their value, a "now" line, a tap opens the Home Assistant history of the day.
- Changes made by hand shown in red on the chart (display only; from the logbook and the Weekly Planner journal).
- Card line: icon, program name, translated state and the next action ("→ label, time").
- Option "send the current action again after a restart or an edit" now sends the action of the current slot or the rest of the time (never a one-shot).

## [0.5.3] - 2026-10-26

### Added
- "Duplicate" in an open slot: a new slot like it, right after it (same length, days and action), ready to adjust.

## [0.5.2] - 2026-10-26

### Fixed
- A common mode named like one of the device's own modes ("Hors-gel") is no longer offered twice; common modes show their effect ("Nuit 16 °C").
- Space between the end choice and its time field.

## [0.5.1] - 2026-10-26

### Changed
- The time field is one control: the 15-minute steps (− / +) are part of the field instead of separate round buttons.

## [0.5.0] - 2026-10-25

### Added
- Any Home Assistant entity can be scheduled: other than climate, cover, light, switch and fan, the actions are the services accepting the entity (e.g. a vacuum: clean area, start, return to base), with their inputs.
- Service actions run once at their start time (no end, no default, never re-applied); failures other than a refused value are retried after 1, 2, 5, 10 and 15 minutes.
- The "Devices" tab accepts entities of any domain.

### Changed
- Hour notches in every day bar and one hour scale above the week list.
- The schedule button of each line has no border and its icon sits on the first line.

### Fixed (visual polish)
- Today's bar and the week bars have the same width (a "Today" label column) and one hour scale 0/6/12/18/24 h; hour lines at 6, 12 and 18 h drawn behind the slots.
- Bar labels are drawn only when they fit entirely.
- The next change says "tomorrow" instead of the weekday.
- Generic actions: technical services (a required free text or raw object) are left out; the device name shared by all labels is dropped ("Start" instead of "Start the vacuum"); long labels wrap instead of being cut.
- The end choice reads "Until…" instead of repeating "End".

## [0.4.1] - 2026-10-25

### Changed
- The "Schedule" button of each line is a calendar icon; the header button listing all schedules uses a list icon.

## [0.4.0] - 2026-10-25

### Changed
- The schedule settings use Home Assistant's icon picker (drop-down list); the "Program active" box is gone (the schedule screen has the same switch).
- One display only: one block per schedule. A schedule with one device is a single line named and iconed after the schedule's own settings.

### Removed
- The card option `display` (by device / by schedule); it is ignored if still present.

## [0.3.5] - 2026-10-25

### Changed
- A day opened from the week list is edited alone; "Apply to other days" shows the day chips.

## [0.3.4] - 2026-10-25

### Added
- Tapping a day of the week list opens the schedule on that day: its slot opens for editing, or a new slot for that day when it has none.

## [0.3.3] - 2026-10-25

### Fixed
- Chart: preset temperatures read from Versatile Thermostat `preset_temperatures`; no made-up level when unknown.
- Chart: the planned line uses the legend colour.
- Journal: a new target within the same segment (default or slot edited) is recorded.

### Changed
- The card header button that lists all schedules uses a calendar icon; the gear stays for the schedule settings.

## [0.3.2] - 2026-10-25

### Added
- Collapsible "Week" below each device line: one bar per coming day, with resolved sun times.

## [0.3.1] - 2026-10-25

### Changed
- Opening a slot row scrolls to its top.
- Slot rows use two lines: action and time range, then the days.
- Light actions: brightness, white tone and effect start as small "+" chips and only appear when set; the
  effect is hidden when the light has none, the white tone when it has no colour temperature.
- Day bar: a label is never drawn under the "now" line; hour marks 0 h, 12 h, 24 h at a readable size.
- Day shortcuts are "Tous les jours", "Semaine" and "Week-end"; selected days show a check mark.
- Deletions ask "Oui / Non", with 32 px above the red button; "delete" of a device screen is outlined and last.
- The pause switch says "En marche" or "À l'arrêt"; "Le reste du temps" stays on one line.
- More room between the gear and the close button; the dialog footer lines up with its content; checkboxes
  keep the same size.

## [0.3.0] - 2026-10-25

### Changed
- The card is a planner: no more immediate controls (temperature, modes, open/close, on/off, "More
  options"). One compact line per device with its state, the next scheduled action and a day bar; a
  manual setting is shown with a cross that cancels it; a paused program shows a pause icon.
- New card option `display: device | schedule` (default `device`): one block per device or per program.
- One screen per device or schedule replaces the five editors and the day view: slots listed one per
  row and edited in place, the "rest of the time", a Planned / Measured chart with previous / next day,
  a pause switch with confirmation and a confirmed delete.
- A slot carries its days (chips plus All, Mon-Fri, Weekend); identical slots are grouped for display and
  split per day on save. No more day tabs, day copy or duplicate.
- Same slot form for every device: start (time with -/+15 min or sunrise / sunset), optional end
  (no end = one-shot), days, action. Actions come from the device's own modes, then the Home Assistant
  scenes that contain it, then the common modes.
- The gear (administrators only) opens the owner settings: priority, conditions, devices, setpoints,
  seasons.
- Common modes are edited in the integration options.

### Added
- Light slots can set brightness, effect and colour temperature (`color_temp_kelvin`); the engine checks
  them like the other setpoints.
- The program status carries the next action of each device (`next_actions`).

### Fixed
- The schedule dialog could show the schedule of the previously opened device when the dialog was
  reused for another one.

## [0.2.2] - 2026-10-25

### Fixed
- Simple mode no longer repeats the big buttons as modes (Open / Opened, Close / Closed, On / Off).
- Cover buttons use shutter icons.

## [0.2.1] - 2026-10-25

### Fixed
- The permanent-override guard ignores the planner's own changes, only undoes a fallback to `none` or
  `temporary`, and still hands a zone back to its schedule when it leaves the planner.

## [0.2.0] - 2026-10-25

### Added
- "Force permanent override" also guards the climates a Versatile Thermostat drives: an Evohome zone that
  falls back to a temporary override or its own schedule is put back in permanent override at once.

## [0.1.1] - 2026-10-25

### Fixed
- Simple mode highlights the mode the device is actually in, also outside slots.
- Versatile Thermostat preset temperatures (`preset_temperatures.<preset>_temp`) shown on the mode selector.

## [0.1.0] - 2026-10-25

First test release, installed by copy on the author's instance before the public release.

### Added
- Weekly programs with several entities, each with its own setpoint, and one switch per program.
- Slots with a start and an end, one-shot slots, slots crossing midnight, `24:00` end, 5-minute steps.
- Solar times (dawn, sunrise, sunset, dusk) with offset and "no earlier / no later" bounds.
- Default state at the end of a slot: a mode, a setpoint, the state before the slot, or nothing.
- Manual override detection and respect, with "Resume" and the `weekly_planner.resume` service.
- Voluntary override from the card ("Override...") and `weekly_planner.override` with a duration or an end time.
- Modes shared per entity type, with per-entity exceptions, starter modes and a modes page.
- Profiles (week layouts) per program, with a `select` entity to switch the active one.
- Priorities between programs, conflict and competing-controller warnings.
- Conditions per program and per slot with debounce; global Vacation switch.
- Re-apply option after restart, activation or edit; missed slot ends caught up after downtime.
- Retries with growing delays, unreachable entity handling, persistent notification after a delay.
- Logbook entries, one per decision; 14-day journal of decided segments.
- Services `apply_now`, `skip_next` and `reload`.
- Support for climate, cover, light, switch, input_boolean, fan, water_heater, media_player, input_number,
  input_select, and one-shot actions (script, scene, HA action).
- Versatile Thermostat support (requested state, lock, configuration warnings).
- Evohome permanent override option and hand-back when an entity leaves a program.
- Adaptive Lighting support ("Automatic" setpoint, manual control for fixed setpoints).
- Daylight saving time handling.
- Built-in `weekly-planner-card` Lovelace card: consultation view, week bars, day editor with draggable
  slot edges, +/-5 min buttons and keyboard, day copy, program/slot/mode dialogs, planned vs actual chart,
  visual editor, English and French.
- Integration options: admin-only editing, re-apply default, notify delay, condition debounce.
- Repairs alerts for removed entities; entity renames followed automatically.
- Versioned storage with backup before migration and read-only start when the file is corrupted.
- Single repository: the integration serves its card and registers the Lovelace resource.
- Simple mode for non-technical users (default): current and wanted temperature, warmer / colder buttons
  (±0.5 °C, hold to repeat), mode selector, override until the next change with an editable duration,
  sentence-based schedule editor, "More options" for advanced settings (`show_advanced`).
- Touch gestures: swipe between days, swipe down to close dialogs, long press on a slot, pinch to zoom.
- Confirmation before every deletion; 360 px layout; standard mdi icons.
- Warnings for other controllers of the same entity (Scheduler, automations, other programs) and risky
  Versatile Thermostat settings.

### Fixed
- Refused setpoints (for example an unknown preset) are no longer re-sent every minute.
- Day view crash on modes without exceptions.
