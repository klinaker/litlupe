"""Small, fail-closed primitives shared by the two release commands."""
import hashlib
import io
import json
import os
import re
import subprocess
import tempfile
import zipfile
from pathlib import Path

REPO = "klinaker/litlupe"
URL = f"https://github.com/{REPO}"
REGISTRY = "https://registry.npmjs.org/"
MANIFEST = "release-manifest.json"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def output(*args, **kwargs):
    return subprocess.check_output(args, **kwargs).decode().strip()


def run(*args, **kwargs):
    subprocess.run(args, check=True, **kwargs)


def checkout():
    commit = output("git", "rev-parse", "HEAD")
    require(not output("git", "status", "--porcelain"), "Require a clean checkout")
    return commit


def check_origin():
    for args in [[], ["--push"]]:
        origin = output("git", "remote", "get-url", *args, "origin")
        require(origin.removesuffix(".git") in (URL, f"git@github.com:{REPO}"), "Unexpected origin")


def api(path, *args):
    return json.loads(output("gh", "api", f"repos/{REPO}/{path}", *args) or "null")


def check_run(info, workflow, commit):
    if workflow == "release_intellij":
        require(info["display_title"] == f"Signed acceptance at {commit}", "Wrong release commit")
    else:
        require(info["head_sha"] == commit, "Wrong release commit")
    require(info["repository"]["full_name"] == REPO and info["event"] == "workflow_dispatch"
            and info["path"] == f".github/workflows/{workflow}.yml"
            and info["head_branch"] == "main",
            "Unexpected Actions workflow, repository, branch or commit")
    return f'{int(info["id"])}/{int(info["run_attempt"])}'


def artifact(run_id, name):
    listing = api(f"actions/runs/{run_id}/artifacts?name={name}")
    require(listing["total_count"] <= 1, f"Duplicate artifact {name}")
    if not listing["artifacts"]:
        return None
    item, = listing["artifacts"]
    require(item["name"] == name and item["workflow_run"]["id"] == run_id, "Wrong artifact")
    return item


def download(item, names):
    data = subprocess.check_output(["gh", "api", f'repos/{REPO}/actions/artifacts/{item["id"]}/zip'])
    require(item["digest"] == "sha256:" + hashlib.sha256(data).hexdigest(), "Artifact digest mismatch")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        require(sorted(archive.namelist()) == sorted(names), "Unexpected artifact contents")
        return {name: archive.read(name) for name in names}


def state_dir(*parts):
    os.umask(0o077)
    root = (Path.home() / ".local/state/litlupe").resolve()
    require(not root.is_relative_to(Path.cwd()), "Release state must be outside the checkout")
    directory = root.joinpath(*parts)
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    require(directory.resolve() == directory and directory.stat().st_mode & 0o077 == 0,
            "Require a private release directory")
    return directory


def keep(path, data):
    """Atomic, write-once evidence. A repeated operation must agree byte for byte."""
    if not isinstance(data, bytes):
        data = json.dumps(data, sort_keys=True, indent=2).encode()
    with tempfile.NamedTemporaryFile(dir=path.parent) as temp:
        temp.write(data)
        temp.flush()
        try:
            os.link(temp.name, path)
        except FileExistsError:
            require(not path.is_symlink() and path.read_bytes() == data, f"Conflicting {path}")


def manifest(data, commit=None):
    def unique(pairs):
        require(len(dict(pairs)) == len(pairs), "Duplicate manifest keys")
        return dict(pairs)
    plan = json.loads(data, object_pairs_hook=unique)
    require(set(plan) == {"commit", "packages"} and re.fullmatch("[0-9a-f]{40}", plan["commit"]),
            "Invalid manifest")
    require(commit is None or plan["commit"] == commit, "Wrong release commit")
    expected = {json.loads(p.read_bytes())["name"] for p in Path("packages").glob("*/package.json")}
    require(sorted(p["name"] for p in plan["packages"]) == sorted(expected), "Wrong package set")
    version, = {p["version"] for p in plan["packages"]}
    require(re.fullmatch(r"\d+\.\d+\.\d+", version), "Expected a stable version")
    for pkg in plan["packages"]:
        require(set(pkg) == {"name", "version", "integrity"}
                and re.fullmatch(r"sha512-[A-Za-z0-9+/]{86}==", pkg["integrity"]), "Invalid package")
    return plan
