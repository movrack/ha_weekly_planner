"""Regenerate the screenshots of the wiki from a throwaway Home Assistant instance.

python3 scripts/wiki_shots [--only a,b | --all] [--out DIR] [--hass PATH]
python3 scripts/wiki_shots --check
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
from pathlib import Path

sys.dont_write_bytecode = True

import check  # sibling module: this folder is run as a script
import history

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def select(manifest: list[dict], out: Path, only: str | None, everything: bool) -> list[str]:
    """Images to shoot: the named ones, all of them, or only those that have no file yet."""
    names = [entry["name"] for entry in manifest]
    if only:
        wanted = [name.strip() for name in only.split(",") if name.strip()]
        unknown = sorted(set(wanted) - set(names))
        if unknown:
            raise SystemExit(f"Not in manifest.json: {', '.join(unknown)}")
        return wanted
    if everything:
        return names
    return [name for name in names if not (out / f"{name}.png").exists()]


def find_hass(explicit: str | None) -> str:
    local = ROOT / "dev/.venv-ha/bin/hass"
    candidate = explicit or os.environ.get("WIKI_SHOTS_HASS")
    candidate = candidate or (str(local) if local.exists() else shutil.which("hass"))
    if not candidate or not Path(candidate).exists():
        raise SystemExit("Home Assistant not found: pass --hass PATH or set WIKI_SHOTS_HASS.")
    return str(Path(candidate).absolute())


def npm_install(folder: Path) -> None:
    if not (folder / "node_modules").exists():
        subprocess.run(["npm", "ci", "--no-audit", "--no-fund"], cwd=folder, check=True)


def free_port() -> int:
    while True:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        if port != 8123:
            return port


def prepare_config(config: Path, port: int) -> None:
    shutil.copytree(HERE / "haconf", config)
    main = config / "configuration.yaml"
    main.write_text(main.read_text(encoding="utf-8").replace("__PORT__", str(port)), "utf-8")
    shutil.copytree(
        ROOT / "custom_components/weekly_planner",
        config / "custom_components/weekly_planner",
        ignore=shutil.ignore_patterns("__pycache__"),
    )


def load_onboarding(base: str):
    """The helpers of scripts/dev_onboard.py, pointed at the throwaway instance."""
    spec = importlib.util.spec_from_file_location("dev_onboard", ROOT / "scripts/dev_onboard.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.BASE, module.CLIENT_ID = base, f"{base}/"
    return module


def wait_until_up(onboard, process: subprocess.Popen, timeout: float = 180) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError("Home Assistant stopped during start-up")
        try:
            onboard.call("GET", "/api/onboarding")
            return
        except (urllib.error.URLError, ConnectionError, TimeoutError):
            time.sleep(1)
    raise RuntimeError("Home Assistant did not answer in time")


def onboard_instance(onboard) -> str:
    """Create a throwaway owner (random password, never stored) and return its access token."""
    client = onboard.CLIENT_ID
    code = onboard.call("POST", "/api/onboarding/users", {
        "client_id": client, "name": "Démo", "username": "demo",
        "password": secrets.token_urlsafe(24), "language": "fr"})["auth_code"]
    token = onboard.call("POST", "/auth/token", {
        "grant_type": "authorization_code", "code": code, "client_id": client},
        form=True)["access_token"]
    for path, payload in (
        ("core_config", {}),
        ("analytics", {}),
        ("integration", {"client_id": client, "redirect_uri": client}),
    ):
        onboard.call("POST", f"/api/onboarding/{path}", payload, token)
    onboard.ensure_integration(token)
    return token


def stop(process: subprocess.Popen) -> None:
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(60)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def shoot(names: list[str], out: Path, hass: str) -> int:
    with tempfile.TemporaryDirectory(prefix="wp-wiki-shots-") as temp:
        port = free_port()
        base = f"http://127.0.0.1:{port}"
        config, log = Path(temp) / "config", Path(temp) / "ha.log"
        prepare_config(config, port)
        print(f"Starting a throwaway Home Assistant on {base}", flush=True)
        with log.open("w") as output:
            process = subprocess.Popen(
                [hass, "-c", str(config)], cwd=temp, stdout=output, stderr=subprocess.STDOUT,
                start_new_session=True)
            try:
                onboard = load_onboarding(base)
                wait_until_up(onboard, process)
                env = {**os.environ, "WIKI_SHOTS_URL": base,
                       "WIKI_SHOTS_TOKEN": onboard_instance(onboard)}
                history.inject(config)
                return subprocess.run(
                    ["node", str(HERE / "shoot.mjs"), str(out), json.dumps(names)],
                    env=env, check=False).returncode
            except Exception:
                print("".join(log.read_text(errors="replace").splitlines(True)[-30:]))
                raise
            finally:
                stop(process)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="wiki_shots", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check", action="store_true", help="compare pages, images and manifest")
    chosen = parser.add_mutually_exclusive_group()
    chosen.add_argument("--only", help="comma separated image names to shoot again")
    chosen.add_argument("--all", action="store_true", help="shoot and overwrite every image")
    parser.add_argument("--out", type=Path, default=ROOT / check.IMAGES, help="output folder")
    parser.add_argument("--hass", help="hass executable (default: dev/.venv-ha, then PATH)")
    parser.add_argument("--no-build", action="store_true", help="keep the built card as it is")
    args = parser.parse_args(argv)
    manifest = check.load_manifest()
    if args.check:
        return check.report(check.check(ROOT, manifest))
    out = args.out.resolve()
    names = select(manifest, out, args.only, args.all)
    if not names:
        print("Nothing to shoot: every image exists (use --only or --all to overwrite).")
        return 0
    hass = find_hass(args.hass)
    npm_install(HERE)
    if not args.no_build:
        npm_install(ROOT / "frontend")
        subprocess.run(["npm", "run", "build"], cwd=ROOT / "frontend", check=True)
    out.mkdir(parents=True, exist_ok=True)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    return shoot(names, out, hass)


if __name__ == "__main__":
    sys.exit(main())
