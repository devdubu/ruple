#!/usr/bin/env python3
"""Summarize FusedLocation observations; coordinates are emulator inputs at public test points."""
import argparse
from collections import Counter
import json
from pathlib import Path


def summarize_location(events):
    first = events[0]["elapsed_ms"] if events else 0
    keep = {"is_supported", "api_exception", "location_error", "last_known_error", "proximity_registered",
            "proximity_transition", "proximity_error", "last_known_location", "location_changed",
            "initialization_exception", "app_started"}
    rows = []
    for e in events:
        if e["event"] not in keep:
            continue
        row = {k: v for k, v in e.items() if k not in {"session_id", "source", "elapsed_ms", "fingerprint"}}
        row["elapsed_from_start_ms"] = e["elapsed_ms"] - first
        rows.append(row)
    counts = Counter(e["event"] for e in events)
    return {
        "event_counts": dict(sorted(counts.items())),
        "permission_granted": next((e.get("permission_granted") for e in events if e["event"] == "app_started"), None),
        "is_supported": next((e.get("value") for e in events if e["event"] == "is_supported"), None),
        "location_updates": counts["location_changed"],
        "transitions": [e.get("transition") for e in events if e["event"] == "proximity_transition"],
        "observations": rows,
        "interpretation": "Coordinates are emulator GPS inputs at public test points, not user locations.",
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("events", type=Path)
    args = parser.parse_args()
    events = [json.loads(line) for line in args.events.read_text().splitlines() if line.strip()]
    print(json.dumps(summarize_location(events), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
