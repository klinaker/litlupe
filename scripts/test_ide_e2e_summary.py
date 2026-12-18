import xml.etree.ElementTree as ET
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from ide_e2e_summary import EXPECTED, report


class IdeE2eSummaryTest(TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.build = Path(directory.name)
        self.timings = self.build / "ide-e2e-timings.tsv"
        self.xml = self.build / "test-results/testLitLupeUi/TEST-editor.xml"
        self.xml.parent.mkdir(parents=True)
        self.suite = ET.Element("testsuite", name="editor")
        for cls, method in sorted(EXPECTED):
            ET.SubElement(self.suite, "testcase", classname=cls, name=method, time="99")
        self.summary = StringIO()

    def run_report(self):
        ET.ElementTree(self.suite).write(self.xml)
        with redirect_stdout(self.summary):
            report(self.build, "stable")

    def test_sums_waits_without_charging_shared_startup_to_first_test(self):
        self.timings.write_text(
            "scope\toperation\telapsed_ms\n"
            "Suite\tLaunch IDEA\t81000\n"
            "StartupTest\tOpen editor\t250\n"
            "StartupTest\tRecheck editor\t150\n"
            "StartupTest\tBackend wait\t0\n"
            "StartupTest\tInvoke ShowErrorDescription\t10\n"
            "StartupTest\tTooltip wait\t20\n"
            "StartupTest\tDiagnostics\t50\n"
            "StartupTest\tDiagnostics\t200\n"
            "StartupTest\tScenario\t1500\n"
        )
        self.run_report()
        self.assertIn("| Launch IDEA | 81.000 |", self.summary.getvalue())
        self.assertIn(
            "| StartupTest.automaticStartup() | passed | 1.500 | 0.400 | 0.000 | 0.030 | 0.250 | — |",
            self.summary.getvalue(),
        )

    def test_reports_partial_timings_and_still_rejects_failed_test(self):
        ET.SubElement(self.suite[0], "failure")
        self.timings.write_text("scope\toperation\telapsed_ms\nSuite\tPrepare fixture\t4199\n")
        with self.assertRaises(SystemExit):
            self.run_report()
        self.assertIn("| Prepare fixture | 4.199 |", self.summary.getvalue())
        self.assertIn("failed, skipped or missing", self.summary.getvalue())

    def test_rejects_missing_test_even_without_timings(self):
        self.suite.remove(self.suite[0])
        with self.assertRaises(SystemExit):
            self.run_report()
        self.assertIn("failed, skipped or missing", self.summary.getvalue())
