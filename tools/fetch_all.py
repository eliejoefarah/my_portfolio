"""Run every Overpass query once and cache the raw responses."""
from osm import overpass
from queries import ALL

for name, q in ALL.items():
    print(name)
    d = overpass(q, timeout=600)
    print(f"  {len(d['elements'])} elements")
