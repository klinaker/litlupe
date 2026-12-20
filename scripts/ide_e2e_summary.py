import csv
import os
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from pathlib import Path

EXPECTED = {
    ("io.github.litlupe.StartupTest", "automaticStartup()"),
    ("io.github.litlupe.BindingDeclarationTest", "declareAcrossFiles()"),
    ("io.github.litlupe.BrokenPinTest", "mismatchWarningAndRecovery()"),
    ("io.github.litlupe.CompilerFallbackTest", "fallbackNotificationAndExplicitTs6()"),
    ("io.github.litlupe.CompletionTest", "completeProperty()"),
    ("io.github.litlupe.CssInjectionTest", "cssDiagnosticsAroundInterpolation()"),
    ("io.github.litlupe.EventListenerTest", "correctListener()"),
    ("io.github.litlupe.MissingImportTest", "importElement()"),
    ("io.github.litlupe.NavigationTest", "declarations()"),
    ("io.github.litlupe.QuickFixTest", "correctBindingsAndTag()"),
    ("io.github.litlupe.RenameTest", "projectRename()"),
    ("io.github.litlupe.SettingsUiTest", "overridesAndRecovery()"),
}
COLUMNS = ("Scenario", "Editor", "Backend wait", "Interactions", "Diagnostics", "Save and verify")


def read_timings(path):
    timings = defaultdict(Counter)
    if not path.exists():
        return timings
    with path.open() as stream:
        for row in csv.DictReader(stream, delimiter="\t"):
            scope, operation, ms = row["scope"], row["operation"], row["elapsed_ms"]
            if not ms or not ms.isdigit():
                continue
            if scope != "Suite":
                if operation in ("Open editor", "Recheck editor", "Reopen editor"):
                    operation = "Editor"
                elif operation not in COLUMNS:
                    operation = "Interactions"
            timings[scope][operation] += int(ms)
    return timings


def report(build, target):
    timings = read_timings(build / "ide-e2e-timings.tsv")
    reports = (build / "test-results/testLitLupeUi").glob("TEST-*.xml")
    suites = [ET.parse(path).getroot() for path in reports]
    cases = [case for suite in suites for case in suite.iter("testcase")]
    passed = {
        (case.attrib["classname"], case.attrib["name"])
        for case in cases
        if not any(case.find(tag) is not None for tag in ("failure", "error", "skipped"))
    }
    failed = [
        suite.get("name")
        for suite in suites
        if any(int(suite.get(key, 0)) for key in ("failures", "errors", "skipped"))
    ]

    print(f"### IDE E2E ({target}, advisory)\n")
    if timings["Suite"]:
        print("| Shared operation | Seconds |")
        print("| --- | ---: |")
        for operation, ms in timings["Suite"].items():
            print(f"| {operation} | {ms / 1000:.3f} |")
        print()

    print("Scenario times in seconds, excluding shared setup and shutdown. Repeated operations are summed.\n")
    print("| Test | Result | Total | " + " | ".join(COLUMNS[1:]) + " |")
    print("| --- | --- |" + " ---: |" * len(COLUMNS))
    for cls, method in sorted(EXPECTED):
        name = cls.rsplit(".", 1)[-1]
        status = "passed" if (cls, method) in passed else "failed, skipped or missing"
        times = timings[name]
        values = " | ".join(f"{times[key] / 1000:.3f}" if key in times else "—" for key in COLUMNS)
        print(f"| {name}.{method} | {status} | {values} |")
    if failed:
        print(f"\nSuites with failures, errors or skips — {failed}")
    if failed or len(cases) != len(EXPECTED) or passed != EXPECTED:
        raise SystemExit(
            f"Expected all {len(EXPECTED)} IDE tests to pass, got {len(cases)} cases, "
            f"missing {sorted(EXPECTED - passed)}, failing suites {failed}"
        )


if __name__ == "__main__":
    report(Path("intellij/build"), os.environ["IDEA_TARGET"])
