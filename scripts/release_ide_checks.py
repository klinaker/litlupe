"""Native IntelliJ package comparison and signed acceptance evidence."""
import hashlib
import io
import json
import re
import stat
import zipfile
from pathlib import Path

from ide_e2e_summary import EXPECTED, report
from release_common import REGISTRY, require

GRADLE = Path("intellij/build.gradle.kts").read_text()
VERSION = re.search(r'^version = "(\d+\.\d+\.\d+)"$', GRADLE, re.M)[1]
PLATFORMS = {target.replace("_", "-", 1): platform for target, platform in
             re.findall(r'"(\w+)" to "([\w-]+)"', GRADLE.split("val platforms =")[1].split(")")[0])}
LINUX = [t for t, p in PLATFORMS.items() if p.startswith("linux-")]
MAC, = [t for t, p in PLATFORMS.items() if p.startswith("darwin-")]
SERVER = json.loads(Path("packages/language-server/package.json").read_bytes())["version"]
NATIVE = re.search(r"^  typescript-7\.1: npm:typescript@([\d.]+)$",
                   Path("pnpm-workspace.yaml").read_text(), re.M)[1]
BUILD = Path("intellij/build")


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def filename(target, signed=False):
    return f"litlupe-{VERSION}-{target}" + ("-signed.zip" if signed else ".zip")


def contents(source, main_jar=False, normalize=True):
    files = {}
    seen = set()
    with zipfile.ZipFile(source) as archive:
        for item in archive.infolist():
            name = item.filename
            mode = item.external_attr >> 16
            require(name not in seen and not stat.S_ISLNK(mode) and "\\" not in name
                    and not re.search(r"(^/|(^|/)\.\.?(/|$)|\.(pem|key|crt|log|p12|png)$|/\.npmrc$)", name, re.I),
                    f"Unexpected archive path {name}")
            seen.add(name)
            if item.is_dir():
                continue
            data = archive.read(item)
            require(not re.search(rb"-----BEGIN (?:RSA |EC |ENCRYPTED )?PRIVATE KEY-----|/home/runner/work/|/Users/[^/]+/", data),
                    f"Unexpected path or secret in {name}")
            if main_jar and name == "META-INF/MANIFEST.MF" and normalize:
                # The Gradle plugin records host-specific OS and JDK versions.
                for field in (b"OS", b"JVM"):
                    data, count = re.subn(rb"(?m)^Build-" + field + rb": [ -~]+\r?\n", b"", data)
                    require(count == 1, "Unexpected host metadata")
            if name.endswith(".jar"):
                value = contents(io.BytesIO(data), name == f"litlupe/lib/litlupe-{VERSION}.jar", normalize)
            else:
                value = hashlib.sha256(data).digest()
            files[name] = (mode, value)
    return files


def inspect(path, target):
    files = contents(path)
    modules = "litlupe/server/node_modules/"
    compiler = modules + "@typescript/typescript-" + PLATFORMS[target]
    require(files[compiler + "/lib/tsc"][0] & 0o777 == 0o755, "Non-executable compiler")
    with zipfile.ZipFile(path) as archive:
        for pkg, version in (("@litlupe/language-server", SERVER), ("typescript-7.1", NATIVE)):
            require(json.loads(archive.read(modules + pkg + "/package.json"))["version"] == version,
                    f"Wrong bundled {pkg}")
    return files


def compare(reference, incoming, target):
    require(inspect(reference, target) == inspect(incoming, target), f"Unexplained {target} ZIP differences")


def records(build, digest, server, log, count, previous):
    report(build, "signed release")
    require(f"Confirmed {count} installed release files" in log and count > 0, "Missing installed file comparison")
    paths = set((build / "ide-e2e-results").glob("*/versions.txt")) - previous
    names = sorted(p.parent.name.split("-")[0] for p in paths)
    require(names == sorted(cls.split(".")[-1] for cls, _ in EXPECTED), "Wrong scenario records")
    version = server["version"]
    url = f"{REGISTRY}@litlupe/language-server/-/language-server-{version}.tgz"
    for path in paths:
        lines = path.read_text().splitlines()
        require([line for line in lines if line.startswith("language-server ")] ==
                [f"language-server {version} {url} {server['integrity']}"], f"Wrong public server in {path}")
        require([line.split("  ")[0] for line in lines if re.match(r"^[a-f0-9]{64}  ", line)] == [digest],
                f"Wrong signed ZIP in {path}")
        require(any(line.endswith(f" native TypeScript {NATIVE}") for line in lines), f"Wrong compiler in {path}")
    return names
