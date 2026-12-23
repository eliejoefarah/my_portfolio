#!/usr/bin/env python3
"""Build the map data for /game (geo-quiz/data/*.json).

Inputs, each fetched once and cached under tools/.cache/:
  * OpenStreetMap through Overpass (queries.py; run fetch_all.py first or let
    this script fetch on a cache miss)
  * WorldPop 2020 100 m UN-adjusted population raster for Lebanon:
    https://data.worldpop.org/GIS/Population/Global_2000_2020/2020/LBN/lbn_ppp_2020_UNadj.tif
    saved as tools/.cache/worldpop/lbn_ppp_2020_UNadj.tif
  * beirut_areas.json: Beirut quarter / sector names from
    https://www.lebanesearabicinstitute.com/areas-beirut/ mapped to OSM ids
  * OCHA COD-AB admin level 3 (cadastral areas, CDR), CC BY-IGO:
    https://data.humdata.org/dataset/cod-ab-lbn  (lbn_admin_boundaries.geojson.zip)
    lbn_admin3.geojson saved as tools/.cache/codab/lbn_admin3.geojson.
    OSM leaves much of the country without a municipality; codab_plan.json says
    which cadastral areas fill those gaps and how (see build_codab_fill).

Outputs (pre-projected SVG path data, all text in Arabic):
  geo-quiz/data/lebanon.json    country map: mohafazat, cazas, rivers, mountains
  geo-quiz/data/baladiyat.json  municipalities (large, lazy-loaded)
  geo-quiz/data/beirut.json     Beirut map: quarters (manateq) and sectors (ahya)

Run:  tools/.venv/bin/python tools/build_lebanon_geo.py
"""
import heapq
import json
import math
import re
import sys
import unicodedata
from pathlib import Path

import numpy as np
import rasterio
import rasterio.features
import shapely
from pyproj import Geod, Transformer
from shapely.geometry import LineString, MultiLineString, Point, Polygon, box
from shapely.ops import linemerge, nearest_points, polylabel, polygonize, unary_union

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import queries as Q  # noqa: E402
from osm import overpass, relation_to_geometry  # noqa: E402

ROOT = HERE.parent
OUT = ROOT / "geo-quiz" / "data"
WORLDPOP = HERE / ".cache" / "worldpop" / "lbn_ppp_2020_UNadj.tif"
CODAB = HERE / ".cache" / "codab" / "lbn_admin3.geojson"
CODAB_PLAN = HERE / "codab_plan.json"
GEOD = Geod(ellps="WGS84")
TO_EQAREA = Transformer.from_crs("EPSG:4326", "EPSG:6933", always_xy=True)

# ── Curated reference data ───────────────────────────────────────────────────
# id: (Arabic name, OSM name:en, capital)
GOVS = {
    "beirut":   ("بيروت", "Beirut Governorate", "بيروت"),
    "jabal":    ("جبل لبنان", "Mount Lebanon Governorate", "بعبدا"),
    "kj":       ("كسروان - جبيل", "Keserwan-Jbeil Governorate", "جونية"),
    "north":    ("الشمال", "North Governorate", "طرابلس"),
    "akkar":    ("عكار", "Akkar Governorate", "حلبا"),
    "beqaa":    ("البقاع", "Beqaa Governorate", "زحلة"),
    "bh":       ("بعلبك - الهرمل", "Baalbek-Hermel Governorate", "بعلبك"),
    "south":    ("الجنوب", "South Governorate", "صيدا"),
    "nabatieh": ("النبطية", "Nabatieh Governorate", "النبطية"),
}
# id: (Arabic name, OSM name:en, caza seat, governorate id)
CAZAS = {
    "beirut":    ("بيروت", "Beirut Governorate", "بيروت", "beirut"),
    "baabda":    ("بعبدا", "Baabda District", "بعبدا", "jabal"),
    "aley":      ("عاليه", "Aley District", "عاليه", "jabal"),
    "chouf":     ("الشوف", "Chouf District", "بيت الدين", "jabal"),
    "matn":      ("المتن", "Matn District", "جديدة المتن", "jabal"),
    "keserwan":  ("كسروان", "Keserwan District", "جونية", "kj"),
    "jbeil":     ("جبيل", "Jbeil District", "جبيل", "kj"),
    "tripoli":   ("طرابلس", "Tripoli District", "طرابلس", "north"),
    "zgharta":   ("زغرتا", "Zgharta District", "زغرتا", "north"),
    "koura":     ("الكورة", "Koura District", "أميون", "north"),
    "batroun":   ("البترون", "Batroun District", "البترون", "north"),
    "bsharri":   ("بشري", "Bsharri District", "بشري", "north"),
    "minieh":    ("المنية - الضنية", "Miniyeh-Danniyeh District", "المنية", "north"),
    "akkar":     ("عكار", "Akkar District", "حلبا", "akkar"),
    "zahle":     ("زحلة", "Zahlé District", "زحلة", "beqaa"),
    "wbeqaa":    ("البقاع الغربي", "Western Beqaa District", "جب جنين", "beqaa"),
    "rashaya":   ("راشيا", "Rashayya District", "راشيا", "beqaa"),
    "baalbek":   ("بعلبك", "Baalbek District", "بعلبك", "bh"),
    "hermel":    ("الهرمل", "Hermel District", "الهرمل", "bh"),
    "saida":     ("صيدا", "Sidon District", "صيدا", "south"),
    "tyre":      ("صور", "Tyre District", "صور", "south"),
    "jezzine":   ("جزين", "Jezzine District", "جزين", "south"),
    "nabatieh":  ("النبطية", "Nabatieh District", "النبطية", "nabatieh"),
    "marjayoun": ("مرجعيون", "Marjayoun District", "جديدة مرجعيون", "nabatieh"),
    "hasbaya":   ("حاصبيا", "Hasbaya District", "حاصبيا", "nabatieh"),
    "bintjbeil": ("بنت جبيل", "Bint Jbeil District", "بنت جبيل", "nabatieh"),
}
# OSM place node (name:en) marking each governorate capital
CAPITAL_PLACE = {"beirut": "Beirut", "jabal": "Baabda", "kj": "Jounieh", "north": "Tripoli", "akkar": "Halba",
                 "beqaa": "Zahle", "bh": "Baalbek", "south": "Sidon", "nabatieh": "Nabatieh"}
