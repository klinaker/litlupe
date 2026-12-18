from datetime import date
from unittest import TestCase

from idea_preview import MAX_IDE_BRANCH, preview_targets


class IdeaPreviewTest(TestCase):
    def test_selects_one_newer_available_build(self):
        today = date(2026, 12, 18)
        stable = {"type": "release", "build": "263.9005.84"}
        eap = {
            "type": "eap",
            "build": "271.999.9",
            "date": "2026-12-17",
            "downloads": {"linux": {"link": "idea.tar.gz"}},
        }
        rc = dict(eap, type="rc", build="271.1000.1")
        expired = dict(eap, date="2026-10-01")
        superseded = dict(rc, build="263.9005.22")
        unsupported = dict(eap, build=f"{MAX_IDE_BRANCH + 1}.1.1")

        self.assertEqual(preview_targets([stable, unsupported], today), [])
        self.assertEqual(
            preview_targets([stable, unsupported, rc], today),
            [{"target": "rc-271.1000.1"}],
        )
        self.assertEqual(preview_targets([rc, stable, eap], today), [{"target": "rc-271.1000.1"}])
        self.assertEqual(
            preview_targets([stable, eap, dict(rc, downloads={})], today),
            [{"target": "eap-271.999.9"}],
        )
        self.assertEqual(preview_targets([stable, expired, superseded], today), [])
