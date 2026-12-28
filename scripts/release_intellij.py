"""Coordinate the local signing Mac and the original native Linux runners."""
import argparse
import hashlib
import json
import os
import platform
import re
import tempfile
from pathlib import Path

import release_transfer as transfer
from release_common import (MANIFEST, REPO, URL, api, artifact, check_origin, check_run,
                            checkout, download, keep, manifest, output, require, run, state_dir)
from release_ide_checks import (BUILD, EXPECTED, LINUX, MAC, PLATFORMS, VERSION, compare,
                                contents, filename, inspect, records, sha)

SIGNER = Path("intellij/release.sh")
CERT = Path.home() / "Library/Application Support/LitLupe/signing/chain.crt"


def host():
    cpu = {"aarch64": "arm64", "arm64": "arm64", "x86_64": "x64"}[platform.machine()]
    target, = [t for t, p in PLATFORMS.items() if p == f"{platform.system().lower()}-{cpu}"]
    return target


def reference(target):
    return BUILD / "distributions" / filename(target)


def identity(commit, plan, attempt):
    server, = [pkg for pkg in plan["packages"] if pkg["name"] == "@litlupe/language-server"]
    return dict(commit=commit, attempt=attempt, version=VERSION, server=server,
                manifest=hashlib.sha256(json.dumps(plan, sort_keys=True).encode()).hexdigest())


def build():
    print("Building and inspecting native variants", flush=True)
    run("pnpm", "install", "--frozen-lockfile")
    run("./gradlew", "check", "inspectZip", "--console=plain", cwd="intellij")


def check_payload(signed, unsigned):
    require(contents(signed, normalize=False) == contents(unsigned, normalize=False), "Signed payload changed")


def verify(signed, unsigned):
    run(SIGNER, "verify", signed)
    check_payload(signed, unsigned)


def accept(directory, target, info):
    unsigned, signed = directory / filename(target), directory / filename(target, True)
    require(host() == target and sha(reference(target)) == sha(unsigned) == info["unsigned"],
            "Expected the original native build")
    digest = sha(signed)
    verify(signed, unsigned)
    count = len(inspect(unsigned, target))
    prior = set((BUILD / "ide-e2e-results").glob("*/versions.txt"))
    cmd = ["./gradlew", "testLitLupeUi", f"-PreleaseZip={signed.resolve()}",
           "-PserverVersion=" + info["server"]["version"], "--console=plain"]
    if target in LINUX:
        cmd = ["xvfb-run", "-a", "-s", "-screen 0 1920x1080x24", *cmd]
    print("Running signed editor acceptance", target, digest, flush=True)
    with tempfile.TemporaryFile(mode="w+") as log:
        run(*cmd, cwd="intellij", stdout=log, stderr=log)
        log.seek(0)
        scenarios = records(BUILD, digest, info["server"], log.read(), count, prior)
    require(sha(reference(target)) == sha(unsigned) == info["unsigned"] and sha(signed) == digest
            and checkout() == info["commit"], "Build changed during acceptance")
    result = dict(info, signed=digest, installed=count, scenarios=scenarios)
    keep(directory / f"{target}.json", result)
    print(json.dumps(result))


def runner(command, target, directory):
    require(target == host() and target in LINUX, "Wrong Linux host")
    env = os.environ
    commit = checkout()
    require(commit == env["RELEASE"] and env["GITHUB_REPOSITORY"] == REPO,
            "Unexpected checkout")
    attempt = env["GITHUB_RUN_ID"] + "/" + env["GITHUB_RUN_ATTEMPT"]
    info = identity(commit, manifest(env["PLAN"]), attempt)
    unsigned = directory / filename(target)
    if command == "build":
        directory.mkdir(mode=0o700)
        build()
        inspect(reference(target), target)
        require(checkout() == commit, "Checkout changed during build")
        keep(unsigned, reference(target).read_bytes())
        keep(directory / "build.json", dict(info, target=target, unsigned=sha(unsigned)))
        print(target, sha(unsigned))
    else:
        transfer.receive(attempt, [directory / filename(target, True), directory / "chain.crt"])
        os.environ["LITLUPE_CERTIFICATE"] = str(directory.resolve() / "chain.crt")
        evidence = json.loads((directory / "build.json").read_bytes())
        require(evidence == dict(info, target=target, unsigned=sha(unsigned)), "Changed build evidence")
        accept(directory, target, evidence)


def reference_hashes():
    return {t: sha(reference(t)) for t in PLATFORMS}


def review(directory, info, run_id, original):
    require(json.loads((directory.parent.parent / info["commit"] / "build.json").read_bytes()) ==
            reference_hashes(), "Run prepare at this commit before reviewing")
    digests = {}
    for target in PLATFORMS:
        path = directory / filename(target)
        if target == MAC:
            keep(path, reference(target).read_bytes())
        else:
            item = artifact(run_id, f"unsigned-{target}-{info['attempt'].split('/')[1]}")
            require(item, f"Waiting for {target}. Repeat review when both artifacts are ready")
            data = download(item, [path.name, "build.json"])
            keep(path, data[path.name])
            require(json.loads(data["build.json"]) == dict(info, target=target, unsigned=sha(path)),
                    "Build identity or digest mismatch")
        compare(reference(target), path, target)
        digests[target] = sha(path)
    review_path = directory / "review.json"
    keep(directory / MANIFEST, original)
    keep(review_path, dict(info, unsigned=digests))
    print(review_path.read_text(), "\nReview SHA-256", sha(review_path))