MED = "البحر الأبيض المتوسط"
# id, Arabic name, Arabic name regex, English name regex, mouth, note, extra filter
RIVERS = [
    ("kabir", "النهر الكبير الجنوبي", r"الكبير", r"Kabir|Kebir", MED + " عند الحدود مع سوريا",
     "يشكّل جزءاً من الحدود الشمالية بين لبنان وسوريا", lambda c: c.y > 34.5),
    ("arqa", "نهر عرقا", r"عرقة|عرقا", r"Arqa|Aarqa", MED + " في سهل عكار", "", None),
    ("bared", "نهر البارد", r"البارد", r"Bared", MED + " شمال طرابلس", "", None),
    ("abuali", "نهر أبو علي", r"ابو علي|قاديشا", r"Abou Aali|Abu Ali|Kadisha|Qadisha", MED + " في طرابلس",
     "ينحدر عبر وادي قاديشا ويقسم مدينة طرابلس", None),
    ("jawz", "نهر الجوز", r"الجوز", r"Jaouz|Jawz", MED + " قرب البترون", "", None),
    ("ibrahim", "نهر إبراهيم", r"ابراهيم", r"Ibrah|Abraham", MED + " بين جبيل وجونية",
     "ينبع من مغارة أفقا، وعُرف قديماً بنهر أدونيس", None),
    ("kalb", "نهر الكلب", r"الكلب|الصليب", r"Kalb|Sal[iî]b", MED + " شمال بيروت",
     "يتغذى من مغارة جعيتا", None),
    ("beirut", "نهر بيروت", r"نهر بيروت", r"Beirut River", MED + " في بيروت",
     "يشكّل الحدود الشرقية لمدينة بيروت", None),
    ("ghadir", "نهر الغدير", r"الغدير", r"Ghadir", MED + " جنوب بيروت", "", None),
    ("damour", "نهر الدامور", r"الدامور", r"Damour", MED + " عند الدامور", "", None),
    ("awali", "نهر الأولي", r"الاولي|الباروك", r"Awali|Aouali|Barouk", MED + " شمال صيدا",
     "يُعرف في أعاليه بنهر الباروك", None),
    ("sainiq", "نهر سينيق", r"سينيق", r"Sainiq|Sayniq", MED + " جنوب صيدا", "", None),
    ("zahrani", "نهر الزهراني", r"الزهراني", r"Zahrani", MED + " جنوب صيدا", "", None),
    ("litani", "نهر الليطاني", r"الليطاني", r"Litani", MED + " شمال صور، حيث يُعرف بنهر القاسمية",
     "أطول نهر في لبنان (نحو ١٧٠ كم)، ينبع من البقاع قرب بعلبك ويجري كله داخل لبنان", None),
    ("hasbani", "نهر الحاصباني", r"الحاصباني", r"Hasbani", "نهر الأردن في فلسطين",
     "ينبع قرب حاصبيا ويجري جنوباً، وهو أحد روافد نهر الأردن", None),
    ("assi", "نهر العاصي", r"العاصي", r"Orontes|Asi\b", MED + " بعد عبوره سوريا وتركيا",
     "ينبع قرب الهرمل ويجري شمالاً، عكس معظم أنهار لبنان؛ طوله الإجمالي نحو ٥٧١ كم", None),
]
# Mountains: polylines in (lon, lat), or ("border", lat0, lat1, inset_km) to
# trace Lebanon's eastern border a few km inside it.
MOUNTAINS = [
    ("makmal", "جبل المكمل", [(36.035, 34.255), (36.056, 34.270), (36.080, 34.282), (36.115, 34.301),
                              (36.149, 34.326), (36.175, 34.360), (36.195, 34.395)],
     ("القرنة السوداء", 3088), "يضم أعلى قمة في لبنان"),
    ("moussa", "جبل موسى", [(35.735, 34.040), (35.760, 34.046), (35.786, 34.050), (35.812, 34.053)],
     None, "محمية جبل موسى للمحيط الحيوي (يونسكو)"),
    ("mnaitra", "جبل المنيطرة", [(35.862, 34.050), (35.871, 34.063), (35.879, 34.075), (35.888, 34.088),
                                (35.897, 34.100)],
     ("", 2911), ""),
    ("maqlsaab", "عريض مقل صعب", [(36.258, 34.466), (36.267, 34.479), (36.276, 34.491), (36.285, 34.504),
                                 (36.293, 34.517)],
     ("", 1462), ""),
    ("sannine", "جبل صنين", [(35.845, 33.915), (35.862, 33.935), (35.879, 33.950), (35.900, 33.972),
                            (35.925, 34.000)],
     ("قمة صنين", 2628), ""),
    ("knisseh", "جبل الكنيسة", [(35.755, 33.835), (35.772, 33.858), (35.790, 33.880), (35.808, 33.900)],
     None, "يطل على ضهر البيدر وسهل البقاع"),
    ("barouk", "جبل الباروك", [(35.690, 33.650), (35.712, 33.685), (35.734, 33.717), (35.755, 33.750),
                              (35.772, 33.780)],
     None, "يضم أرز الباروك ضمن محمية أرز الشوف"),
    ("niha", "جبل نيحا", [(35.625, 33.515), (35.645, 33.550), (35.662, 33.580), (35.678, 33.612)],
     None, "تقع على سفحه قلعة نيحا (شقيف تيرون)"),
    ("safi", "جبل صافي", [(35.515, 33.465), (35.535, 33.478), (35.555, 33.490), (35.575, 33.500)],
     ("قمة جبل صافي", 1379), "يشرف على إقليم التفاح"),
    ("amel", "جبل عامل", [(35.255, 33.115), (35.300, 33.140), (35.345, 33.160), (35.390, 33.185),
                         (35.430, 33.215), (35.465, 33.250)],
     None, "مرتفعات وهضاب جنوب لبنان"),
    ("sheikh", "جبل الشيخ (حرمون)", ("border", 33.37, 33.54, 3.5),
     ("جبل الشيخ", 2814), "أعلى قمة في سلسلة لبنان الشرقية، وقمته على الحدود"),
    ("antileb", "سلسلة جبال لبنان الشرقية", ("border", 33.64, 34.30, 6.0),
     ("طلعة موسى", 2669), "تمتد على طول الحدود الشرقية مع سوريا"),
]

ARABIC = re.compile(r"[؀-ۿ]")
BIDI = re.compile(r"[\u200b-\u200f\u202a-\u202e\u2066-\u2069]")
MARKS = re.compile(r"[ؐ-ًؚ-ٰٟۖ-ۭـ​-‏‪-‮⁦-⁩]")


def norm_ar(s):
    s = MARKS.sub("", s or "")
    for a, b in (("أ", "ا"), ("إ", "ا"), ("آ", "ا"), ("ى", "ي")):
        s = s.replace(a, b)
    return re.sub(r"\s+", " ", s).strip()


def ar_name(tags):
    for k in ("name:ar", "name"):
        v = (tags.get(k) or "").strip()
        if v and ARABIC.search(v):
            return re.sub(r"\s+", " ", unicodedata.normalize("NFKC", BIDI.sub("", v))).strip()
    return None


def parts(g, kind):
    """Iterate the Polygon (kind='poly') or LineString (kind='line') parts of g."""
    if g is None or g.is_empty:
        return
    t = g.geom_type
    if kind == "poly" and t == "Polygon" or kind == "line" and t == "LineString":
        yield g
    elif t.startswith("Multi") or t == "GeometryCollection":
        for sub in g.geoms:
            yield from parts(sub, kind)


def polys_only(g):
    ps = list(parts(g, "poly"))
    return shapely.MultiPolygon(ps) if len(ps) > 1 else (ps[0] if ps else shapely.Polygon())


def area_km2(g):
    return shapely.transform(g, lambda a: np.column_stack(TO_EQAREA.transform(a[:, 0], a[:, 1]))).area / 1e6


# ── Population ───────────────────────────────────────────────────────────────
_RASTER = None


def zonal_population(geoms):
    """Sum WorldPop people inside each lon/lat polygon (cells assigned by centre)."""
    global _RASTER
    if _RASTER is None:
        with rasterio.open(WORLDPOP) as r:
            a = r.read(1).astype("float64")
            a[a < 0] = 0
            _RASTER = (a, r.transform)
    arr, tr = _RASTER
    lab = rasterio.features.rasterize(
        ((g, i + 1) for i, g in enumerate(geoms) if g is not None and not g.is_empty),
        out_shape=arr.shape, transform=tr, fill=0, dtype="int32")
    sums = np.bincount(lab.ravel(), weights=arr.ravel(), minlength=len(geoms) + 1)[1:]
    cell_km2 = abs(tr.a * tr.e) * (111.32 ** 2) * math.cos(math.radians(33.9))
    for i, g in enumerate(geoms):
        if sums[i] == 0 and g is not None and not g.is_empty:
            p = g.representative_point()
            col, row = ~tr * (p.x, p.y)
            r_, c_ = int(row), int(col)
            if 0 <= r_ < arr.shape[0] and 0 <= c_ < arr.shape[1]:
                sums[i] = arr[r_, c_] * min(1.0, area_km2(g) / cell_km2)
    return sums


# ── Projection and SVG path encoding ─────────────────────────────────────────
class Proj:
    """Equirectangular lon/lat -> SVG user units, origin at the top-left of `extent`."""

    def __init__(self, extent, width=1000.0):
        s, w, n, e = extent
        self.w, self.n = w, n
        self.c = math.cos(math.radians((s + n) / 2))
        self.k = width / ((e - w) * self.c)
        self.W, self.H = width, (n - s) * self.k

    def __call__(self, g):
        return shapely.transform(g, lambda a: np.column_stack(((a[:, 0] - self.w) * self.c * self.k,
                                                                (self.n - a[:, 1]) * self.k)))

    def pt(self, lon, lat):
        return ((lon - self.w) * self.c * self.k, (self.n - lat) * self.k)

    def units_per_km(self):
        return self.k / 111.32


def _num(v, prec):
    """v is an integer count of 1/prec units -> compact decimal string."""
    s = "-" if v < 0 else ""
    i, f = divmod(abs(v), prec)
    if f == 0:
        return s + str(i)
    frac = str(f).rjust(len(str(prec)) - 1, "0").rstrip("0")
    return s + (str(i) if i else "") + "." + frac


def _join(nums):
    out = ""
    for n in nums:
        out += n if (not out or n.startswith("-")) else " " + n
    return out


def _ring(coords, closed, prec):
    pts = np.rint(np.asarray(coords)[:, :2] * prec).astype(np.int64)
    if closed and len(pts) > 1 and (pts[0] == pts[-1]).all():
        pts = pts[:-1]
    if len(pts) > 1:
        keep = np.ones(len(pts), bool)
        keep[1:] = np.any(pts[1:] != pts[:-1], axis=1)
        pts = pts[keep]
    if len(pts) < (3 if closed else 2):
        return ""
    d = np.diff(pts, axis=0)
    s = "M" + _join([_num(int(pts[0, 0]), prec), _num(int(pts[0, 1]), prec)]) + "l" + _join(
        [_num(int(x), prec) for x in d.ravel()])
    return s + ("z" if closed else "")


