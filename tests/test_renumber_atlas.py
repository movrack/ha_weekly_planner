"""The atlas renumbering script (scripts/renumber_atlas.py): gaps closed everywhere, nothing else touched."""

from pathlib import Path

from scripts import renumber_atlas as atlas


def make_repo(root: Path) -> None:
    (root / atlas.IMAGES).mkdir(parents=True)
    (root / "wiki/images/guide/s01-a.png").touch()
    (root / "wiki/images/guide/s04-b.png").touch()
    (root / "wiki/images/guide/s07-c.png").touch()
    (root / "wiki/SCREENS.fr.md").write_text("## S01 — A\n\n## S04 — B\n\n## S07 — C\n", "utf-8")
    (root / "wiki/PAGE.fr.md").write_text(
        "[b](SCREENS.fr.md#s04) ![](images/guide/s07-c.png) S10 stays\n", "utf-8"
    )
    (root / "docs").mkdir()
    (root / "docs/SCREEN_INVENTORY.md").write_text(
        "| S01 | a |\n| S04 | b |\n| S07 | c |\n", "utf-8"
    )


def test_mapping_closes_gaps_in_order(tmp_path: Path) -> None:
    make_repo(tmp_path)
    assert atlas.mapping(tmp_path) == {1: 1, 4: 2, 7: 3}


def test_apply_rewrites_pages_and_renames_images(tmp_path: Path) -> None:
    make_repo(tmp_path)
    changed, renamed = atlas.apply(tmp_path, atlas.mapping(tmp_path))
    assert (changed, renamed) == (3, 2)
    assert (tmp_path / "wiki/PAGE.fr.md").read_text("utf-8") == (
        "[b](SCREENS.fr.md#s02) ![](images/guide/s03-c.png) S10 stays\n"
    )
    assert sorted(p.name for p in (tmp_path / atlas.IMAGES).iterdir()) == [
        "s01-a.png",
        "s02-b.png",
        "s03-c.png",
    ]
    assert atlas.main(["--root", str(tmp_path)]) == 0
    assert atlas.mapping(tmp_path) == {1: 1, 2: 2, 3: 3}


def test_the_repository_atlas_has_no_gap() -> None:
    assert all(old == new for old, new in atlas.mapping(atlas.ROOT).items())
