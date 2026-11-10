"""Vehicle collector interpretation tests, distinct from live SDK verification."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from summarize_vehicle import summarize_vehicle


def event(kind, elapsed=0, **fields):
    return {"event": kind, "source": "test_only", "elapsed_ms": elapsed, **fields}


class VehicleSummaryTest(unittest.TestCase):
    def test_null_value_is_kept_apart_from_failure(self):
        result = summarize_vehicle([
            event("value_read", target="fuel_percent", value=None, is_null=True, requested_cycle=1),
            event("read_failed", target="gear", message="ERROR_NOT_SUPPORTED_PROPERTY")])
        fuel = result["targets"]["fuel_percent"]
        self.assertTrue(fuel["reads"][0]["is_null"])
        self.assertEqual(fuel["read_failures"], [])
        self.assertEqual(result["targets"]["gear"]["read_failures"][0]["message"],
                         "ERROR_NOT_SUPPORTED_PROPERTY")

    def test_changes_use_receipt_time_from_first_event(self):
        result = summarize_vehicle([
            event("app_started", elapsed=1000),
            event("value_changed", elapsed=4500, target="distance_driven", value=12.0, value_type="Float")])
        change = result["targets"]["distance_driven"]["changes"][0]
        self.assertEqual(change["elapsed_from_start_ms"], 3500)
        self.assertIn("receipt time", result["interpretation"])

    def test_missing_callback_is_not_reported_as_value(self):
        result = summarize_vehicle([event("read_not_observed", target="range_remaining")])
        target = result["targets"]["range_remaining"]
        self.assertEqual(target["reads_not_observed"], 1)
        self.assertEqual(target["reads"], [])


if __name__ == "__main__":
    unittest.main()
