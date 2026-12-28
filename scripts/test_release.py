"""Offline release checks. No real signing identity, remote repository or registry."""
import base64
import contextlib
import hashlib
import io
import json
import os
import subprocess
import tarfile
import tempfile
import unittest
import uuid
import zipfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import release_github as github
import release_intellij as ide
import release_npm as npm
import release_transfer as transfer
from release_archives import inspect_package
from release_common import MANIFEST, REPO, check_run, keep, manifest, output, run
from release_ide_checks import EXPECTED, NATIVE, VERSION, contents, records

COMMIT = "a" * 40
PACKAGES = [json.loads(p.read_bytes()) for p in Path("packages").glob("*/package.json")]
PLAN = {"commit": COMMIT, "packages": [
    dict(name=p["name"], version=p["version"], integrity="sha512-" +
         base64.b64encode(hashlib.sha512(p["name"].encode()).digest()).decode()) for p in PACKAGES
]}
ENTRIES = [dict(p, stageId=str(uuid.uuid4())) for p in PLAN["packages"]]
SERVER, = [p for p in PLAN["packages"] if p["name"].endswith("/language-server")]


def pending_stage(pkg):
    return dict(packageName=pkg["name"], id=pkg["stageId"], tag="latest", version=pkg["version"], status="staged")


