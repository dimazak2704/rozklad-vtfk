"""python -m pytest scripts/perf/test_api_timing.py (or python scripts/perf/test_api_timing.py)."""
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import api_timing  # noqa: E402


class P90Test(unittest.TestCase):
    def test_p90_of_ten_values_is_the_ninth(self):
        self.assertEqual(api_timing.p90([float(v) for v in range(1, 11)]), 9.0)

    def test_p90_of_one_value(self):
        self.assertEqual(api_timing.p90([4.0]), 4.0)


class ScansTest(unittest.TestCase):
    def test_scans_are_read_from_psql(self):
        done = mock.Mock(stdout="503105\n")
        with mock.patch.object(api_timing.subprocess, "run", return_value=done) as run:
            self.assertEqual(api_timing.core_scans(), 503105)
        self.assertIn("pg_stat_user_tables", " ".join(run.call_args.args[0]))

    def test_no_docker_gives_none_instead_of_a_crash(self):
        with mock.patch.object(api_timing.subprocess, "run", side_effect=OSError("docker not found")):
            self.assertIsNone(api_timing.core_scans())

    def test_unexpected_output_gives_none(self):
        with mock.patch.object(api_timing.subprocess, "run", return_value=mock.Mock(stdout="")):
            self.assertIsNone(api_timing.core_scans())


if __name__ == "__main__":
    unittest.main()
