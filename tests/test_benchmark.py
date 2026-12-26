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
                self.assertEqual(report[build]["median"]["arena"]["pss_MiB"], median)


if __name__ == "__main__":
    unittest.main()