def path_d(g, prec=10):
    out = []
    for p in parts(g, "poly"):
        out.append(_ring(p.exterior.coords, True, prec))
        out.extend(_ring(r.coords, True, prec) for r in p.interiors)
    for ln in parts(g, "line"):
        out.append(_ring(ln.coords, False, prec))
    return "".join(out)


def label_pt(g):
    ps = list(parts(g, "poly"))
    if not ps:
        c = g.centroid
        return [round(c.x, 1), round(c.y, 1)]
    big = max(ps, key=lambda p: p.area)
    try:
        p = polylabel(big, tolerance=0.3)
    except Exception:  # noqa: BLE001
        p = big.representative_point()
    return [round(p.x, 1), round(p.y, 1)]


def r1(v):
    return round(float(v), 1)


# ── Land and sea ─────────────────────────────────────────────────────────────
def build_land():
    s, w, n, e = Q.RENDER_BBOX
    bb = box(w, s, e, n)
    lines = []
    for el in overpass(Q.COAST_WIDE)["elements"]:
        ln = LineString([(p["lon"], p["lat"]) for p in el["geometry"]])
        lines.extend(parts(ln.intersection(bb), "line"))
    faces = list(polygonize(unary_union(lines + [bb.exterior])))
    west_strip = box(w, s, w + 0.004, n)
    sea = unary_union([f for f in faces if f.intersects(west_strip)])
    land = polys_only(bb.difference(sea).buffer(0))
    frac = sea.area / bb.area
    print(f"  coastline faces={len(faces)} sea share of map={frac:.2f}")
    assert 0.15 < frac < 0.5, "sea/land split looks wrong"
    return land


# ── Admin units ──────────────────────────────────────────────────────────────
def build_admin(land):
    els = overpass(Q.GOV_CAZA)["elements"]
    by_en = {}
    for e in els:
        by_en.setdefault(e["tags"].get("name:en"), e)
    cazas = {}
    for cid, (_, en, _, _) in CAZAS.items():
        el = by_en.get(en)
        if el is None:
            raise SystemExit(f"caza not found in OSM: {en}")
        g = relation_to_geometry(el)
        cazas[cid] = polys_only(g.intersection(land).buffer(0))
    # OSM has slivers where two cazas overlap; give each sliver to the earlier caza
    ids = list(cazas)
    for i, a in enumerate(ids):
        for b in ids[i + 1:]:
            if cazas[a].intersects(cazas[b]) and cazas[a].intersection(cazas[b]).area > 0:
                cazas[b] = polys_only(cazas[b].difference(cazas[a]).buffer(0))
    print(f"  caza coverage valid after sliver fix: "
          f"{bool(shapely.coverage_is_valid(np.array(list(cazas.values()), dtype=object)))}")
    # sanity: caza -> governorate mapping agrees with OSM governorate polygons
    for gid, (_, en, _) in GOVS.items():
        gg = relation_to_geometry(by_en[en]).intersection(land)
        mine = unary_union([cazas[c] for c, v in CAZAS.items() if v[3] == gid])
        iou = mine.intersection(gg).area / mine.union(gg).area
        print(f"  gov {gid:9s} IoU with OSM governorate = {iou:.3f}")
        assert iou > 0.9, f"caza mapping disagrees with OSM for {gid}"
    return cazas


def build_munis(land, cazas):
    out = []
    beirut = cazas["beirut"]
    tree_ids = list(cazas)
    for el in overpass(Q.MUNI)["elements"]:
        t = el.get("tags", {})
        name = ar_name(t)
        g = relation_to_geometry(el)
        if g is None or not name:
            continue
        g = polys_only(g.intersection(land).buffer(0))
        if g.is_empty or g.area < 1e-7:
            continue
        if beirut.contains(g.representative_point()):
            continue  # Beirut is one municipality; it is left out of this mode
        best, best_a = None, 0
        for cid in tree_ids:
            a = g.intersection(cazas[cid]).area if g.intersects(cazas[cid]) else 0
            if a > best_a:
                best, best_a = cid, a
        if best is None:
            continue
        out.append({"id": f"m{el['id']}", "osm": el["id"], "name": name, "en": t.get("name:en", ""),
                    "caza": best, "g": g})
    return out


def _best_caza(g, cazas):
    best, best_a = None, 0
    for cid, cg in cazas.items():
        a = g.intersection(cg).area if g.intersects(cg) else 0
        if a > best_a:
            best, best_a = cid, a
    return best


def build_codab_fill(land, cazas, munis):
    """Fill OSM's gaps with COD-AB cadastral areas, following codab_plan.json.

    OSM shapes always win where they exist: an added area is only the part that
    no OSM municipality (and no earlier added area) covers.
    """
    plan = json.loads(CODAB_PLAN.read_text(encoding="utf-8"))
    beirut = cazas["beirut"]
    cad = {}
    for f in json.loads(CODAB.read_text(encoding="utf-8"))["features"]:
        p = f["properties"]
        if p["adm2_name"] == "Beirut":
            continue
        cad[p["adm3_pcode"]] = (p, polys_only(shapely.geometry.shape(f["geometry"]).buffer(0)
                                              .intersection(land).buffer(0)))
    drop = set(plan["osm_drop"]) | set(plan["osm_replace"])
    munis = [m for m in munis if m["id"] not in drop]
    for m in munis:
        if m["id"] in plan["osm_rename"]:
            m["name"] = plan["osm_rename"][m["id"]]
    by_id = {m["id"]: m for m in munis}

    def clean(g):
        # drop crumbs left between neighbouring shapes (< 0.005 km²)
        ps = [p for p in parts(polys_only(g.buffer(0)), "poly") if area_km2(p) >= 0.005]
        return polys_only(unary_union(ps)) if ps else shapely.Polygon()

    taken = unary_union([m["g"] for m in munis])
    added = {}
    for pc, name in plan["add"].items():
        p, g = cad[pc]
        g = clean(g.difference(taken))
        if g.is_empty or beirut.contains(g.representative_point()):
            continue
        caza = _best_caza(g, cazas)
        if caza is None:
            continue
        uid = "c" + pc.removeprefix("LBN.")
        units = [{"id": uid, "osm": None, "name": name or p["adm3_name1"].strip(),
                  "en": p["adm3_name"], "caza": caza, "g": g}]
        if pc in plan.get("split", {}):
            # one cadastral area holding two municipalities: cut along a meridian
            sp = plan["split"][pc]
            x0, y0, x1, y1 = g.bounds
            west_box = shapely.box(x0 - 1, y0 - 1, sp["lon"], y1 + 1)
            units = [{"id": uid + "w", "osm": None, **sp["west"], "caza": caza, "g": clean(g.intersection(west_box))},
                     {"id": uid, "osm": None, **sp["east"], "caza": caza, "g": clean(g.difference(west_box))}]
            for u in units:
                u.pop("_why", None)
        added[pc] = units
        taken = taken.union(g)

    def target(t, seen=()):
        if t.startswith("m"):
            return by_id.get(t)
        if t in added:
            return added[t][-1]
        if t in plan["give"] and t not in seen:
            return target(plan["give"][t], seen + (t,))
        # a cadastral area OSM already covers: the OSM municipality covering most of it
        g = cad[t][1]
        best = max(munis, key=lambda m: m["g"].intersection(g).area if m["g"].intersects(g) else 0)
        return best if best["g"].intersects(g) else None

    given = 0
    extensions = []   # pieces merged into an OSM municipality, for the OSM export
    for pc, t in plan["give"].items():
        g = clean(cad[pc][1].difference(taken))
        m = target(t)
        if g.is_empty or m is None:
            continue
        m["g"] = polys_only(m["g"].union(g).buffer(0))
        taken = taken.union(g)
        given += 1
        if m["osm"] is not None:
            extensions.append((pc, m, g))
    out = munis + [u for units in added.values() for u in units]
    print(f"  COD-AB: {len(out) - len(munis)} areas added ({len(plan.get('split', {}))} split in two), {given} merged into a neighbour, "
          f"{len(drop)} OSM shapes dropped, {len(plan['osm_rename'])} renamed")
    write_osm_contrib(added, extensions, cad, plan, munis)
    return out


OSM_CONTRIB = HERE / "osm-contrib" / "missing_municipalities.geojson"


