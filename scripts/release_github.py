"""Reconcile annotated tags, draft releases and manifest assets without replacing them."""
import hashlib
import json
import re
import subprocess

from release_common import MANIFEST, REPO, URL, api, keep, output, require, run


def notes(version, commit, attempts):
    changelog = output("git", "show", f"{commit}:CHANGELOG.md")
    sections = re.split(r"^## ", changelog, flags=re.M)
    entry, = [s for s in sections if re.match(re.escape(version) + r" — \d{4}-\d\d-\d\d\n", s)]
    links = [f"{URL}/actions/runs/{a.replace('/', '/attempts/')}" for a in sorted(set(attempts))]
    return (entry.partition("\n")[2].strip() + "\n\nVerified npm downloads, SLSA provenance metadata "
            "and fresh consumer installs.\n\n" + "\n".join(links))


def tag_state(tag, commit, directory):
    ref = "refs/tags/" + tag
    local = output("git", "tag", "--list", tag)
    remote = dict(line.split()[::-1] for line in
                  output("git", "ls-remote", "origin", ref, ref + "^{}").splitlines())
    if local:
        require(output("git", "cat-file", "-t", ref) == "tag"
                and output("git", "rev-parse", ref + "^{}") == commit, "Conflicting local tag")
    if remote:
        require(remote.get(ref + "^{}") == commit, "Remote tag moved or is lightweight")
        if local:
            require(output("git", "rev-parse", ref) == remote[ref], "Tag objects differ")
        keep(directory / "tag.json", remote[ref])
    else:
        require(not (directory / "tag.json").exists(), "Previously observed remote tag disappeared")
    return bool(local), bool(remote)


def release_state(tag, directory):
    pages = json.loads(output("gh", "api", "--paginate", "--slurp", f"repos/{REPO}/releases?per_page=100"))
    matches = [r for page in pages for r in page if r["tag_name"] == tag]
    if not matches:
        require(not (directory / "release.json").exists(), "Previously observed release disappeared")
        return None
    release, = matches
    keep(directory / "release.json", int(release["id"]))
    return release


def check_release(release, directory, title, body):
    require(not release["prerelease"] and release["name"] == title
            and release["body"].replace("\r\n", "\n").strip() == body, "Conflicting GitHub release")
    if not release["assets"]:
        require(not (directory / "asset.json").exists(), "Previously verified asset disappeared")
        return False
    asset, = release["assets"]
    require(asset["name"] == MANIFEST and asset["state"] == "uploaded", "Unexpected release asset")
    data = subprocess.check_output(["gh", "api", f'repos/{REPO}/releases/assets/{asset["id"]}',
                                    "-H", "Accept: application/octet-stream"])
    require(data == (directory / MANIFEST).read_bytes(), "Published manifest differs")
    keep(directory / "asset.json", {"id": int(asset["id"]), "sha256": hashlib.sha256(data).hexdigest()})
    return True


def publish(directory, tag, commit, body):
    title = "LitLupe " + tag[1:]
    local, remote = tag_state(tag, commit, directory)
    release = release_state(tag, directory)
    if release:
        require(remote, "Release exists without its annotated tag")
        require(not release["draft"] or release["target_commitish"] == commit, "Draft targets a different commit")
    if not remote:
        if not local:
            run("git", "tag", "-a", tag, commit, "-m", title)
        run("git", "push", "origin", "refs/tags/" + tag)
        require(tag_state(tag, commit, directory)[1], "Missing remote tag")
    if not release:
        release = api("releases", "-f", f"tag_name={tag}", "-f", f"name={title}", "-f", f"body={body}",
                      "-f", f"target_commitish={commit}", "-F", "draft=true")
        keep(directory / "release.json", int(release["id"]))
    if not check_release(release, directory, title, body):
        require(release["draft"], "Public release has no manifest. Reconcile manually")
        run("gh", "release", "upload", tag, directory / MANIFEST, "--repo", REPO)
        release = release_state(tag, directory)
        require(check_release(release, directory, title, body), "Missing uploaded asset")
    if release["draft"]:
        require(release["target_commitish"] == commit, "Draft targets a different commit")
        require(tag_state(tag, commit, directory)[1], "Tag disappeared")
        api(f'releases/{release["id"]}', "-X", "PATCH", "-F", "draft=false", "-f", "make_latest=true")
    latest = api("releases/latest")
    require(latest["id"] == release["id"] and latest["tag_name"] == tag and not latest["draft"]
            and check_release(latest, directory, title, body) and tag_state(tag, commit, directory)[1],
            "Verify public latest release")
    print(latest["html_url"])
