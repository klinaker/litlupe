"""Operate on one reviewed npm plan. Only dispatch and publish write remote state."""
import argparse
import hashlib
import json
import re
import tempfile
import urllib.request
from pathlib import Path

from release_archives import inspect_archives
from release_common import (MANIFEST, REGISTRY, REPO, api, artifact, check_origin, check_run,
                            checkout, download, keep, manifest, output, require, run, state_dir)
from release_github import notes, publish, release_state, tag_state

PUBLIC = ".agents/skills/litlupe-release/scripts/verify-public.mjs"


def summary(data, plan, attempt):
    # Never persist arbitrary artifact fields, including approval links.
    packages = {p["name"]: p for p in plan["packages"]}
    entries = []
    for item in json.loads(data)["publishedPackages"]:
        pkg = packages.pop(item["name"])
        require(all(item[key] == value for key, value in pkg.items()), "Summary differs from plan")
        require(re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", item["stageId"]), "Invalid stage ID")
        entries.append(dict(pkg, stageId=item["stageId"]))
    return {"attempt": attempt, "publishedPackages": entries}


def attempts(directory, plan):
    runs = api(f'actions/workflows/release_npm.yml/runs?head_sha={plan["commit"]}&per_page=100')
    require(runs["total_count"] == len(runs["workflow_runs"]), "Incomplete Actions history")
    active = False
    known = set()
    for info in runs["workflow_runs"]:
        check_run(info, "release_npm", plan["commit"])
        active |= info["status"] != "completed"
        for number in range(1, info["run_attempt"] + 1):
            attempt = f'{info["id"]}/{number}'
            path = directory / f'attempt-{info["id"]}-{number}.json'
            known.add(path)
            print("Actions", attempt, info["status"], info["conclusion"])
            item = artifact(info["id"], f"npm-staging-{number}")
            if item and not item["expired"]:
                name = "pnpm-publish-summary.json"
                keep(path, summary(download(item, [name])[name], plan, attempt))
            elif not path.exists():
                print("Missing staging evidence", attempt)
    require(set(directory.glob("attempt-*.json")) <= known, "Saved attempt missing from Actions history")
    return runs["total_count"], active


def public_versions(plan):
    result = set()
    for pkg in plan["packages"]:
        name = pkg["name"]
        with urllib.request.urlopen(REGISTRY + name.replace("/", "%2f"), timeout=30) as response:
            metadata = json.load(response)
        require(metadata["name"] == name, "Wrong registry package")
        entry = metadata["versions"].get(pkg["version"])
        if entry:
            require(entry["dist"]["integrity"] == pkg["integrity"], f"Wrong public integrity for {name}")
            result.add(name)
        print(name, "public" if entry else "unpublished", "latest", metadata["dist-tags"]["latest"])
    return result


def reconcile(plan, summaries, public, pending, accepted_ids=()):
    by_name = {}
    seen = set()
    for attempt in summaries:
        for pkg in attempt["publishedPackages"]:
            require(pkg["stageId"] not in seen, "Repeated stage ID")
            seen.add(pkg["stageId"])
            by_name.setdefault(pkg["name"], []).append((attempt["attempt"], pkg))
    remaining = {s["packageName"]: s for s in pending}
    require(len(remaining) == len(pending) and not public.intersection(remaining), "Ambiguous pending stages")
    expected = {p["name"] for p in plan["packages"]}
    require(public | remaining.keys() == expected, "Partial upload or propagation delay. Reconcile, never redispatch")
    accepted, staged = {}, []
    for name in sorted(expected):
        candidates = by_name.get(name, [])
        if name in public:
            if len(candidates) > 1:
                candidates = [pair for pair in candidates if pair[1]["stageId"] in accepted_ids]
            require(len(candidates) == 1, f"Reconcile accepted attempt for {name} with provenance")
            attempt, pkg = candidates[0]
            accepted.setdefault(attempt, []).append(pkg)
        else:
            stage = remaining[name]
            matches = [p for _, p in candidates if p["stageId"] == stage["id"]]
            require(len(matches) == 1 and stage["tag"] == "latest"
                    and stage["version"] == matches[0]["version"], f"Missing or conflicting evidence for {name}")
            staged.append(matches[0])
    require(set(accepted_ids) <= {p["stageId"] for group in accepted.values() for p in group},
            "Unexpected accepted ID")
    return accepted, staged


def verify(directory, accepted, staged, reader):
    original = directory / MANIFEST
    with tempfile.TemporaryDirectory() as temp:
        files = []
        for attempt, entries in accepted.items():
            path = Path(temp) / str(len(files))
            keep(path, {"attempt": attempt, "publishedPackages": entries})
            files.append(path)
        if files:
            run("node", PUBLIC, original, *(["--partial"] if staged else []), *files)
        if staged:
            pending = Path(temp) / "pending.json"
            keep(pending, {"publishedPackages": staged})
            result = output(*reader, original, *(["--partial"] if files else []), pending)
        else:
            run(*reader, "--preflight")
        evidence = {"manifestSha256": hashlib.sha256(original.read_bytes()).hexdigest(),
                    "public": accepted, "pending": staged, "consumerTests": not staged,
                    "verifiedDownloads": True, "verifiedSlsa": sorted(accepted)}
        key = hashlib.sha256(json.dumps(evidence, sort_keys=True).encode()).hexdigest()
        keep(directory / f"verified-{key}.json", evidence)
        if staged:
            print(result)


def load_attempt(path, plan):
    run_id, number = path.stem.split("-")[1:]
    require(run_id.isdigit() and number.isdigit(), "Invalid attempt filename")
    data = path.read_bytes()
    checked = summary(data, plan, run_id + "/" + number)
    require(checked == json.loads(data), "Attempt identity changed")
    return checked


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["init", "inspect", "status", "dispatch", "resume", "publish"])
    parser.add_argument("--npm-login", action="store_true")
    parser.add_argument("--out", type=Path, help="Directory with dry-run manifest and packed archives")
    parser.add_argument("--accepted-id", action="append", default=[], help="Resolve ambiguous public attempts")
    parser.add_argument("--approved", action="store_true", help="Owner confirmed all approvals, wait for propagation")
    args = parser.parse_args()
    commit = checkout()
    version = json.loads(Path("packages/analyzer/package.json").read_bytes())["version"]
    require(re.fullmatch(r"\d+\.\d+\.\d+", version), "Expected stable version")
    if args.command in ("init", "inspect"):
        require(args.out, "Supply --out")
        data = (args.out / MANIFEST).read_bytes()
        inspect_archives(manifest(data, commit), args.out)
        if args.command == "inspect":
            return
    directory = state_dir("npm", version)
    original = directory / MANIFEST
    print(directory, flush=True)
    if args.command == "init":
        keep(original, data)
        keep(directory / "original.sha256", hashlib.sha256(data).hexdigest())
        return
    data = original.read_bytes()
    require(json.loads((directory / "original.sha256").read_bytes()) == hashlib.sha256(data).hexdigest(),
            "Original manifest changed")
    plan = manifest(data, commit)
    require(plan["packages"][0]["version"] == version, "Different version")
    check_origin()
    reader = ["node", "scripts/verify-staged.mjs"] + (["--npm-login"] if args.npm_login else [])
    tag = "v" + version
    count, active = attempts(directory, plan)
    pending = json.loads(output(*reader, "--list"))
    if args.approved and args.command in ("resume", "publish"):
        require(not pending, "Reconcile remaining stages before full verification")
        # Let the public verifier wait for propagation, including transient registry errors.
        public = {p["name"] for p in plan["packages"]}
    else:
        public = public_versions(plan)
    tags = tag_state(tag, commit, directory)
    release = release_state(tag, directory)
    intent = directory / "dispatch"
    summaries = [load_attempt(p, plan) for p in sorted(directory.glob("attempt-*.json"))]
    print("Dispatch recorded", intent.exists(), "local/remote tag", tags,
          "release", ("draft" if release["draft"] else "public") if release else "absent",
          "pending", pending, "summaries", len(summaries), flush=True)
    if args.command == "status":
        print("Saved verification reports", [p.name for p in directory.glob("verified-*.json")])
        return
    require(not active, "Wait for the existing run")
    if args.command == "dispatch":
        require(not (args.approved or args.accepted_id), "Use resume for previously accepted packages")
        require(not (count or summaries or public or pending or any(tags) or release),
                "Existing release activity. Use status and resume")
        require(output("git", "branch", "--show-current") == "main" and
                output("git", "ls-remote", "origin", "refs/heads/main").split()[0] == commit, "Expected current main")
        run(*reader, "--preflight")
        intent.touch(exist_ok=False)  # Keep the fence even on an ambiguous dispatch failure.
        run("gh", "workflow", "run", "release_npm.yml", "--repo", REPO, "--ref", "main",
            "-f", "manifest=" + data.decode().strip())
        return
    accepted, staged = reconcile(plan, summaries, public, pending, args.accepted_id)
    require(not staged or not (any(tags) or release), "Unexpected tag or release before approval")
    require(not staged or args.command != "publish", "Pending owner approvals")
    verify(directory, accepted, staged, reader)
    if not staged:
        body = notes(version, commit, accepted)
        print(body)
        if args.command == "publish":
            require(checkout() == commit and original.read_bytes() == data, "Candidate changed")
            publish(directory, tag, commit, body)


if __name__ == "__main__":
    main()