def write_osm_contrib(added, extensions, cad, plan, munis):
    """Everything the game has that OSM lacks, as GeoJSON for a later OSM contribution.

    Not import-ready: COD-AB is CC BY-IGO, so an OSM import first needs the
    source's permission and the OSM import process (see tools/osm-contrib/README.md).
    """
    def geom(g):
        g = shapely.set_precision(g, 1e-6)
        return shapely.geometry.mapping(g)

    feats = []
    for pc, m in ((pc, m) for pc, units in added.items() for m in units):
        p = cad[pc][0]
        split = pc in plan.get("split", {})
        feats.append({"type": "Feature", "geometry": geom(m["g"]), "properties": {
            "kind": "missing municipality", "name:ar": m["name"], "name:en": m["en"],
            "codab_name:ar": p["adm3_name1"], "caza": CAZAS[m["caza"]][0], "codab_pcode": pc,
            "area_km2": round(area_km2(m["g"]), 3),
            "suggested_tags": "boundary=administrative admin_level=7 type=boundary",
            "note": "part of the COD-AB cadastral area that no OSM admin_level=7 boundary covers"
                    + ("" if not plan["add"][pc] else "; name chosen by hand")
                    + ("" if not split else "; the area holds two municipalities, cut by a north-south line"
                       " whose position is a guess (no public boundary)"),
        }})
    for pc, m, g in extensions:
        p = cad[pc][0]
        feats.append({"type": "Feature", "geometry": geom(g), "properties": {
            "kind": "extend existing OSM municipality", "add_to": m["name"],
            "add_to_osm_relation": m["osm"], "caza": CAZAS[m["caza"]][0], "codab_pcode": pc,
            "codab_name": p["adm3_name1"] or p["adm3_name"], "area_km2": round(area_km2(g), 3),
            "note": "unclaimed disputed (Litige) or common land, given to this neighbour in the game",
        }})
    by_id = {m["id"]: m for m in munis}
    for mid, name in plan["osm_rename"].items():
        if mid in by_id:
            feats.append({"type": "Feature", "geometry": None, "properties": {
                "kind": "name differs from COD-AB", "osm_relation": by_id[mid]["osm"], "game_name": name,
                "note": "the game uses the COD-AB name; check before changing OSM"}})
    for mid in plan["osm_drop"]:
        feats.append({"type": "Feature", "geometry": None, "properties": {
            "kind": "duplicate OSM boundary", "osm_relation": int(mid[1:]),
            "note": "overlaps another admin_level=7 relation of the same name"}})
    for mid in plan["osm_replace"]:
        feats.append({"type": "Feature", "geometry": None, "properties": {
            "kind": "OSM boundary far from COD-AB", "osm_relation": int(mid[1:]),
            "note": "the game uses the COD-AB areas instead (see the missing municipalities "
                    "with the same caza); the OSM outline barely overlaps its cadastral area"}})
    OSM_CONTRIB.parent.mkdir(exist_ok=True)
    OSM_CONTRIB.write_text(json.dumps({"type": "FeatureCollection", "features": feats},
                                      ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"  wrote {OSM_CONTRIB.relative_to(ROOT)} ({len(added)} missing, {len(extensions)} extensions, "
          f"{OSM_CONTRIB.stat().st_size / 1024:,.0f} KB)")


# ── Rivers ───────────────────────────────────────────────────────────────────
def _main_stem_km(geom):
    """Longest path through the river network (≈ source-to-mouth length)."""
    adj = {}
    for ln in parts(geom, "line"):
        cs = [(round(x, 5), round(y, 5)) for x, y in ln.coords]
        for a, b in zip(cs, cs[1:]):
            if a == b:
                continue
            d = GEOD.inv(a[0], a[1], b[0], b[1])[2] / 1000
            adj.setdefault(a, []).append((b, d))
            adj.setdefault(b, []).append((a, d))
    if not adj:
        return 0.0

    def far(src):
        dist = {src: 0.0}
        pq = [(0.0, src)]
        while pq:
            d, u = heapq.heappop(pq)
            if d > dist[u]:
                continue
            for v, w in adj[u]:
                nd = d + w
                if nd < dist.get(v, 1e18):
                    dist[v] = nd
                    heapq.heappush(pq, (nd, v))
        node = max(dist, key=dist.get)
        return node, dist[node], dist

    best, seen = 0.0, set()
    for start in adj:
        if start in seen:
            continue
        a, _, comp = far(start)
        seen.update(comp)
        _, d, _ = far(a)
        best = max(best, d)
    return best


def _key(c):
    return (round(c[0], 6), round(c[1], 6))


def _waterway_graph(elements):
    """Adjacency over every waterway way (OSM shares nodes, so equal coordinates = joined)."""
    adj = {}
    for e in elements:
        if e["type"] != "way" or not e.get("geometry"):
            continue
        ks = [_key((p["lon"], p["lat"])) for p in e["geometry"] if p]
        for a, b in zip(ks, ks[1:]):
            if a != b:
                d = GEOD.inv(a[0], a[1], b[0], b[1])[2] / 1000
                adj.setdefault(a, []).append((b, d))
                adj.setdefault(b, []).append((a, d))
    return adj


def _shortest(adj, src, dst, limit_km):
    dist, prev = {k: 0.0 for k in src}, {}
    pq = [(0.0, k) for k in src]
    heapq.heapify(pq)
    while pq:
        d, u = heapq.heappop(pq)
        if d > dist.get(u, 1e18) or d > limit_km:
            continue
        if u in dst:
            path = [u]
            while path[-1] in prev:
                path.append(prev[path[-1]])
            return path[::-1]
        for v, w in adj.get(u, ()):
            if d + w < dist.get(v, 1e18):
                dist[v], prev[v] = d + w, u
                heapq.heappush(pq, (d + w, v))
    return None


def _components(lines, tol=0.0004):
    """Group lines that touch (within ~40 m) into pieces, largest first."""
    par = list(range(len(lines)))

    def find(i):
        while par[i] != i:
            par[i] = par[par[i]]
            i = par[i]
        return i
    tree = shapely.STRtree(lines)
    for i, ln in enumerate(lines):
        for j in tree.query(ln, predicate="dwithin", distance=tol):
            par[find(i)] = find(int(j))
    groups = {}
    for i, ln in enumerate(lines):
        groups.setdefault(find(i), []).append(ln)
    return sorted((unary_union(g) for g in groups.values()), key=lambda u: -u.length)


def bridge_gaps(rid, lines, adj):
    """OSM names some rivers only in stretches (e.g. Nahr al-Kalb around Jeita).
    Join the pieces along the real watercourse through unnamed waterways; fall
    back to a short straight link only for small gaps."""
    comps = _components(lines)
    if len(comps) < 2:
        return lines
    main, extra, rest = comps[0], [], comps[1:]
    while rest:
        # always join the piece nearest to what is already connected
        comp = min(rest, key=main.distance)
        rest.remove(comp)
        gap_km = main.distance(comp) * 100
        src = {_key(c) for ln in parts(main, "line") for c in ln.coords} & adj.keys()
        dst = {_key(c) for ln in parts(comp, "line") for c in ln.coords} & adj.keys()
        path = _shortest(adj, src, dst, gap_km * 3 + 2) if src and dst else None
        if path and len(path) > 1:
            link, how = LineString(path), "along waterways"
        elif gap_km < 1.6:
            a, b = nearest_points(main, comp)
            link, how = LineString([a, b]), "straight"
        else:
            link, how = None, "LEFT OPEN"
        print(f"    {rid}: gap {gap_km:.2f} km bridged {how}")
        if link is not None:
            extra.append(link)
        main = unary_union([main, comp] + ([link] if link is not None else []))
    return lines + extra


RIVER_TYPES = {"river", "stream", "canal", "wadi", "drain"}
# rivers OSM names only along part of their course: follow the water downstream
# (OSM waterway ways point in the direction of flow) until it reaches the sea
EXTEND_TO_SEA = {"arqa"}


def _downstream_index(elements):
    idx = {}
    for e in elements:
        if e["type"] == "way" and e.get("geometry") and e.get("tags", {}).get("waterway") in RIVER_TYPES:
            cs = [(p["lon"], p["lat"]) for p in e["geometry"] if p]
            if len(cs) > 1:
                idx.setdefault(_key(cs[0]), []).append(cs)
    return idx


def extend_downstream(rid, lines, down, lebanon_ll):
    have = {_key(c) for ln in lines for c in ln.coords}
    best = []
    for ln in lines:
        cur, path, seen = _key(ln.coords[-1]), [], set()
        while cur in down and cur not in seen and len(path) < 300:
            seen.add(cur)
            outs = [cs for cs in down[cur] if not all(_key(c) in have for c in cs)]
            if not outs:
                break
            nxt = max(outs, key=len)
            path.append(nxt)
            cur = _key(nxt[-1])
        if sum(len(x) for x in path) > sum(len(x) for x in best):
            best = path
    if not best:
        print(f"    {rid}: nothing downstream")
        return lines
    ext = [LineString(cs) for cs in best]
    end = Point(best[-1][-1])
    km = sum(GEOD.geometry_length(x) for x in ext) / 1000
    print(f"    {rid}: extended {km:.1f} km downstream, ends {end.distance(lebanon_ll.boundary) * 100:.2f} km from the coast/border")
    return lines + ext


def build_rivers(lebanon_ll):
    src = (overpass(Q.RIVERS)["elements"] + overpass(Q.NAMED_WATERWAYS)["elements"]
           + overpass(Q.EXTRA_RIVERS)["elements"])
    akkar = overpass(Q.AKKAR_WATERWAYS)["elements"]
    adj = _waterway_graph(src + overpass(Q.GAP_WATERWAYS)["elements"] + akkar)
    down = _downstream_index(src + akkar)
    clip = lebanon_ll.buffer(0.012)
    out = []
    for rid, name, ar_re, en_re, mouth, note, extra in RIVERS:
        ar_rx, en_rx = re.compile(ar_re), re.compile(en_re, re.I)
        lines, seen = [], set()

        def take(coords, key):
            if key in seen or len(coords) < 2:
                return
            seen.add(key)
            ln = LineString(coords)
            if extra is None or extra(ln.centroid):
                lines.append(ln)

        for e in src:
            t = e.get("tags", {})
            ar = norm_ar(" ".join(t.get(k, "") for k in ("name", "name:ar")))
            hit = ar_rx.search(ar) or en_rx.search(t.get("name:en", "") or "")
            if not hit:
                continue
            if e["type"] == "way" and t.get("waterway") not in RIVER_TYPES:
                continue   # dams, weirs, riverbanks...
            if e["type"] == "way":
                take([(p["lon"], p["lat"]) for p in e["geometry"]], e["id"])
            elif e["type"] == "relation":
                for m in e.get("members", []):
                    if m["type"] == "way" and m.get("geometry"):
                        take([(p["lon"], p["lat"]) for p in m["geometry"] if p], m["ref"])
        if not lines:
            print(f"  river {rid}: NOT FOUND")
            continue
        lines = bridge_gaps(rid, lines, adj)
        if rid in EXTEND_TO_SEA:
            lines = extend_downstream(rid, lines, down, lebanon_ll)
        merged = linemerge(unary_union(lines))
        inside = merged.intersection(clip)
        stem = _main_stem_km(merged.intersection(lebanon_ll))
        print(f"  river {rid:8s} ways={len(lines):3d} main stem in Lebanon ≈ {stem:5.1f} km")
        out.append({"id": rid, "name": name, "g": inside, "len": stem, "mouth": mouth, "note": note, "full": merged})
    return out


def river_beyond(r, lebanon_ll, land, avoid=None):
    """Where a river goes after it leaves Lebanon, for the rivers menu card's hover:
    rivers that cross a land border follow their real OSM course for a while
    (the Orontes past Lake Homs, the Hasbani on into the Jordan, through Lake Tiberias);
    rivers that reach the sea continue ~14 km into it with a copy of their own last stretch."""
    clip = lebanon_ll.buffer(0.012)
    if r["id"] == "assi":
        return r["full"].difference(clip).intersection(box(35.9, 34.3, 36.9, 34.95))
    if r["id"] == "hasbani":
        jordan = []
        for e in overpass(Q.RIVERS)["elements"]:
            if e.get("tags", {}).get("name:en") != "River Jordan":
                continue
            ways = [e["geometry"]] if e["type"] == "way" else \
                [m["geometry"] for m in e.get("members", []) if m["type"] == "way" and m.get("geometry")]
            jordan += [LineString([(p["lon"], p["lat"]) for p in w if p]) for w in ways if len(w) > 1]
        return linemerge(unary_union([r["full"].difference(clip)] + jordan).intersection(box(35.45, 32.6, 35.7, 33.25)))
    from shapely import affinity
    from shapely.ops import substring
    reach = 0.14   # ~14 km out from the mouth, in a straight line
    coast = max(parts(land, "poly"), key=lambda q: q.area).exterior
    lines = list(parts(r["full"], "line"))
    ln, i = min(((ln, i) for ln in lines for i in (0, -1)), key=lambda e: Point(e[0].coords[e[1]]).distance(coast))
    cs = list(ln.coords if i == -1 else ln.coords[::-1])
    # OSM breaks a river where tributaries join: walk upstream through the pieces (the longest at
    # each junction) until there is enough river to copy
    used = {id(ln)}
    while LineString(cs).length < 2 * reach:
        up = [(m, j) for m in lines if id(m) not in used for j in (0, -1) if Point(m.coords[j]).distance(Point(cs[0])) < 1e-6]
        if not up:
            break
        m, j = max(up, key=lambda e: e[0].length)
        used.add(id(m))
        cs = list(m.coords if j == -1 else m.coords[::-1])[:-1] + cs
    river = LineString(cs)
    # the river's own last stretch, moved to start at the mouth so its bends carry on into the sea;
    # a river shorter than the run is repeated
    tail = substring(river, max(0, river.length - 2 * reach), river.length)
    (x0, y0), (x1, y1) = tail.coords[0], tail.coords[-1]
    out = [(x1, y1)]
    while Point(out[-1]).distance(Point(x1, y1)) < reach and len(out) < 5000:
        ex, ey = out[-1]
        out += [(x - x0 + ex, y - y0 + ey) for x, y in tail.coords[1:]]
    ext = LineString(out)
    # stop where it is `reach` from the mouth
    for k, c in enumerate(out):
        if Point(c).distance(Point(x1, y1)) >= reach:
            ext = LineString(out[:k + 1])
            break
    # turn it as little as needed to keep it off the land (a river meeting the coast at a slant,
    # or bending back toward it, would otherwise run along or over the shore) and off the runs
    # already drawn for other rivers (`avoid`)
    block = land if avoid is None or avoid.is_empty else land.union(avoid.buffer(0.012))
    block = block.difference(Point(x1, y1).buffer(0.015))   # the mouth itself may sit in a harbour or on a spit
    def on_land(deg):
        return affinity.rotate(ext, deg, origin=(x1, y1)).intersection(block).length
    deg = min(range(-150, 151, 5), key=lambda d: (round(on_land(d), 4), abs(d)))
    ext = affinity.rotate(ext, deg, origin=(x1, y1))
    # boxed in (no angle keeps it clear): stop it just before it crosses land or another run
    cs = list(ext.coords)
    for k in range(2, len(cs)):
        if LineString(cs[:k + 1]).intersection(block).length > 0.003:
            return LineString(cs[:k])
    return ext


# ── Mountains ────────────────────────────────────────────────────────────────
def border_line(lebanon_ll, lat0, lat1, inset_km, step=0.015):
    inset = inset_km / (111.32 * math.cos(math.radians((lat0 + lat1) / 2)))
    pts = []
    for lat in np.arange(lat0, lat1 + 1e-9, step):
        seg = lebanon_ll.intersection(LineString([(34.5, lat), (37.5, lat)]))
        xs = [x for ln in parts(seg, "line") for x, _ in ln.coords]
        if xs:
            pts.append((max(xs) - inset, float(lat)))
    # light smoothing so the ^ marks follow the crest, not every border kink
    xs = np.array([p[0] for p in pts])
    k = 3
    sm = np.convolve(np.pad(xs, k, mode="edge"), np.ones(2 * k + 1) / (2 * k + 1), mode="valid")
    return [(float(x), y) for x, (_, y) in zip(sm, pts) if lebanon_ll.contains(Point(x, y))]


# ── Islands ──────────────────────────────────────────────────────────────────
PALM_ISLANDS = re.compile(r"النخيل|النخل|رمكين|رامكين|السناني|السنني")   # Palm Islands Nature Reserve
# OSM names that are Latin-only or mixed
ISLAND_NAMES = {"Bellane": "جزيرة البلان", "Fadous-فدعوس": "جزيرة فدعوس"}
# other names, from Wikipedia's "List of islands of Lebanon"
ISLAND_ALIASES = {"جزيرة النخيل": "تُعرف أيضاً بجزيرة الأرانب", "جزيرة رمكين": "تُعرف أيضاً بجزيرة الفنار"}


def build_islands(land, lebanon_ll, munis, P):
    """Islands = coastline land pieces off the Lebanese coast, named from OSM
    place=island/islet features (polygons or points)."""
    named = []
    for e in overpass(Q.ISLANDS)["elements"]:
        t = e.get("tags", {})
        name = ISLAND_NAMES.get(t.get("name")) or ar_name(t)
        if not name or not re.search(r"[\u0600-\u06FF]", name):
            continue
        if e["type"] == "node":
            g = Point(e["lon"], e["lat"])
        elif e["type"] == "way":
            cs = [(q["lon"], q["lat"]) for q in e["geometry"]]
            g = Polygon(cs) if len(cs) >= 4 and cs[0] == cs[-1] else LineString(cs)
        else:
            g = relation_to_geometry(e)
        if g is not None and not g.is_empty:
            named.append((name, g.buffer(0) if g.geom_type == "Polygon" else g))
    pieces = sorted(parts(land, "poly"), key=lambda q: q.area, reverse=True)
    near_coast = lebanon_ll.buffer(0.06)
    out, used = [], set()
    for poly in pieces[1:]:
        c = poly.representative_point()
        # 33.10..34.64: between the Naqoura and Nahr al-Kabir borders (keeps out Achziv and Arwad)
        if not (33.10 < c.y < 34.64) or not poly.intersects(near_coast):
            continue
        hits = [(n, g) for n, g in named if g.intersects(poly) or g.distance(poly) < 0.002]
        if not hits:
            continue
        name = min(hits, key=lambda ng: ng[1].distance(poly.centroid))[0]
        if not name.startswith(("جزيرة", "جزر", "صخرة")):
            name = "جزيرة " + name
        if name in used:
            continue
        used.add(name)
        m = min(munis, key=lambda mm: mm["g"].distance(poly))
        pp = P(poly)
        cpt = P(c)
        out.append({
            "id": f"i{len(out) + 1}", "name": name, "d": path_d(pp.simplify(0.01), 100),
            "c": [r1(cpt.x), r1(cpt.y)], "l": [r1(cpt.x), r1(cpt.y)],
            "area": round(area_km2(poly), 3), "near": m["name"], "gov": CAZAS[m["caza"]][3],
            "note": "؛ ".join(x for x in ("ضمن محمية جزر النخيل الطبيعية" if PALM_ISLANDS.search(name) else "",
                                         ISLAND_ALIASES.get(name, "")) if x),
        })
        print(f"  island {name:22s} {area_km2(poly):6.3f} km²  off {m['name']}")
    return sorted(out, key=lambda i: -i["c"][1])


PALM_ISLAND_OSM = 18459725   # relation: جزيرة النخيل / Palm Island


def build_palm_glyph(P):
    """The islands menu card's picture: Palm Island's outline from OSM, in its own
    frame (longer side 100 units), drawn in the map's projection."""
    from shapely import affinity
    e = next(e for e in overpass(Q.ISLANDS)["elements"] if e["type"] == "relation" and e["id"] == PALM_ISLAND_OSM)
    g = P(relation_to_geometry(e).buffer(0))
    x0, y0, x1, y1 = g.bounds
    k = 100 / max(x1 - x0, y1 - y0)
    g = affinity.scale(affinity.translate(g, -x0, -y0), k, k, origin=(0, 0))
    w, h = (x1 - x0) * k, (y1 - y0) * k
    pad = 12
    return {"view": [-pad, -pad, r1(w + 2 * pad), r1(h + 2 * pad)], "d": path_d(g, 10)}


# ── Cities & towns (from the caza tourism brochures) ─────────────────────────
# tools/towns/<brochure>.json, extracted from the bilingual caza brochures
BROCHURE_CAZA = {
    "akkar": "akkar", "minieh": "minieh", "tripoli": "tripoli", "zgharta": "zgharta", "batroun": "batroun",
    "bcharre": "bsharri", "koura": "koura", "jbeil": "jbeil", "keserwan": "keserwan", "metn": "matn",
    "aley": "aley", "baabda": "baabda", "chouf": "chouf", "baalbeck": ("baalbek", "hermel"), "rachaya": "rashaya",
    "westbekaa": "wbeqaa", "zahle": "zahle", "bintjbeil": "bintjbeil", "hasbaya": "hasbaya",
    "jezzine": "jezzine", "nabatieh": "nabatieh", "saida": "saida", "sour": "tyre",
}


# brochure name -> the name OSM uses
TOWN_ALIASES = {"راشيا الوادي": "راشيا", "بطلون": "بتلون", "مشموشة": "دير مشموشة",
                "راس مسقا الشمالية": "رأس مسقا"}
# towns OSM has no place node for: a nearby named OSM feature (lon, lat)
TOWN_POINTS = {
    "عنايا": (35.7604, 34.1160),          # Hermitage of St. Charbel, Annaya (OSM)
    "وادي قنوبين": (35.9439, 34.2556),    # Hermit of Wadi Qannoubine (OSM)
    "وجه الحجر": (35.6806, 34.2826),      # Wajh al-Hajar airfield, on the cape (OSM)
}


def _town_ar(s):
    s = norm_ar(s).replace("ـ", "").replace("ذ", "ز")
    # Lebanese place names end in ة / ا / ه interchangeably (بقعاتة، بقعاتا)
    s = " ".join(re.sub(r"[اةهى]$", "ه", w) for w in s.split())
    s = re.sub(r"[\s\-–—()]", "", s)
    return s[2:] if s.startswith("ال") and len(s) > 4 else s


def _town_en(s):
    s = (s or "").lower()
    s = re.sub(r"\(.*?\)", "", s)
    s = re.sub(r"\b(al|el|ed|es|ech|er|ez|at|az|as|ash)[-\s]", "", s)
    s = re.sub(r"[^a-z]", "", s)
    return s


def _skeleton(s):
    s = _town_en(s).replace("kh", "k").replace("sh", "s").replace("ch", "s").replace("dh", "d").replace("th", "t")
    s = re.sub(r"[aeiouyw]", "", s)
    return re.sub(r"(.)\1+", r"\1", s)


def _similar(a, b):
    import difflib
    return difflib.SequenceMatcher(None, a, b).ratio() if a and b else 0.0


def ar_punct(s):
    """Latin , ; ? inside Arabic text -> ، ؛ ؟. Between digits: thousands groups get «،»
    (as in the rest of the UI), decimals get the Arabic decimal mark «٫»."""
    s = re.sub(r"(?<=[0-9٠-٩]),(?=[0-9٠-٩]{3}(?![0-9٠-٩]))", "،", s or "")
    s = re.sub(r"(?<=[0-9٠-٩]),(?=[0-9٠-٩])", "٫", s)
    s = s.replace(",", "،")
    return s.replace(";", "؛").replace("?", "؟")


def build_towns(cazas, munis, P):
    src = sorted((HERE / "towns").glob("*.json"))
    if not src:
        print("  no tools/towns/*.json yet; skipping")
        return []
    places = [pl for pl in overpass(Q.PLACES)["elements"] if pl.get("tags")]
    try:
        places += [pl for pl in overpass(Q.PLACES_MINOR)["elements"] if pl.get("tags")]
    except RuntimeError:
        print("  (minor places unavailable)")
    out, missed = [], []
    for f in src:
        data = json.loads(f.read_text(encoding="utf-8"))
        cids = BROCHURE_CAZA[data["brochure"]]
        cids = cids if isinstance(cids, tuple) else (cids,)
        region = unary_union([cazas[c] for c in cids])
        home = region.buffer(0.01)
        area = region.buffer(0.05)   # brochures sometimes cover a town just over the caza line
        far = region.buffer(0.12)    # ...or further: allowed only for an exact Arabic match
        cand = []   # (kind, Arabic name, English name, point)
        for pl in places:
            pt = Point(pl["lon"], pl["lat"])
            if far.contains(pt):
                cand.append(("place", ar_name(pl["tags"]) or "", pl["tags"].get("name:en", ""), pt))
        for m in munis:
            # COD-AB areas: their centre is no town's location, so only OSM ones place towns
            if m["osm"] is not None and far.contains(m["g"].representative_point()):
                cand.append(("muni", m["name"], m["en"], m["g"].representative_point()))
        seen = set()
        for t in data["towns"]:
            ar, en = t.get("name_ar", ""), t.get("name_en", "")
            # "X & Y" / "X و Y" entries: also try the first place on its own
            ars = {ar, re.split(r"\s+و", ar)[0], re.split(r"\s+أو\s+", ar)[0]}
            ens = {en, re.split(r"\s*(?:&|and|/|\bor\b)\s*", en)[0]}
            best, score = None, 0.0
            fixed = next((TOWN_POINTS[k] for k in TOWN_POINTS if _town_ar(k) == _town_ar(ar)), None)
            if fixed:
                best, score = ("fixed", ar, Point(*fixed)), 1.0
            for kind, car, cen, pt in ([] if fixed else cand):
                for a_ in ars:
                    for e_ in ens:
                        a_ = TOWN_ALIASES.get(a_, a_)
                        en_sim = max(_similar(_town_en(e_), _town_en(cen)),
                                     _similar(_skeleton(e_), _skeleton(cen)) - 0.05)
                        if _town_ar(a_) and _town_ar(car):
                            ar_sim = 1.0 if _town_ar(a_) == _town_ar(car) else _similar(_town_ar(a_), _town_ar(car))
                            # both names in Arabic: the Arabic decides (English spellings vary too much)
                            sc = ar_sim if ar_sim >= 0.8 else min(en_sim, ar_sim + 0.25)
                        else:
                            sc = en_sim
                        sc += 0.02 if kind == "place" else 0.0
                        sc -= 0.0 if home.contains(pt) else 0.04
                        if not area.contains(pt) and sc < 0.95:
                            sc = 0.0
                        if sc > score:
                            best, score = (kind, car, pt), sc
            if best is None or score < 0.84:
                missed.append(f"{data['brochure']}:{en}/{ar}  (closest: {best[1] if best else '-'} {score:.2f})")
                continue
            key = (round(best[2].x, 4), round(best[2].y, 4), _town_ar(ar))
            if key in seen:
                continue
            seen.add(key)
            # the town's caza is wherever it actually lies
            cid = min(cazas, key=lambda c: cazas[c].distance(best[2]))
            if score < 0.97:
                print(f"    check: {data['brochure']}: {en} / {ar}  ->  {best[1]} ({best[0]}, {score:.2f})")
            c = P(best[2])
            secs = [{"h": ar_punct(sc_["heading_ar"]), "items": [ar_punct(i) for i in sc_.get("items_ar", []) if i]}
                    for sc_ in t.get("sections", []) if sc_.get("items_ar")]
            out.append({
                "id": f"t{len(out) + 1}", "name": ar_punct(re.sub(r"\s+", " ", ar).strip()), "caza": cid,
                "gov": CAZAS[cid][3], "c": [r1(c.x), r1(c.y)], "l": [r1(c.x), r1(c.y)],
                "alt": t.get("altitude_m"), "altr": t.get("altitude_range_m"), "dist": t.get("distance_beirut_km"),
                "about": ar_punct((t.get("about_ar") or "").strip()), "sections": secs,
            })
    print(f"  {len(out)} towns placed, {len(missed)} not found on the map")
    for m_ in missed:
        print("    unplaced:", m_)
    return out


# ── Assembly ─────────────────────────────────────────────────────────────────
def govs_touched(g_ll, govs_ll, min_km=0.0):
    out = []
    for gid, gg in govs_ll.items():
        if not g_ll.intersects(gg):
            continue
        inter = g_ll.intersection(gg)
        size = inter.area if any(True for _ in parts(inter, "poly")) else inter.length
        if size > min_km:
            out.append((size, gid))
    return [gid for _, gid in sorted(out, reverse=True)]


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    print("land / sea")
    land = build_land()
    print("admin units")
    cazas = build_admin(land)
    lebanon_ll = unary_union(list(cazas.values()))
    total = area_km2(lebanon_ll)
    print(f"  Lebanon land area = {total:,.0f} km² (reference 10,452)")
    assert abs(total - 10452) / 10452 < 0.03, "total area off by more than 3%"
    govs_ll = {gid: unary_union([cazas[c] for c, v in CAZAS.items() if v[3] == gid]) for gid in GOVS}

    print("municipalities")
    munis = build_munis(land, cazas)
    print(f"  {len(munis)} OSM municipalities with Arabic names")
    munis = build_codab_fill(land, cazas, munis)
    # Beirut is one municipality: shown on the municipalities layer as one shape, but never asked
    # in the municipalities quiz (it has its own mode with quarters and sectors)
    munis.append({"id": "mbeirut", "osm": None, "name": "بيروت", "en": "Beirut", "caza": "beirut",
                  "g": cazas["beirut"], "quiz": False})
    print(f"  {len(munis)} municipalities in all (Beirut included)")

    print("population")
    caza_ids = list(CAZAS)
    caza_pop = dict(zip(caza_ids, zonal_population([cazas[c] for c in caza_ids])))
    muni_pop = zonal_population([m["g"] for m in munis])
    for m, p in zip(munis, muni_pop):
        m["pop"] = float(p)
    gov_pop = {gid: sum(caza_pop[c] for c, v in CAZAS.items() if v[3] == gid) for gid in GOVS}
    print(f"  national total = {sum(caza_pop.values()):,.0f}")

    # ── country projection & coverage simplification ──
    P = Proj(Q.RENDER_BBOX, 1000)
    rest = polys_only(land.difference(lebanon_ll).buffer(0))
    cov = [P(cazas[c]) for c in caza_ids] + [P(rest)]
    print(f"  caza coverage valid: {bool(shapely.coverage_is_valid(np.array(cov, dtype=object)))}")
    simp = list(shapely.coverage_simplify(np.array(cov, dtype=object), tolerance=0.12))
    caza_s = dict(zip(caza_ids, [polys_only(g) for g in simp[:-1]]))
    land_s = unary_union(simp)
    gov_s = {gid: unary_union([caza_s[c] for c, v in CAZAS.items() if v[3] == gid]) for gid in GOVS}
    leb_s = unary_union(list(caza_s.values()))
    frame = box(0, 0, P.W, P.H).exterior.buffer(0.6)
    coast_s = land_s.boundary.difference(frame)

    lb = P(lebanon_ll).bounds
    pad = 22
    view = [r1(lb[0] - pad), r1(lb[1] - pad), r1(lb[2] - lb[0] + 2 * pad), r1(lb[3] - lb[1] + 2 * pad)]

    muni_count = {"beirut": 1}   # Beirut itself, not part of the municipalities mode
    for m in munis:
        if m.get("quiz", True):
            muni_count[m["caza"]] = muni_count.get(m["caza"], 0) + 1

    places = overpass(Q.PLACES)["elements"]
    govs_out = []
    for gid, (name, _, cap) in GOVS.items():
        node = next((pl for pl in places if pl["tags"].get("name:en") == CAPITAL_PLACE[gid]
                     and pl["tags"].get("place") in ("city", "town")), None)
        if node is None:
            raise SystemExit(f"capital place node not found: {CAPITAL_PLACE[gid]}")
        cx, cy = P.pt(node["lon"], node["lat"])
        govs_out.append({
            "id": gid, "name": name, "cap": cap, "cp": [r1(cx), r1(cy)],
            "d": path_d(gov_s[gid], 100), "l": label_pt(gov_s[gid]),
            "area": round(area_km2(govs_ll[gid])), "pop": round(gov_pop[gid], -2),
            "cazas": [c for c, v in CAZAS.items() if v[3] == gid],
        })
    cazas_out = []
    for cid, (name, _, seat, gid) in CAZAS.items():
        cazas_out.append({
            "id": cid, "name": name, "seat": seat, "gov": gid, "d": path_d(caza_s[cid], 100),
            "l": label_pt(caza_s[cid]), "area": round(area_km2(cazas[cid])),
            "pop": round(caza_pop[cid], -2), "munis": muni_count.get(cid, 0),
        })

    print("rivers")
    rivers_out = []
    sea_runs = []   # each river's run into the sea keeps clear of the ones before it
    for r in build_rivers(lebanon_ll):
        beyond = river_beyond(r, lebanon_ll, land, unary_union(sea_runs) if sea_runs else None)
        sea_runs.append(beyond)
        g = P(r["g"]).simplify(0.12)
        mid = g.interpolate(0.5, normalized=True) if g.geom_type == "LineString" else \
            max(parts(g, "line"), key=lambda x: x.length).interpolate(0.5, normalized=True)
        rivers_out.append({
            "id": r["id"], "name": r["name"], "d": path_d(g, 100), "l": [r1(mid.x), r1(mid.y)],
            "len": round(r["len"]), "mouth": r["mouth"], "note": r["note"],
            "govs": govs_touched(r["g"].intersection(lebanon_ll), govs_ll, 0.002),
            "beyond": path_d(P(beyond).simplify(0.12), 100),
        })

    print("mountains")
    mountains_out = []
    spacing = 7.5
    for mid_, name, line, peak, note in MOUNTAINS:
        if isinstance(line, tuple) and line[0] == "border":
            line = border_line(lebanon_ll, line[1], line[2], line[3])
        ll = LineString(line)
        for x, y in line:
            if not lebanon_ll.contains(Point(x, y)):
                print(f"  WARNING {mid_}: point {x:.3f},{y:.3f} is outside Lebanon")
        pl = P(ll)
        dists = np.arange(spacing / 2, pl.length, spacing)
        marks = [[r1(pl.interpolate(d).x), r1(pl.interpolate(d).y)] for d in dists]
        c = pl.interpolate(0.5, normalized=True)
        mountains_out.append({
            "id": mid_, "name": name, "marks": marks, "hit": path_d(pl.buffer(7, quad_segs=4).simplify(0.4)),
            "l": [r1(c.x), r1(c.y)], "peak": peak[0] if peak else None, "ele": peak[1] if peak else None,
            "note": note, "govs": govs_touched(ll, govs_ll),
        })
        print(f"  {mid_:8s} marks={len(marks):3d} govs={mountains_out[-1]['govs']}")

    print("islands")
    islands_out = build_islands(land, lebanon_ll, munis, P)
    palm_out = build_palm_glyph(P)
    print("towns")
    towns_out = build_towns(cazas, munis, P)
    if towns_out:
        write("towns.json", {"items": towns_out})

    sea_lbl = P.pt(35.22, 33.80)
    lebanon = {
        "size": [r1(P.W), r1(P.H)], "view": view, "upk": round(P.units_per_km(), 4),
        "land": path_d(land_s, 100), "coast": path_d(coast_s, 100), "outline": path_d(leb_s, 100),
        "sea": [r1(sea_lbl[0]), r1(sea_lbl[1])],
        "govs": govs_out, "cazas": cazas_out, "rivers": rivers_out, "mountains": mountains_out, "islands": islands_out, "palm": palm_out,
        "townsCount": len(towns_out),
        # town points for the towns card's hover (whole units: the card is ~0.2 px per unit)
        "tpts": [round(v) for t in towns_out for v in t["c"]],
    }

    # ── municipalities ──
    order = sorted(range(len(munis)), key=lambda i: -munis[i]["pop"])
    rank = {i: k + 1 for k, i in enumerate(order)}
    names = {}
    for m in munis:
        names[norm_ar(m["name"])] = names.get(norm_ar(m["name"]), 0) + 1
    items = []
    for i, m in enumerate(munis):
        g = P(m["g"]).simplify(0.05, preserve_topology=True)
        if g.is_empty:
            continue
        items.append({
            "id": m["id"], "name": m["name"], "caza": m["caza"], "gov": CAZAS[m["caza"]][3],
            "d": path_d(g, 100), "l": label_pt(g), "area": round(area_km2(m["g"]), 1),
            "pop": round(m["pop"], -1), "rank": rank[i], "dup": names[norm_ar(m["name"])] > 1,
            **({} if m.get("quiz", True) else {"quiz": False}),
        })
    items.sort(key=lambda it: it["rank"])
    write("baladiyat.json", {"total": len(items), "items": items})

    # municipality points by caza, for the municipalities card's hover (the menu doesn't load baladiyat.json)
    mpts = {}
    for it in items:
        if it.get("quiz", True):
            mpts.setdefault(it["caza"], []).extend(round(v) for v in it["l"])
    lebanon["mpts"] = mpts
    write("lebanon.json", lebanon)

    build_beirut(land, cazas["beirut"])


def build_beirut(land, beirut_ll):
    print("beirut")
    areas = json.loads((HERE / "beirut_areas.json").read_text(encoding="utf-8"))
    l7 = overpass(Q.MUNI)["elements"]
    l8 = {e["id"]: e for e in overpass(Q.SECTORS)["elements"]}
    bx = beirut_ll.bounds
    ext = (bx[1] - 0.035, bx[0] - 0.055, bx[3] + 0.035, bx[2] + 0.055)  # s, w, n, e
    eb = box(ext[1], ext[0], ext[3], ext[2])
    P = Proj(ext, 1000)
    land_b = polys_only(land.intersection(eb))

    sectors = []
    for s in areas["sectors"]:
        el = l8.get(s["osm_id"])
        if el is None:
            raise SystemExit(f"sector relation {s['osm_id']} ({s['en']}) missing")
        g = polys_only(relation_to_geometry(el).intersection(land_b).buffer(0))
        sectors.append({**s, "g": g})
    # quarters = union of their sectors (the page's official grouping), checked against OSM level 7
    qinfo = {q["id"]: q for q in areas["quarters"]}
    osm_q = {e["tags"].get("name:en"): e for e in l7 if beirut_ll.contains(
        relation_to_geometry(e).representative_point())}
    quarters = {}
    for qid, q in qinfo.items():
        g = polys_only(unary_union([s["g"] for s in sectors if s["quarter"] == qid]).buffer(0))
        og = osm_q.get(q["osm_en"])
        if og is not None:
            og = relation_to_geometry(og).intersection(land_b)
            iou = g.intersection(og).area / g.union(og).area
            print(f"  quarter {qid:16s} IoU(sectors vs OSM quarter) = {iou:.3f}")
        quarters[qid] = g
    city = unary_union(list(quarters.values()))
    print(f"  Beirut area from sectors = {area_km2(city):.1f} km² (OSM municipality {area_km2(beirut_ll):.1f})")

    pops = zonal_population([s["g"] for s in sectors] + [quarters[q] for q in qinfo])
    for s, p in zip(sectors, pops[:len(sectors)]):
        s["pop"] = float(p)
    qpop = dict(zip(qinfo, pops[len(sectors):]))

    rest = polys_only(land_b.difference(city).buffer(0))
    cov = [P(s["g"]) for s in sectors] + [P(rest)]
    print(f"  sector coverage valid: {bool(shapely.coverage_is_valid(np.array(cov, dtype=object)))}")
    simp = list(shapely.coverage_simplify(np.array(cov, dtype=object), tolerance=0.45))
    sec_s = [polys_only(g) for g in simp[:-1]]
    land_s = unary_union(simp)
    q_s = {qid: unary_union([g for g, s in zip(sec_s, sectors) if s["quarter"] == qid]) for qid in qinfo}
    city_s = unary_union(sec_s)
    frame = box(0, 0, P.W, P.H).exterior.buffer(0.6)

    # neighbouring municipalities for context (dashed outlines, no labels)
    neigh = []
    for el in l7:
        g = relation_to_geometry(el)
        if g is None or not g.intersects(eb) or beirut_ll.contains(g.representative_point()):
            continue
        neigh.append(P(g.intersection(land_b)).boundary.simplify(0.6))
    river = None
    for e in overpass(Q.RIVERS)["elements"]:
        if e["type"] == "relation" and e["tags"].get("name:en") == "Beirut River":
            river = unary_union([LineString([(p["lon"], p["lat"]) for p in m["geometry"]])
                                 for m in e["members"] if m["type"] == "way" and m.get("geometry")])
    b = city_s.bounds
    pad = 25
    view = [r1(b[0] - pad), r1(b[1] - pad), r1(b[2] - b[0] + 2 * pad), r1(b[3] - b[1] + 2 * pad)]
    sea_lbl = P.pt(35.488, 33.921)
    out = {
        "size": [r1(P.W), r1(P.H)], "view": view, "upk": round(P.units_per_km(), 4),
        "land": path_d(land_s), "coast": path_d(land_s.boundary.difference(frame)),
        "outline": path_d(city_s), "neigh": path_d(unary_union(neigh).difference(P(city.buffer(0.0004)))),
        "river": path_d(P(river.intersection(eb)).simplify(0.4)) if river is not None else "",
        "sea": [r1(sea_lbl[0]), r1(sea_lbl[1])],
        "quarters": [{
            "id": qid, "name": q["ar"], "d": path_d(q_s[qid]), "l": label_pt(q_s[qid]),
            "area": round(area_km2(quarters[qid]), 2), "pop": round(float(qpop[qid]), -2),
            "sectors": [s["num"] for s in sectors if s["quarter"] == qid],
        } for qid, q in qinfo.items()],
        "sectors": [{
            "id": f"s{s['num']}", "num": s["num"], "name": s["ar"], "quarter": s["quarter"],
            "d": path_d(g), "l": label_pt(g), "area": round(area_km2(s["g"]), 2),
            "pop": round(s["pop"], -1),
        } for s, g in zip(sectors, sec_s)],
    }
    write("beirut.json", out)


def write(name, data):
    p = OUT / name
    p.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"  wrote {p.relative_to(ROOT)} ({p.stat().st_size / 1024:,.0f} KB)")


if __name__ == "__main__":
    main()
