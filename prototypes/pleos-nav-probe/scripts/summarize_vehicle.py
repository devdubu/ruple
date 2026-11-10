#!/usr/bin/env python3
"""Summarize Vehicle SDK observations per target without treating emulator input as vehicle history."""
import argparse
from collections import Counter
import json
from pathlib import Path

TARGETS = ["distance_driven", "range_remaining", "ev_battery_soc", "fuel_percent", "gear", "brake_pedal",
           "engine_oil_level", "washer_fluid_low", "telltales", "door_lock_driver",
           "window_position_driver", "hvac_power_driver", "hvac_temperature_current_driver"]


def summarize_vehicle(events):
    first = events[0]["elapsed_ms"] if events else 0
    targets = {}
    for name in TARGETS:
        rows = [e for e in events if e.get("target") == name]
        targets[name] = {
            "capability": next((e.get("access_type") for e in rows
                                if e["event"] == "capability_received"), None),
            "supported_values": next((e.get("supported_values") for e in rows
                                      if e["event"] == "capability_received" and "supported_values" in e), None),
            "capability_failure": next(({k: e.get(k) for k in ["error_class", "message"]}
                                        for e in rows if e["event"] in {"capability_failed", "capability_exception"}),
                                       None),
            "reads": [{"cycle": e.get("requested_cycle"), "value": e.get("value"),
                       "value_type": e.get("value_type"), "is_null": e.get("is_null")}
                      for e in rows if e["event"] == "value_read"],
            "read_failures": [{k: e.get(k) for k in ["error_class", "message"]}
                              for e in rows if e["event"] in {"read_failed", "read_exception"}],
            "reads_not_observed": sum(e["event"] == "read_not_observed" for e in rows),
            "listener_registered": any(e["event"] == "listener_registered" for e in rows),
            "listener_failures": [{k: e.get(k) for k in ["error_class", "message"]}
                                  for e in rows if e["event"] in {"listener_failed", "listener_registration_failed"}],
            "changes": [{"elapsed_from_start_ms": e["elapsed_ms"] - first, "value": e.get("value"),
                         "value_type": e.get("value_type"), "is_null": e.get("is_null")}
                        for e in rows if e["event"] == "value_changed"],
        }
    counts = Counter(e["event"] for e in events)
    return {
        "event_counts": dict(sorted(counts.items())),
        "sdk_versions": sorted({e["sdk"] for e in events if "sdk" in e}),
        "app_versions": sorted({e["app_version"] for e in events if "app_version" in e}),
        "initialize_returned": counts["sdk_initialize_returned"] > 0,
        "targets": targets,
        "observation_finished": counts["vehicle_observation_finished"] > 0,
        "sdk_released": counts["sdk_released"] > 0,
        "interpretation": ("Values are emulator Virtual Console inputs observed through the SDK; "
                           "they are not vehicle history. The SDK value carries no measurement time; "
                           "elapsed time is this app's receipt time."),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("events", type=Path)
    args = parser.parse_args()
    events = [json.loads(line) for line in args.events.read_text().splitlines() if line.strip()]
    print(json.dumps(summarize_vehicle(events), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
