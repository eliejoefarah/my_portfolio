"""Fetch the given ALL keys, retrying while the Overpass mirrors are struggling."""
import sys, time
from osm import overpass
import queries as Q
for key in sys.argv[1:]:
    for attempt in range(6):
        try:
            print(key, len(overpass(Q.ALL[key], timeout=200)["elements"]), flush=True)
            break
        except Exception as e:  # noqa: BLE001
            print(key, "attempt", attempt, "failed:", str(e)[:100], flush=True)
            time.sleep(30)
