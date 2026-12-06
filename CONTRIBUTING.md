# Contributing

The working rules (model, UI, checks, deployment) are in [AGENTS.md](AGENTS.md); read them first.

## Versions
The project follows [Semantic Versioning](https://semver.org/): `MAJOR.MINOR.PATCH`.
`0.x` while the first version is being built, `1.0.0` once everything works. The version lives in
`custom_components/weekly_planner/manifest.json`, `pyproject.toml` and `frontend/package.json`.

## Releases and betas
HACS installs `weekly_planner.zip`, attached to each GitHub release by the `Release` workflow
(`.github/workflows/release.yml`); installing a branch or a commit gives no card. A final version is
released from `main` after the release pull request. To have a change tested before a version, publish
a **beta pre-release**: set the same version with a suffix (`0.30.0-beta.1`) in the three files, run
`uv lock` and `cd frontend && npm install --package-lock-only`, push the branch, then run the
`Release` workflow on it (Actions, "Run workflow"). Testers turn on the **Pre-release** switch of the
Weekly Planner device of HACS (a diagnostic entity, disabled by default: enable it first), or pick the beta
in HACS with **Redownload**, then restart Home Assistant.

## Commit messages
[Conventional Commits](https://www.conventionalcommits.org/), in English:

```
feat(card): drag slot edges on touch screens
fix(engine): keep a manual override after a restart
docs: explain overrides in the README
```

Types: `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `chore`, `ci`, `build`.
A breaking change adds `!` (`feat!: …`) and a `BREAKING CHANGE:` footer.

## Branches
Work happens on `develop`; `main` only receives released versions. After 1.0.0, every change goes
through a pull request.

## Checks
```
uv run --group test pytest -q
cd frontend && npx tsc --noEmit && npm run build
```
The Python tests do not need the built card (they use a stand-in file).

## Development setup

Python development targets **3.14.2–3.14.x**; tests use the HA dependency pinned in
`pyproject.toml`/`uv.lock`. Frontend tooling is in `frontend/package-lock.json`.

```bash
uv sync --group test
uv run --group test pytest -q
cd frontend
npm ci
npx tsc --noEmit
npx vitest run
npm run build
```

The card bundle `custom_components/weekly_planner/frontend/weekly-planner-card.js` is
**not committed**: `npm run build` writes it, and the `Release` workflow builds it into
`weekly_planner.zip`, the file HACS installs. Without it the integration still starts (a warning
in the log, no card and no panel). Run `scripts/dev_ha.sh` (it builds the card first) for the
local HA instance on port 8124, then
`scripts/dev_onboard.py` to initialize it. The onboarding helper prints a development
token: keep its output and `dev/` runtime data out of Git and published logs.

Further references: [specification](docs/SPEC.md), [decisions](docs/DECISIONS.md),
[screen inventory](docs/SCREEN_INVENTORY.md), [changelog](CHANGELOG.md).

## Wiki screenshots

`scripts/wiki_shots` regenerates the images of `wiki/images/guide` from a throwaway Home Assistant
(temporary folder, free loopback port, demo data), then stops it and removes the folder. It needs
Node, the `hass` of the local dev venv (or `--hass PATH` / `WIKI_SHOTS_HASS`) and, once,
`cd scripts/wiki_shots && npm ci && npx playwright-core install chromium`.

```bash
python3 scripts/wiki_shots                       # shoot the manifest images that have no file yet
python3 scripts/wiki_shots --only name1,name2    # shoot these again (overwrites)
python3 scripts/wiki_shots --all --out /tmp/wp   # shoot everything into another folder
python3 scripts/wiki_shots --check               # pages, image folder and manifest agree? (no HA)
```

The screen atlas numbers (`S01`, `S02`...) stay without gaps: after adding or removing a screen,
`python3 scripts/renumber_atlas.py` shows the new numbers and `--apply` rewrites the pages, README links,
inventory, manifest and shot scripts and renames the images (then run `--check`).

`manifest.json` has one entry per image: one screen, French, dark, 360 x 780 unless the entry gives
another size. A new image needs an entry and a function of the same name in `shots.mjs`; the demo
data is in `seed.mjs` and `haconf/`. `--no-build` keeps the card already built. Images showing the
current time or day change from run to run: look at every new image before keeping it.

## Review agents (optional)

The project uses shared review agents kept in their own repository,
[`movrack/AI`](https://github.com/movrack/AI): `john-117` (orchestrator), `nemesis` (devil's advocate of specs and
plans), `mamy` (novice screen tester), `ally` (accessibility), `stryker` (mutation testing), `heimdall`
(delivery gatekeeper), `parker` (screenshots), `iris` (CSS and visual consistency) and `c3po` (translations). They work on request only, change no production code and write
their reports to `reports/ai/<agent>/` (git-ignored). To use them:

```bash
git clone https://github.com/movrack/AI.git ~/Dev/AI
```

The agent files use neutral tool names (`read`, `search`, `execute`, `edit`, `mcp:<server>/<tool>`), so a plain
symlink into your assistant's agents folder is not enough: translate the `tools` line to the names of your
assistant (for Claude Code, `Read`, `Grep`/`Glob`, `Bash`, `Edit`/`Write`, `mcp__<server>__<tool>`) and copy the
file into `~/.claude/agents/` (all your projects) or `.claude/agents/` (this project only), or generate them with
a sync script that does the translation. The `AI` repository explains both ways in its README ("Install").
`mamy`, `ally` and `parker` need the Chrome DevTools MCP server. Do not add copies of these agents to this
repository: change them in `movrack/AI`.

## Dead code

Run `uv run --group deadcode --group lint python3 scripts/deadcode.py` from the repository root, or `npm run deadcode` from `frontend/` (both install the tools they need).
Add `--check` to compare the findings with the reference data (`scripts/deadcode_reference.json`).
Detection is read-only: it prints candidates and never changes source files.
Every false positive must update the whitelist or detection rule, with a reason, in the same change.
A finding requires human verification; new findings remain unclassified until reviewed.
An Opus-level or stronger model must decide whether code is dead and may be deleted.
Remove confirmed dead code together with its tests.

Finding categories:

- `unused`: no production references beyond the definition, and no test references.
- `test-only`: no production references beyond the definition; referenced by tests.
- `unused-export`: used inside its own file, but exported without an importer in another production file; only the export is superfluous.
- `param-or-import`: unused parameter, local variable or import.
- `translation`: dictionary key with no literal, property or dynamic-prefix usage, including helpers in `i18n.ts`.
- `commented-code`: commented-out Python code.
