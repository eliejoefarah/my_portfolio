"""Overpass fetch + on-disk cache, and OSM relation -> shapely geometry.

Adapted from city_maps/beirut_subdivision_vintage3.py (_overpass_live,
_fetch_and_cache, _relation_to_geometry). Every query is sent once; the raw
response is kept in tools/.cache/osm/<sha256(query)>.json so later builds are
fully offline.
"""
import hashlib
import json
import os
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

import requests
from shapely.geometry import LineString
from shapely.ops import linemerge, polygonize, unary_union

ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
]
HEADERS = {"User-Agent": "lebanon-geo-quiz-build/1.0 (one-off static data build)"}
CACHE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".cache", "osm")


def _cache_path(query):
    return os.path.join(CACHE_DIR, hashlib.sha256(query.encode("utf-8")).hexdigest() + ".json")


def _query_mirror(url, query, timeout):
    try:
        return url, requests.post(url, data={"data": query}, headers=HEADERS,
                                  timeout=(8, timeout + 30))
    except Exception as e:  # noqa: BLE001 - report and try the next mirror
        return url, e


def _overpass_live(query, timeout):
    for round_num in range(4):
        ex = ThreadPoolExecutor(max_workers=len(ENDPOINTS))
        futures = [ex.submit(_query_mirror, u, query, timeout) for u in ENDPOINTS]
        for fut in as_completed(futures):
            url, res = fut.result()
            if isinstance(res, Exception):
                print(f"    {url}: {type(res).__name__}")
                continue
            if res.status_code != 200:
                print(f"    {url}: HTTP {res.status_code}")
                continue
            try:
                data = res.json()
            except ValueError:
                print(f"    {url}: non-JSON response")
                continue
            if data.get("remark") and "error" in data["remark"].lower():
                print(f"    {url}: {data['remark'][:120]}")
                continue
            ex.shutdown(wait=False, cancel_futures=True)
            return data
        ex.shutdown(wait=False, cancel_futures=True)
        wait = 10 * 2 ** round_num
        print(f"  all mirrors failed, retrying in {wait}s")
        time.sleep(wait)
    raise RuntimeError("Overpass query failed on every mirror")


def overpass(query, timeout=180):
    path = _cache_path(query)
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    print(f"  fetching from Overpass ({len(query)} chars)...")
    data = _overpass_live(query, timeout)
    if not data.get("elements"):
        raise RuntimeError("Overpass returned no elements for:\n" + query)
    os.makedirs(CACHE_DIR, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f)
    return data


def relation_to_geometry(el):
    """Rebuild a (Multi)Polygon from an `out geom` relation, holes included."""
    outer, inner = [], []
    for m in el.get("members", []):
        if m.get("type") != "way" or "geometry" not in m:
            continue
        coords = [(n["lon"], n["lat"]) for n in m["geometry"] if n]
        if len(coords) < 2:
            continue
        (inner if m.get("role") == "inner" else outer).append(LineString(coords))
    if not outer:
        return None
    polys = list(polygonize(unary_union(outer)))
    if not polys:
        polys = list(polygonize(linemerge(outer)))
    if not polys:
        return None
    # polygonize of a noded ring set also returns the holes as faces; drop
    # anything that is covered by an inner ring.
    shape = unary_union(polys)
    if inner:
        holes = list(polygonize(unary_union(inner)))
        if holes:
            shape = shape.difference(unary_union(holes))
    shape = shape.buffer(0)
    return None if shape.is_empty else shape