def sign(directory, info, reviewed):
    data = (directory / "review.json").read_bytes()
    require(hashlib.sha256(data).hexdigest() == reviewed, "Supply the reviewed SHA-256")
    digests = json.loads(data)["unsigned"]
    require(json.loads(data) == dict(info, unsigned=digests) and set(digests) == set(PLATFORMS),
            "Wrong review")
    for target, digest in digests.items():
        unsigned = directory / filename(target)
        require(sha(unsigned) == digest, "Reviewed ZIP changed")
        compare(reference(target), unsigned, target)
    for target, digest in digests.items():
        unsigned, signed = directory / filename(target), directory / filename(target, True)
        if signed.exists():
            verify(signed, unsigned)
        else:
            run(SIGNER, "sign", unsigned, digest)  # The signer verifies before copying.
            check_payload(signed, unsigned)
    require(sha(CERT) == re.search(r'check_hash "\$tmp/chain.crt" ([a-f0-9]{64})', SIGNER.read_text())[1],
            "Unexpected certificate")
    transfer.send(output("git", "remote", "get-url", "--push", "origin"), info["attempt"],
                  [CERT, *(directory / filename(t, True) for t in LINUX)], directory / "transfer")
    accept(directory, MAC, dict(info, target=MAC, unsigned=digests[MAC]))


def deliver(directory, info, run_id, number):
    results = []
    for target in PLATFORMS:
        path = directory / f"{target}.json"
        item = artifact(run_id, f"accepted-{target}-{number}") if target in LINUX else None
        if item and not item["expired"]:
            result = json.loads(download(item, [path.name])[path.name])
        else:
            result = json.loads(path.read_bytes())
        unsigned, signed = directory / filename(target), directory / filename(target, True)
        reviewed = json.loads((directory / "review.json").read_bytes())["unsigned"]
        require(sha(unsigned) == reviewed[target], "Unsigned ZIP changed after review")
        require(result == dict(info, target=target, unsigned=sha(unsigned), signed=sha(signed),
                               installed=len(inspect(unsigned, target)),
                               scenarios=sorted(cls.split(".")[-1] for cls, _ in EXPECTED)), "Wrong signed evidence")
        verify(signed, unsigned)
        keep(path, result)
        results.append(result)
    for result in results:
        signed = directory / filename(result["target"], True)
        dest = Path.home() / "Downloads" / signed.name
        keep(dest, signed.read_bytes())
        require(sha(dest) == result["signed"], "Delivery mismatch")
        print(dest, json.dumps(result))
    keep(directory / "delivered.json", results)


def mac(args):
    require(host() == MAC and not os.getenv("CI") and not os.getenv("LITLUPE_CERTIFICATE"),
            "Use the configured signing Mac")
    check_origin()
    commit = checkout()
    if args.command == "prepare":
        build()
        require(checkout() == commit, "Checkout changed")
        keep(state_dir("intellij", VERSION, commit) / "build.json", reference_hashes())
        return
    require(args.attempt and re.fullmatch(r"[1-9]\d*/[1-9]\d*", args.attempt), "Supply RUN/ATTEMPT")
    run_id, number = map(int, args.attempt.split("/"))
    live = api(f"actions/runs/{run_id}/attempts/{number}")
    require(check_run(live, "release_intellij", commit) == args.attempt, "Run attempt changed")
    directory = state_dir("intellij", VERSION, str(run_id), str(number))
    print(directory, f"{URL}/actions/runs/{run_id}/attempts/{number}", live["status"], live["conclusion"])
    if args.command == "status":
        for target in LINUX:
            for phase in ("unsigned", "accepted"):
                name = f"{phase}-{target}-{number}"
                item = artifact(run_id, name)
                print(name, "ready" if item and not item["expired"] else "unavailable")
        print(sorted(p.name for p in directory.iterdir()), "remote transfer", transfer.remote_tree(URL, args.attempt))
        return
    if args.command == "cleanup":
        require(live["status"] == "completed", "Hosts still active")
        require(live["conclusion"] != "success" or (directory / "delivered.json").exists(), "Deliver first")
        transfer.remove("origin", args.attempt, directory / "transfer")
        for target in LINUX:
            for prefix in ("unsigned", "accepted"):
                if item := artifact(run_id, f"{prefix}-{target}-{number}"):
                    api(f'actions/artifacts/{item["id"]}', "-X", "DELETE")
        return
    if args.command in ("review", "sign"):
        require(live["status"] == "in_progress", "Original build hosts are no longer available")
    if args.command == "review":
        require(args.manifest, "Supply --manifest")
        data = args.manifest.read_bytes()
        return review(directory, identity(commit, manifest(data), args.attempt), run_id, data)
    info = identity(commit, manifest((directory / MANIFEST).read_bytes()), args.attempt)
    if args.command == "resume":
        require(live["status"] == "in_progress" or live["conclusion"] == "success", "Linux acceptance failed")
        receipt = directory / "transfer"
        require(receipt.is_file() and transfer.remote_tree(URL, args.attempt) == receipt.read_text(),
                "Complete the reviewed signing and transfer step first")
        reviewed = json.loads((directory / "review.json").read_bytes())
        accept(directory, MAC, dict(info, target=MAC, unsigned=reviewed["unsigned"][MAC]))
    elif args.command == "deliver":
        require(live["conclusion"] == "success", "Require both native jobs to pass")
        deliver(directory, info, run_id, number)
    else:
        sign(directory, info, args.reviewed)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["matrix", "build", "accept", "prepare", "review", "sign",
                                            "deliver", "status", "cleanup", "resume"])
    parser.add_argument("attempt", nargs="?")
    parser.add_argument("--manifest", type=Path)
    parser.add_argument("--reviewed")
    args = parser.parse_args()
    if args.command == "matrix":
        print(json.dumps(LINUX))
    elif args.command in ("build", "accept"):
        runner(args.command, os.environ["TARGET"], Path(os.environ["RUNNER_TEMP"]) / "transfer")
    else:
        mac(args)
