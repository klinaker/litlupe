import json
import re
import sys
from datetime import date, timedelta
from pathlib import Path

PROPERTIES = Path(__file__).resolve().parents[1] / "intellij/gradle.properties"
MAX_IDE_BRANCH = next(
    int(line.removeprefix("maxIdeBranch="))
    for line in PROPERTIES.read_text().splitlines()
    if line.startswith("maxIdeBranch=")
)


def preview_targets(releases, today):
    def build(item):
        return tuple(map(int, item["build"].split(".")))

    stable = max(build(item) for item in releases if item["type"] == "release")
    candidates = (
        item
        for item in releases
        if item["type"] in ("eap", "rc")
        and re.fullmatch(r"[0-9]{3}\.[0-9]+\.[0-9]+", item["build"])
        and (number := build(item)) > stable
        and number[0] <= MAX_IDE_BRANCH
        and item["downloads"].get("linux", {}).get("link")
        # JetBrains Starter rejects EAP builds after 30 days.
        and (item["type"] != "eap" or date.fromisoformat(item["date"]) >= today - timedelta(days=30))
    )
    latest = max(candidates, key=build, default=None)
    return [{"target": f'{latest["type"]}-{latest["build"]}'}] if latest else []


if __name__ == "__main__":
    print(json.dumps(preview_targets(json.load(sys.stdin)["IIU"], date.today())))
