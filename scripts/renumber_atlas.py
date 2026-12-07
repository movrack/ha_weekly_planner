"""Renumber the screen atlas (S01, S02, ...) without gaps, everywhere at once.

    python3 scripts/renumber_atlas.py            # show the mapping, change nothing
    python3 scripts/renumber_atlas.py --apply    # rewrite the files and rename the images

The numbers in use are those of the atlas headings, of the image file names (``sNN-name.png``) and of
the first column of ``docs/SCREEN_INVENTORY.md``. They keep their order and become 1, 2, 3... A number
is replaced wherever it appears as a whole word (``S24``, ``s24``, ``s24-card-filter.png``) in the
files of FILES. The page order of ``wiki/SCREENS.fr.md`` is not touched: put the sections in number
order by hand first if the page should read in that order. Run ``python3 scripts/wiki_shots --check``
afterwards.
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
IMAGES = "wiki/images/guide"
FILES = [
    "wiki/*.md",
    "README.md",
    "README.fr.md",
    "docs/SCREEN_INVENTORY.md",
    "docs/SPEC.md",
    "scripts/wiki_shots/manifest.json",
    "scripts/wiki_shots/*.mjs",
]
NUMBER = re.compile(r"\b([sS])(\d{2,3})\b")


def targets(root: Path) -> list[Path]:
    return sorted({p for pattern in FILES for p in root.glob(pattern) if p.is_file()})


def numbers_in_use(root: Path) -> list[int]:
    found: set[int] = set()
    atlas = root / "wiki/SCREENS.fr.md"
    if atlas.exists():
        found.update(
            int(n)
            for n in re.findall(r"^#{2,3} S(\d{2,3}) ", atlas.read_text("utf-8"), re.MULTILINE)
        )
    found.update(
        int(m[1]) for p in (root / IMAGES).glob("s*.*") if (m := re.match(r"s(\d{2,3})-", p.name))
    )
    inventory = root / "docs/SCREEN_INVENTORY.md"
    if inventory.exists():
        found.update(
            int(n)
            for n in re.findall(r"^\| S(\d{2,3}) ", inventory.read_text("utf-8"), re.MULTILINE)
        )
    return sorted(found)


def mapping(root: Path) -> dict[int, int]:
    return {old: new for new, old in enumerate(numbers_in_use(root), 1)}


def rewrite(text: str, new: dict[int, int]) -> str:
    return NUMBER.sub(lambda m: f"{m[1]}{new.get(int(m[2]), int(m[2])):02d}", text)


def apply(root: Path, new: dict[int, int]) -> tuple[int, int]:
    """Rewrite the files, then rename the images (highest number first, so no name is taken twice)."""
    changed = 0
    for path in targets(root):
        text = path.read_text("utf-8")
        updated = rewrite(text, new)
        if updated != text:
            path.write_text(updated, "utf-8")
            changed += 1
    renamed = 0
    images = sorted(
        (root / IMAGES).glob("s*-*"), key=lambda p: -int(re.match(r"s(\d+)", p.name)[1])
    )
    for image in images:
        match = re.match(r"s(\d{2,3})(-.*)", image.name)
        if not match or new.get(int(match[1]), int(match[1])) == int(match[1]):
            continue
        target = image.with_name(f"s{new[int(match[1])]:02d}{match[2]}")
        done = subprocess.run(
            ["git", "mv", str(image), str(target)], check=False, cwd=root, capture_output=True
        )
        if done.returncode:  # not tracked by git: plain rename
            image.rename(target)
        renamed += 1
    return changed, renamed


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument(
        "--apply", action="store_true", help="rewrite the files and rename the images"
    )
    parser.add_argument(
        "--root", type=Path, default=ROOT, help="repository folder (default: this one)"
    )
    args = parser.parse_args(argv)
    new = mapping(args.root)
    moves = {old: n for old, n in new.items() if old != n}
    if not moves:
        print(f"Nothing to do: S01 to S{len(new):02d}, no gap.")
        return 0
    print("Old -> new: " + ", ".join(f"S{old:02d} -> S{n:02d}" for old, n in moves.items()))
    if not args.apply:
        print("Nothing changed. Run again with --apply.")
        return 0
    changed, renamed = apply(args.root, new)
    print(
        f"{changed} files rewritten, {renamed} images renamed. Now: python3 scripts/wiki_shots --check"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
