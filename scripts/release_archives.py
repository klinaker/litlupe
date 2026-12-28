"""Check packed files without extracting or executing any archive."""
import base64
import hashlib
import json
import re
import tarfile
from pathlib import Path

from release_common import REGISTRY, URL, require


def entries(value):
    if isinstance(value, dict):
        for child in value.values():
            yield from entries(child)
    elif value:
        yield value.removeprefix("./")


def inspect_package(archive, pkg):
    name = pkg["name"]
    short = name.split("/")[1]
    source = json.loads(Path(f"packages/{short}/package.json").read_bytes())
    files = set()
    for member in archive:
        path = member.name.removeprefix("package/")
        require(member.isfile() and member.name == "package/" + path and path not in files
                and not re.search(r"(^|/)(\.|src/|tests?/|fixtures?/|node_modules/|/)|\\", path)
                and not re.search(r"\.(test|spec)\.", path)
                and (path in {"README.md", "LICENSE.md", "package.json", *source["files"]}
                     or re.fullmatch(r"lib/.+\.(js|json|d\.ts(\.map)?)", path)), f"Unexpected {member.name}")
        files.add(path)
    packed = json.load(archive.extractfile("package/package.json"))
    required = {"README.md", "LICENSE.md"}
    for key in ("name", "version", "bin", "main", "types", "exports", "publishConfig"):
        require(packed.get(key) == source.get(key), f"Changed {key} in {name}")
    require(packed["version"] == pkg["version"] and packed["name"] == name
            and packed["repository"]["url"].removeprefix("git+") == URL + ".git"
            and packed["publishConfig"] == {"registry": REGISTRY, "access": "public"}, "Wrong package metadata")
    for key in ("bin", "main", "types", "exports"):
        required.update(entries(packed.get(key)))
    required.update({"language-server": ["lib/analysis-worker.js"],
                     "ts-plugin": ["lib/ts-plugin/ts-plugin.js"],
                     "analyzer": ["lib/config.schema.json"]}.get(short, []))
    require(required <= files, f"Missing {required - files} in {name}")
    catalog = dict(re.findall(r"^  '?([^' :]+)'?: (\S+)$", Path("pnpm-workspace.yaml").read_text()
                              .split("\ncatalog:\n")[1].split("\n\n")[0], re.M))
    for section in ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies"):
        expected = {}
        for dep, value in source.get(section, {}).items():
            if dep.startswith("@litlupe/"):
                value = pkg["version"]
            elif value == "catalog:":
                value = catalog[dep]
            expected[dep] = value
        require(packed.get(section, {}) == expected, f"Wrong {section} in {name}")
    require(not re.search(r'"(?:workspace|catalog):', json.dumps(packed)), "Unresolved dependency")
    print(f"Inspected {name} ({len(files)} files) {pkg['integrity']}")


def inspect_archives(plan, directory):
    packages = {p["name"]: p for p in plan["packages"]}
    for path in directory.glob("*.tgz"):
        digest = base64.b64encode(hashlib.sha512(path.read_bytes()).digest()).decode()
        with tarfile.open(path, "r:gz") as archive:
            pkg = packages.pop(json.load(archive.extractfile("package/package.json"))["name"])
            require(pkg["integrity"] == "sha512-" + digest, f"Wrong SHA-512 for {path}")
            inspect_package(archive, pkg)
    require(not packages, f"Missing archives for {list(packages)}")
