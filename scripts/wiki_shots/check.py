"""Consistency of the wiki screenshots: pages, image folder and manifest. Needs no Home Assistant."""

from __future__ import annotations

import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
IMAGES = "wiki/images/guide"
SUFFIXES = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"}
REFERENCE = re.compile(r"images/guide/([\w.-]+\.(?:png|jpe?g|gif|webp|svg))")
COMMENT = re.compile(r"<!--.*?-->", re.DOTALL)


def load_manifest(path: Path = HERE / "manifest.json") -> list[dict]:
    return json.loads(path.read_text(encoding="utf-8"))


def references(root: Path) -> set[str]:
    """Image file names used by the wiki pages and the READMEs (HTML comments ignored)."""
    found: set[str] = set()
    for page in [*root.glob("wiki/*.md"), *root.glob("README*")]:
        text = COMMENT.sub("", page.read_text(encoding="utf-8"))
        found.update(REFERENCE.findall(text))
    return found


def check(root: Path, manifest: list[dict]) -> dict[str, list[str]]:
    used = references(root)
    files = {p.name for p in (root / IMAGES).glob("*") if p.suffix.lower() in SUFFIXES}
    listed = {f"{entry['name']}.png" for entry in manifest}
    return {
        "missing": sorted(used - files),
        "orphan": sorted(files - used),
        "manifest_without_file": sorted(listed - files),
        "not_in_manifest": sorted(used - listed),
    }


TITLES = {
    "missing": "Referenced by wiki/ or README but missing",
    "orphan": f"In {IMAGES} but referenced nowhere",
    "manifest_without_file": "In the manifest but without file",
    "not_in_manifest": "Referenced but not yet in the manifest (information only)",
}


def report(result: dict[str, list[str]]) -> int:
    """Print the findings; return 1 when something is broken."""
    for key, title in TITLES.items():
        print(f"{title}: {len(result[key])}")
        for name in result[key]:
            print(f"  {name}")
    return int(any(result[key] for key in TITLES if key != "not_in_manifest"))