class Temporary(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        isolated = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
        isolated.update(HOME=temp.name, GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")
        env = patch.dict(os.environ, isolated, clear=True)
        env.start()
        self.addCleanup(env.stop)


class ReleaseTest(Temporary):
    def test_approved_resume_leaves_registry_retries_to_public_verifier(self):
        keep(self.root / MANIFEST, PLAN)
        keep(self.root / "original.sha256", ide.sha(self.root / MANIFEST))
        keep(self.root / "attempt-42-1.json", dict(attempt="42/1", publishedPackages=ENTRIES))
        with (patch("sys.argv", ["release_npm.py", "resume", "--approved"]),
              patch.multiple(npm, checkout=lambda: COMMIT, state_dir=lambda *a: self.root,
                             check_origin=lambda: None, attempts=lambda *a: (1, False),
                             tag_state=lambda *a: (False, False), release_state=lambda *a: None,
                             notes=lambda *a: "notes"),
              patch.object(npm, "public_versions", side_effect=AssertionError("Duplicate registry read")),
              patch.object(npm, "output", return_value=json.dumps([pending_stage(ENTRIES[0])])) as inventory,
              patch.object(npm, "run") as run_command):
            with self.assertRaisesRegex(ValueError, "remaining stages"):
                npm.main()
            run_command.assert_not_called()
            inventory.return_value = "[]"
            npm.main()
            verify, preflight = run_command.call_args_list
            self.assertEqual(verify.args[:3], ("node", npm.PUBLIC, self.root / MANIFEST))
            self.assertNotIn("--partial", verify.args)
            self.assertEqual(preflight.args[-1], "--preflight")

    def test_summary_and_resume(self):
        data = json.dumps({"publishedPackages": [dict(p, approvalUrl="SECRET") for p in ENTRIES]})
        evidence = npm.summary(data, PLAN, "23/2")
        self.assertNotIn("SECRET", json.dumps(evidence))
        public = {ENTRIES[0]["name"]}
        pending = [pending_stage(p) for p in ENTRIES[1:]]
        accepted, remaining = npm.reconcile(PLAN, [evidence], public, pending)
        self.assertEqual(accepted, {"23/2": ENTRIES[:1]})
        self.assertCountEqual(remaining, ENTRIES[1:])
        for stages in [pending[:-1], pending + pending, [dict(p, id=str(uuid.uuid4())) for p in pending]]:
            with self.assertRaises(ValueError):
                npm.reconcile(PLAN, [evidence], public, stages)
        with self.assertRaises(ValueError):
            npm.summary(data.replace(ENTRIES[0]["integrity"], "wrong"), PLAN, "23/2")
        with self.assertRaises(ValueError):
            npm.reconcile(PLAN, [evidence, evidence], public, pending)
        retry = dict(attempt="24/1", publishedPackages=[dict(ENTRIES[0], stageId=str(uuid.uuid4()))])
        with self.assertRaises(ValueError):
            npm.reconcile(PLAN, [evidence, retry], public, pending)
        selected, _ = npm.reconcile(PLAN, [evidence, retry], public, pending, [ENTRIES[0]["stageId"]])
        self.assertEqual(selected, accepted)
        keep(self.root / MANIFEST, PLAN)
        with patch.object(npm, "run") as verify, patch.object(npm, "output", return_value="verified"):
            npm.verify(self.root, accepted, remaining, ["reader"])
            self.assertIn("--partial", verify.call_args.args)
            self.assertFalse(json.loads(next(self.root.glob("verified-*")).read_bytes())["consumerTests"])

    def test_immutable_state_and_identity(self):
        data = json.dumps(PLAN).encode()
        self.assertEqual(manifest(data, COMMIT), PLAN)
        keep(self.root / MANIFEST, data)
        keep(self.root / MANIFEST, data)
        with self.assertRaises(ValueError):
            keep(self.root / MANIFEST, data + b"\n")
        with self.assertRaises(ValueError):
            manifest(json.dumps(dict(PLAN, credentials="secret")))
        live = dict(repository={"full_name": REPO}, event="workflow_dispatch", head_sha=COMMIT,
                    head_branch="main", id=10, run_attempt=3, path=".github/workflows/release_npm.yml")
        self.assertEqual(check_run(live, "release_npm", COMMIT), "10/3")
        for key in ["path", "head_sha", "head_branch", "event"]:
            with self.assertRaises(ValueError):
                check_run(dict(live, **{key: "x"}), "release_npm", COMMIT)

    def test_dispatch_timeout_fences_retries(self):
        keep(self.root / MANIFEST, PLAN)
        keep(self.root / "original.sha256", ide.sha(self.root / MANIFEST))
        def response(*args):
            if "--list" in args:
                return "[]"
            return "main" if "branch" in args else COMMIT
        with (patch("sys.argv", ["release_npm.py", "dispatch"]),
              patch.multiple(npm, checkout=lambda: COMMIT, state_dir=lambda *a: self.root,
                             check_origin=lambda: None, attempts=lambda *a: (0, False),
                             public_versions=lambda p: set(), output=response,
                             tag_state=lambda *a: (False, False), release_state=lambda *a: None),
              patch.object(npm, "run", side_effect=[None, TimeoutError, None, None]) as calls):
            with self.assertRaises(TimeoutError):
                npm.main()
            with self.assertRaises(FileExistsError):
                npm.main()
            self.assertEqual(sum("workflow" in c.args for c in calls.call_args_list), 1)

    def test_archive(self):
        source = json.loads(Path("packages/language-server/package.json").read_bytes())
        source["dependencies"]["@litlupe/analyzer"] = SERVER["version"]
        catalog = Path("pnpm-workspace.yaml").read_text().split("\ncatalog:\n")[1].split("\n\n")[0]
        for line in catalog.splitlines():
            name, value = line.split(": ")
            for section in ("dependencies", "devDependencies"):
                if source[section].get(name.strip(" '")) == "catalog:":
                    source[section][name.strip(" '")] = value
        def check(extra="", worker=True, **changes):
            files = {"package.json": json.dumps(dict(source, **changes)).encode(), "README.md": b"",
                     "LICENSE.md": b"", "lib/cli.js": b""}
            if worker:
                files["lib/analysis-worker.js"] = b""
            if extra:
                files[extra] = b""
            data = io.BytesIO()
            with tarfile.open(fileobj=data, mode="w") as archive:
                for name, value in files.items():
                    info = tarfile.TarInfo("package/" + name)
                    info.size = len(value)
                    archive.addfile(info, io.BytesIO(value))
            data.seek(0)
            with tarfile.open(fileobj=data) as archive:
                inspect_package(archive, SERVER)
        check()
        for change in (dict(worker=False), dict(extra="lib/tests/secret.js"), dict(extra="lib/file.test.js"), dict(extra="src/foo.ts"),
                       dict(extra="lib/../../secret.js"), dict(dependencies={"@litlupe/analyzer": "workspace:*"}),
                       dict(publishConfig={}), dict(repository={"url": "https://example.org"})):
            with self.assertRaises(ValueError):
                check(**change)


class GitTest(Temporary):
    def setUp(self):
        super().setUp()
        self.remote = str(self.root / "remote")
        run("git", "init", "-q", "--bare", self.remote)

    def test_transfer(self):
        receipt = self.root / "tree"
        path = self.root / "sample.zip"
        path.write_bytes(b"fixture")
        transfer.send(self.remote, "10/2", [path], receipt)
        transfer.send(self.remote, "10/2", [path], receipt)
        self.assertEqual(output("git", "cat-file", "-t", receipt.read_text(), cwd=self.remote), "tree")
        path.unlink()
        transfer.receive("10/2", [path], self.remote)
        self.assertEqual(path.read_bytes(), b"fixture")
        path.write_bytes(b"other")
        with self.assertRaises(ValueError):
            transfer.remove(self.remote, "10/2", path)
        transfer.remove(self.remote, "10/2", receipt)
        self.assertIsNone(transfer.remote_tree(self.remote, "10/2"))

    def test_changelog(self):
        with patch.object(github, "output", return_value="# Notes\n## 2.0.0 — 2026-01-05\nNew\n## 1.0.0 — 2025-01-01\nOld"):
            text = github.notes("2.0.0", COMMIT, ["12/1", "12/2"])
            self.assertIn("New", text)
            self.assertNotIn("Old", text)
            self.assertIn("actions/runs/12/attempts/2", text)

    def test_tags(self):
        with contextlib.chdir(self.root):
            run("git", "init", "-q")
            run("git", "remote", "add", "origin", self.remote)
            run("git", "config", "user.name", "Test")
            run("git", "config", "user.email", "test@example.invalid")
            run("git", "commit", "-q", "--allow-empty", "-m", "test(release): fixture")
            commit = output("git", "rev-parse", "HEAD")
            run("git", "tag", "v2")
            with self.assertRaises(ValueError):
                github.tag_state("v2", commit, self.root)
            run("git", "tag", "-a", "v1", "-m", "test")
            run("git", "push", "origin", "refs/tags/v1")
            self.assertEqual(github.tag_state("v1", commit, self.root), (True, True))
            run("git", "push", "origin", ":refs/tags/v1")
            with self.assertRaises(ValueError):
                github.tag_state("v1", commit, self.root)

    def test_draft_recovery_and_conflicts(self):
        keep(self.root / MANIFEST, PLAN)
        data = (self.root / MANIFEST).read_bytes()
        release = dict(id=1, tag_name="v1", name="LitLupe 1", target_commitish=COMMIT, draft=True, body="notes",
                       prerelease=False, assets=[], html_url="fixture")
        calls = []
        def api(path, *args):
            if path == "releases/1":
                calls.append("publish")
                release["draft"] = False
            return release
        def upload(*args):
            self.assertEqual(args[:3], ("gh", "release", "upload"))
            self.assertNotIn("--clobber", args)
            calls.append("upload")
            release["assets"] = [dict(id=2, name=MANIFEST, state="uploaded")]
        with (patch.multiple(github, tag_state=lambda *a: (True, True), release_state=lambda *a: release,
                             api=api, run=upload), patch.object(subprocess, "check_output", return_value=data) as read):
            for _ in range(2):
                read.reset_mock()
                github.publish(self.root, "v1", COMMIT, "notes")
                self.assertEqual(read.call_count, 2)  # Candidate and public latest.
            (self.root / "asset.json").unlink()  # First observation on a recovered machine.
            read.return_value = data + b" "
            with self.assertRaisesRegex(ValueError, "Published manifest differs"):
                github.publish(self.root, "v1", COMMIT, "notes")
            with self.assertRaises(ValueError):
                github.publish(self.root, "v1", COMMIT, "changed")
            self.assertEqual(calls, ["upload", "publish"])


def zipped(files):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w") as archive:
        for name, value in files.items():
            archive.writestr(name, value)
    stream.seek(0)
    return stream


class IdeTest(Temporary):
    def test_accept_checks_signature_once_and_detects_changes_during_tests(self):
        for target in ide.PLATFORMS:
            unsigned = self.root / ide.filename(target)
            signed = self.root / ide.filename(target, True)
            unsigned.write_bytes(b"native")
            signed.write_bytes(b"signed")
            info = dict(ide.identity(COMMIT, PLAN, "42/1"), target=target, unsigned=ide.sha(unsigned))
            def gradle(*cmd, cwd, stdout, stderr):
                self.assertEqual(cmd[0], "./gradlew" if target == ide.MAC else "xvfb-run")
                self.assertIn("-PserverVersion=" + SERVER["version"], cmd)
                self.assertIn(f"-PreleaseZip={signed.resolve()}", cmd)
                stdout.write("Confirmed 1 installed release files")
            with (patch.multiple(ide, host=lambda: target, reference=lambda t: unsigned, BUILD=self.root,
                                 checkout=lambda: COMMIT, inspect=lambda *a: [1], run=gradle),
                  patch.object(ide, "verify") as verify, patch.object(ide, "records", return_value=[]) as records,
                  contextlib.redirect_stdout(io.StringIO())):
                ide.accept(self.root, target, info)
                verify.assert_called_once_with(signed, unsigned)
                records.assert_called_once_with(self.root, ide.sha(signed), SERVER,
                                                "Confirmed 1 installed release files", 1, set())
                evidence = self.root / f"{target}.json"
                self.assertEqual(json.loads(evidence.read_bytes())["signed"], ide.sha(signed))
                evidence.unlink()
                records.side_effect = lambda *a: signed.write_bytes(b"changed")
                with self.assertRaisesRegex(ValueError, "Build changed"):
                    ide.accept(self.root, target, info)
                self.assertFalse(evidence.exists())

    def test_correct_manifest_after_failed_review(self):
        directory = self.root / "42" / "1"
        directory.mkdir(parents=True)
        (self.root / COMMIT).mkdir()
        keep(self.root / COMMIT / "build.json", {})
        args = SimpleNamespace(command="review", attempt="42/1", manifest=self.root / MANIFEST)
        live = dict(status="in_progress", conclusion=None)
        info = ide.identity(COMMIT, PLAN, args.attempt)
        def download(name, paths):
            target = name.removeprefix("unsigned-").removesuffix("-1")
            data = target.encode()
            evidence = dict(info, target=target, unsigned=hashlib.sha256(data).hexdigest())
            return {paths[0]: data, "build.json": json.dumps(evidence)}
        with (patch.dict(os.environ, CI="", LITLUPE_CERTIFICATE=""),
              patch.multiple(ide, host=lambda: ide.MAC, check_origin=lambda: None, checkout=lambda: COMMIT,
                             api=lambda *a: live, check_run=lambda *a: args.attempt, state_dir=lambda *a: directory,
                             reference_hashes=lambda: {}, reference=lambda t: self.root / "native.zip",
                             artifact=lambda run, name: name, download=download, compare=lambda *a: None),
              contextlib.redirect_stdout(io.StringIO())):
            (self.root / "native.zip").write_bytes(b"native")
            args.manifest.write_text(json.dumps(dict(PLAN, commit="c" * 40)))
            with self.assertRaisesRegex(ValueError, "Build identity"):
                ide.mac(args)
            self.assertFalse((directory / MANIFEST).exists())
            self.assertFalse((directory / "review.json").exists())
            args.manifest.write_text(json.dumps(PLAN) + "\n")
            ide.mac(args)
            self.assertEqual((directory / MANIFEST).read_bytes(), args.manifest.read_bytes())
            self.assertEqual(json.loads((directory / "review.json").read_bytes())["manifest"], info["manifest"])

    def test_sign_verifies_existing_archives_and_compares_every_payload(self):
        info = ide.identity(COMMIT, PLAN, "42/1")
        cert = self.root / "chain.crt"
        cert.write_bytes(b"fixture")
        signer = self.root / "signer"
        signer.write_text(f'check_hash "$tmp/chain.crt" {ide.sha(cert)}')
        digests = {}
        for target in ide.PLATFORMS:
            path = self.root / ide.filename(target)
            path.write_bytes(zipped({"file": target}).getvalue())
            digests[target] = ide.sha(path)
        review = self.root / "review.json"
        keep(review, dict(info, unsigned=digests))
        def execute(script, command, path, *args):
            if command == "sign":
                path.with_name(path.stem + "-signed.zip").write_bytes(payload or path.read_bytes())
        payload = None
        with (patch.multiple(ide, CERT=cert, SIGNER=signer, compare=lambda *a: None,
                             output=lambda *a: "fixture", accept=lambda *a: None),
              patch.object(ide, "run", side_effect=execute) as commands,
              patch.object(transfer, "send") as send):
            for expected in ("sign", "verify"):
                commands.reset_mock()
                ide.sign(self.root, info, ide.sha(review))
                self.assertEqual([c.args[1] for c in commands.call_args_list], [expected] * len(digests))
            changed = self.root / ide.filename(ide.MAC, True)
            payload = zipped({"file": "changed"}).getvalue()
            changed.write_bytes(payload)
            with self.assertRaisesRegex(ValueError, "Signed payload changed"):
                ide.sign(self.root, info, ide.sha(review))
            changed.unlink()
            with self.assertRaisesRegex(ValueError, "Signed payload changed"):
                ide.sign(self.root, info, ide.sha(review))
            self.assertEqual(send.call_count, 2)

    def test_zip(self):
        def sample(os_name="mac", code=b"code", version="1"):
            jar = zipped({"META-INF/MANIFEST.MF": f"Build-OS: {os_name}\nBuild-JVM: 25\nVersion: {version}\n",
                          "example.class": code})
            return contents(zipped({f"litlupe/lib/litlupe-{VERSION}.jar": jar.getvalue()}))
        self.assertEqual(sample(), sample("linux"))
        self.assertNotEqual(sample(), sample(code=b"changed"))
        self.assertNotEqual(sample(), sample(version="2"))
        for path in ["../other", "private.pem", "nested/.npmrc"]:
            with self.assertRaises(ValueError):
                contents(zipped({path: b""}))

    def test_review_gate(self):
        keep(self.root / "review.json", {"unsigned": {}})
        with patch.object(ide, "run") as call, self.assertRaisesRegex(ValueError, "reviewed SHA-256"):
            ide.sign(self.root, {}, "wrong")
        call.assert_not_called()

    def test_delivery_requires_all_evidence_and_never_overwrites(self):
        directory = self.root / "state"
        directory.mkdir()
        (self.root / "Downloads").mkdir()
        digests = {}
        info = ide.identity(COMMIT, PLAN, "42/1")
        for target in ide.PLATFORMS:
            unsigned = directory / ide.filename(target)
            signed = directory / ide.filename(target, True)
            unsigned.write_bytes(target.encode())
            signed.write_bytes((target + " signed").encode())
            digests[target] = ide.sha(unsigned)
            result = dict(info, target=target, unsigned=digests[target], signed=ide.sha(signed), installed=1,
                          scenarios=sorted(cls.split(".")[-1] for cls, _ in EXPECTED))
            path = directory / f"{target}.json"
            keep(path, result)
        keep(directory / "review.json", {"unsigned": digests})
        with (patch.multiple(ide, inspect=lambda *a: [1], artifact=lambda *a: None),
              patch.object(ide, "verify") as verify):
            path.unlink()
            keep(path, dict(result, signed="changed"))
            with self.assertRaisesRegex(ValueError, "Wrong signed evidence"):
                ide.deliver(directory, info, 42, 1)
            self.assertFalse(list((self.root / "Downloads").iterdir()))
            path.unlink()
            keep(path, result)
            with contextlib.redirect_stdout(io.StringIO()):
                ide.deliver(directory, info, 42, 1)
            self.assertGreaterEqual(verify.call_count, len(ide.PLATFORMS))
            dest = self.root / "Downloads" / ide.filename(ide.MAC, True)
            dest.write_bytes(b"existing")
            with self.assertRaises(ValueError):
                ide.deliver(directory, info, 42, 1)
            self.assertEqual(dest.read_bytes(), b"existing")

    def test_approval_is_bound_to_commit_and_attempt(self):
        live = dict(repository={"full_name": REPO}, event="workflow_dispatch", head_sha="b" * 40,
                    head_branch="main", id=10, run_attempt=3, path=".github/workflows/release_intellij.yml",
                    display_title=f"Signed acceptance at {COMMIT}")
        self.assertEqual(check_run(live, "release_intellij", COMMIT), "10/3")
        with self.assertRaises(ValueError):
            check_run(live, "release_intellij", live["head_sha"])

    def test_scenarios(self):
        result = self.root / "test-results/testLitLupeUi"
        result.mkdir(parents=True)
        version = SERVER["version"]
        digest = "f" * 64
        line = (f"language-server {version} https://registry.npmjs.org/@litlupe/language-server/-/"
                f"language-server-{version}.tgz {SERVER['integrity']}\nNode native TypeScript {NATIVE}\n"
                f"{digest}  /tmp/release.zip\n")
        for cls, method in EXPECTED:
            xml = result / f"TEST-{cls}.xml"
            xml.write_text(f'<testsuite><testcase classname="{cls}" name="{method}"/></testsuite>')
            path = self.root / "ide-e2e-results" / (cls.split(".")[-1] + "-abc") / "versions.txt"
            path.parent.mkdir(parents=True)
            path.write_text(line)
        def check(count=1, previous=None):
            with contextlib.redirect_stdout(io.StringIO()):
                return records(self.root, digest, SERVER, "Confirmed 1 installed release files", count, previous or set())
        self.assertEqual(len(check()), len(EXPECTED))
        for value in (digest, SERVER["integrity"], "native TypeScript"):
            path.write_text(line.replace(value, "bad"))
            with self.assertRaises(ValueError):
                check()
        path.write_text(line)
        with self.assertRaises(ValueError):
            check(previous={path})
        with self.assertRaises(ValueError):
            check(count=2)
        xml.write_text(xml.read_text().replace("/>", "><skipped/></testcase>"))
        with self.assertRaises(SystemExit):
            check()
