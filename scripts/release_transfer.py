"""One ephemeral, uncommitted tree per Actions attempt. No working tree checkout."""
import subprocess
import tempfile
import time
from pathlib import Path

from release_common import URL, keep, output, require, run


def ref(attempt):
    return f"refs/litlupe/signed/{attempt}"


def remote_tree(remote, attempt):
    line = output("git", "ls-remote", remote, ref(attempt))
    return line.split()[0] if line else None


def send(remote, attempt, paths, receipt):
    with tempfile.TemporaryDirectory() as repo:
        run("git", "init", "--bare", "-q", repo)
        entries = []
        for path in paths:
            blob = output("git", "hash-object", "-w", "--stdin", input=path.read_bytes(), cwd=repo)
            entries.append(f"100644 blob {blob}\t{path.name}\n")
        tree = output("git", "mktree", input="".join(entries).encode(), cwd=repo)
        keep(receipt, tree.encode())
        current = remote_tree(remote, attempt)
        require(current in (None, tree), "Different transfer already exists")
        if not current:
            run("git", "push", "--force-with-lease=" + ref(attempt) + ":", remote,
                f"{tree}:{ref(attempt)}", cwd=repo)
        require(remote_tree(remote, attempt) == tree, "Transfer not visible")


def receive(attempt, paths, remote=URL):
    for _ in range(100):
        if tree := remote_tree(remote, attempt):
            with tempfile.TemporaryDirectory() as repo:
                run("git", "init", "--bare", "-q", repo)
                run("git", "fetch", "--no-tags", remote, ref(attempt), cwd=repo)
                require(output("git", "rev-parse", "FETCH_HEAD", cwd=repo) == tree, "Transfer changed")
                for path in paths:
                    keep(path, subprocess.check_output(["git", "cat-file", "blob", f"{tree}:{path.name}"], cwd=repo))
                return
        print("Waiting for reviewed signed archives", flush=True)
        time.sleep(20)
    raise TimeoutError("Signing window expired")


def remove(remote, attempt, receipt):
    if tree := remote_tree(remote, attempt):
        require(receipt.read_text() == tree, "Refusing to delete an unrelated transfer")
        run("git", "push", f"--force-with-lease={ref(attempt)}:{tree}", remote, ":" + ref(attempt))
