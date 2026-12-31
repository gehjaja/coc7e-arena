"""Run with the Playwright dependencies installed. These checks do not launch a browser."""
from contextlib import nullcontext, redirect_stdout
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

import benchmark


class MeasurementTests(unittest.TestCase):
    def test_cpu_counts_one_core_per_100_percent_and_preserves_the_renderer(self):
        before = {41: 12, 42: 2.25, 43: 4}
        after = {41: 13, 42: 3, 43: 5.25}
        self.assertEqual(benchmark.cpu_usage(before, after, 42, 2),
                         {"cpu_pct": 37.5, "browser_cpu_pct": 150})
        # A disappearing or restarted sibling would make the browser sum misleading.
        for changed in ({41: 13, 42: 3}, {**after, 44: .5}, {**after, 43: 0}):
            self.assertEqual(benchmark.cpu_usage(before, changed, 42, 2), {"cpu_pct": 37.5})
        with self.assertRaises(RuntimeError):
            benchmark.cpu_usage(before, {**after, 42: 0}, 42, 2)

    def test_renderer_is_part_of_one_browser_total(self):
        session = Mock()
        session.send.return_value = {"processInfo": [
            {"id": 41, "type": "browser"}, {"id": 42, "type": "renderer"},
            {"id": 43, "type": "GPU"}, {"id": 43, "type": "GPU"},
        ]}
        with patch.object(benchmark, "resident", side_effect={41: 20.25, 42: 47.5, 43: 12}.__getitem__):
            result = benchmark.memory_snapshot(session, 42)
        self.assertEqual(result, {"pss_MiB": 47.5, "browser_pss_MiB": 79.75, "browser_processes": 3})

    def test_missing_or_exited_processes_never_create_a_partial_total(self):
        session = Mock()
        with patch.object(benchmark, "resident", side_effect={1: 42, 2: None}.__getitem__):
            session.send.return_value = {"processInfo": [{"id": 1}, {"id": 2}]}
            self.assertEqual(benchmark.memory_snapshot(session, 1), {"pss_MiB": 42})
            self.assertEqual(benchmark.memory_snapshot(session, 2), {})
            session.send.return_value = {"processInfo": [{"id": 2}]}
            self.assertEqual(benchmark.memory_snapshot(session, 1), {"pss_MiB": 42})

    def test_analysis_separates_first_batch_and_rejects_inconsistent_runs(self):
        page = Mock()
        page.input_value.return_value = "500"
        rows = [{"games": 1500, "ms": ms, "rates": ["near", "mid", "far"]} for ms in [300, 80, 90, 50, 100, 75]]
        page.evaluate.return_value = rows
        clock = Mock(side_effect=[1, 1.6])
        result = benchmark.measure_analysis(page, clock)
        self.assertEqual(result["analysis_first_ms"], 300)
        self.assertEqual(result["analysis_repeat_ms"], 80)
        self.assertAlmostEqual(result["analysis_cpu_ms_per_batch"], 100)
        for patch_result in [{"games": 1499}, {"rates": ["altered", "mid", "far"]}]:
            page.evaluate.return_value = rows[:-1] + [{**rows[-1], **patch_result}]
            with self.assertRaises(AssertionError):
                benchmark.measure_analysis(page, lambda: 1)

    def test_alternating_builds_keep_separate_medians_and_file_hashes(self):
        order = []

        def sample(play, path, mode, seconds):
            order.append(path.name)
            return "test", {"pss_MiB": len(order)}

        with TemporaryDirectory() as tmp:
            old, new, output = (Path(tmp)/file for file in ("a", "b", "data.json"))
            old.write_text("a")
            new.write_text("b")
            args = ["benchmark.py", "--page", str(new), "--compare", str(old), "--modes", "arena",
                    "--samples", "3", "--output", str(output)]
            with patch("sys.argv", args), patch.object(benchmark, "trial", sample), redirect_stdout(StringIO()), \
                    patch.object(benchmark, "sync_playwright", nullcontext):
                benchmark.main()
            report = json.loads(output.read_text())
            self.assertEqual(order, ["a", "b", "b", "a", "a", "b"])
            for build, page, median in [("before", old, 4), ("current", new, 3)]:
                self.assertEqual(report[build]["sha256"], sha256(page.read_bytes()).hexdigest())
                self.assertEqual(report[build]["viewports"], {"arena": "1366x768 @1x"})
                self.assertEqual(report[build]["median"]["arena"]["pss_MiB"], median)

    def test_mobile_profile_records_viewport_and_external_assets(self):
        with TemporaryDirectory() as tmp:
            page, output = Path(tmp)/"index.html", Path(tmp)/"result.json"
            page.write_text("test")
            assets = page.parent/"assets"
            assets.mkdir()
            for name in ("sandbox.js", "cards.js", "sandbox.css", "board.webp"):
                (assets/name).write_bytes(b"abc")
            args = ["benchmark.py", "--page", str(page), "--modes", "market", "text", "arena-mobile", "arena-duel",
                    "arena-tank", "arena-heavy", "--samples", "1", "--output", str(output)]
            with patch("sys.argv", args), patch.object(benchmark, "trial", return_value=("test", {"pss_MiB": 10})), \
                    redirect_stdout(StringIO()), patch.object(benchmark, "sync_playwright", nullcontext):
                benchmark.main()
            report = json.loads(output.read_text())
            self.assertEqual(report["viewports"], {"market": "390x740 @1x", "text": "1366x768 @1x",
                                                   "arena-mobile": "390x740 @1x", "arena-duel": "1366x768 @1x",
                                                   "arena-tank": "1366x768 @1x", "arena-heavy": "1366x768 @1x"})
            self.assertEqual(len(report["assets"]),4)
            self.assertEqual(report["assets"]["assets/sandbox.css"]["bytes"],3)

    def test_endless_profile_fingerprints_the_third_wave_save(self):
        with TemporaryDirectory() as tmp:
            page, output = Path(tmp)/"index.html", Path(tmp)/"result.json"
            page.write_text("test")
            (page.parent/"assets").mkdir()
            args = ["benchmark.py", "--page", str(page), "--modes", "endless",
                    "--samples", "1", "--output", str(output)]
            with patch("sys.argv", args), patch.object(benchmark, "trial", return_value=("test", {"pss_MiB": 10})), \
                    redirect_stdout(StringIO()), patch.object(benchmark, "sync_playwright", nullcontext):
                benchmark.main()
            report = json.loads(output.read_text())
            self.assertEqual(report["endless_sha256"], sha256(benchmark.ENDLESS_CAMP.read_bytes()).hexdigest())

    def test_artillery_profiles_are_independent_and_the_field_reuses_the_wave_fixture(self):
        with TemporaryDirectory() as tmp:
            page, output = Path(tmp)/"index.html", Path(tmp)/"result.json"
            page.write_text("test")
            (page.parent/"assets").mkdir()
            modes = ["salvo", "salvo-text", "arena-lite", "salvo-lite", "field-lite"]
            args = ["benchmark.py", "--page", str(page), "--modes", *modes,
                    "--samples", "1", "--output", str(output)]
            with patch("sys.argv", args), patch.object(benchmark, "trial", return_value=("test", {"pss_MiB": 10})), \
                    redirect_stdout(StringIO()), patch.object(benchmark, "sync_playwright", nullcontext):
                benchmark.main()
            report = json.loads(output.read_text())
            self.assertEqual(set(report["trials"]),set(modes))
            self.assertEqual(report["endless_sha256"],sha256(benchmark.ENDLESS_CAMP.read_bytes()).hexdigest())

    def test_frontline_profiles_use_the_boss_save_without_loading_classic_progress(self):
        with TemporaryDirectory() as tmp:
            page, output = Path(tmp)/"index.html", Path(tmp)/"result.json"
            page.write_text("test")
            (page.parent/"assets").mkdir()
            modes = ["frontline", "rescue", "rescue-lite", "rescue-text"]
            args = ["benchmark.py", "--page", str(page), "--modes", *modes,
                    "--samples", "1", "--output", str(output)]
            with patch("sys.argv", args), patch.object(benchmark, "trial", return_value=("test", {"pss_MiB": 10})), \
                    redirect_stdout(StringIO()), patch.object(benchmark, "sync_playwright", nullcontext):
                benchmark.main()
            report = json.loads(output.read_text())
            self.assertEqual(set(report["trials"]),set(modes))
            self.assertNotIn("endless_sha256",report)
            self.assertEqual(report["frontline_sha256"],sha256(benchmark.FRONT_CAMP.read_bytes()).hexdigest())

    def test_changed_card_pack_invalidates_the_measurement(self):
        with TemporaryDirectory() as tmp:
            page=Path(tmp)/"index.html"
            page.write_text("test")
            assets=page.parent/"assets"
            assets.mkdir()
            cards=assets/"cards.js"
            cards.write_text("old")

            def change_pack(*args):
                cards.write_text("new")
                return "test", {"pss_MiB": 123}

            args=["benchmark.py","--page",str(page),"--samples","1","--modes","text"]
            with patch("sys.argv",args), patch.object(benchmark,"trial",change_pack), redirect_stdout(StringIO()), \
                    patch.object(benchmark,"sync_playwright",nullcontext), self.assertRaises(RuntimeError):
                benchmark.main()


if __name__ == "__main__":
    unittest.main()
