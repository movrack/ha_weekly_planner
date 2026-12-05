"""The screenshot consistency check of scripts/wiki_shots (no Home Assistant instance needed)."""

import json
import re
from pathlib import Path

from scripts.wiki_shots import check

SHOTS = Path(check.__file__).parent


def test_check_reports_each_kind_of_gap(tmp_path: Path) -> None:
    images = tmp_path / check.IMAGES
    images.mkdir(parents=True)
    for name in ("used.png", "orphan.png", "readme.png"):
        (images / name).touch()
    (tmp_path / "wiki/PAGE.fr.md").write_text(
        '<img src="images/guide/used.png" />\n![a](images/guide/gone.png)\n'
        "<!-- images/guide/commented.png -->\n"
    )
    (tmp_path / "README.md").write_text(f"![b](https://example.org/{check.IMAGES}/readme.png)")

    result = check.check(tmp_path, [{"name": "used"}, {"name": "never-shot"}])

    assert result == {
        "missing": ["gone.png"],
        "orphan": ["orphan.png"],
        "manifest_without_file": ["never-shot.png"],
        "not_in_manifest": ["gone.png", "readme.png"],
    }
    assert check.report(result) == 1


def test_images_not_yet_ported_do_not_fail_the_check() -> None:
    empty = {"missing": [], "orphan": [], "manifest_without_file": []}
    assert check.report({**empty, "not_in_manifest": ["later.png"]}) == 0


def test_manifest_matches_the_shot_functions() -> None:
    manifest = check.load_manifest()
    names = [entry["name"] for entry in manifest]
    source = "".join((SHOTS / name).read_text() for name in ("shots.mjs", "shots-screens.mjs"))
    assert len(names) == len(set(names))
    assert set(names) == set(re.findall(r"^  '([\w-]+)': async", source, re.MULTILINE))
    assert all(set(entry) <= {"name", "width", "height", "scale"} for entry in manifest), json.dumps(manifest)
