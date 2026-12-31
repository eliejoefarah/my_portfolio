"""Build the Lebanon photo map data from a folder of trip photos.

Usage (from the repo root):
    python3 tools/build_trips.py [--src photos-src/trips]

Needs Pillow only.

For every JPEG/PNG/WebP in the source folder it:
  * reads GPS latitude/longitude and the capture date from EXIF;
  * writes a ~1200 px display image   -> img/trips/<id>.webp
  * writes a 200 px circular thumbnail -> img/trips/thumb/<id>.webp
    Both are rebuilt from pixel data only, so no EXIF/XMP/ICC (camera, GPS, time)
    survives into the published files;
  * updates lebanon/trips.json;
  * redraws the static teaser map on the home page (between the
    <!-- teaser:start --> and <!-- teaser:end --> markers in index.html).

Name each photo after its place and that name becomes its "place": "Byblos.jpg"
-> "Byblos". Add a number for several photos of one place ("Byblos 2.jpg",
"Byblos (2).jpg"); "DowntownBeirut.jpg" reads as "Downtown Beirut". Camera names such as IMG_1234.JPG get no place.

Manual edits survive re-runs: for an entry that already exists in trips.json, any
non-empty field you set (place, caption, lat, lng, date, approx) is kept as is. To
re-read a value from EXIF, delete that field (or set it to null) and re-run.
Photos with no GPS are listed at the end; add "lat" and "lng" to their entries by hand,
and "approx": true if the point is the landmark rather than where you stood.

The source folder is not published (photos-src/ is gitignored): the originals carry
exact GPS and camera metadata.
"""
import argparse
import json
import math
import re
from datetime import datetime
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "lebanon" / "trips.json"
IMG = ROOT / "img" / "trips"
THUMB = IMG / "thumb"
INDEX = ROOT / "index.html"
OUTLINE = ROOT / "geo-quiz" / "data" / "lebanon.json"
LAND_SVG = ROOT / "img" / "lebanon-outline.svg"
MAP_PAGE = ROOT / "lebanon" / "index.html"

DISPLAY_EDGE = 1200
THUMB_SIZE = 200
COORD_DECIMALS = 5          # ~1 m; lower it to blur exact spots
EDITABLE = ("place", "caption", "lat", "lng", "date", "approx")
# Areas to blur in the published images (licence plates and the like), per photo id:
# (left, top, right, bottom) as fractions of the upright photo.
BLUR = {
    "ferzol": [(0.8600, 0.4460, 0.8990, 0.4775)],
}
EXTS = {".jpg", ".jpeg", ".png", ".webp"}
try:  # iPhone HEIC photos, if pillow-heif is installed (pip install pillow-heif)
    from pillow_heif import register_heif_opener
    register_heif_opener()
    EXTS |= {".heic", ".heif"}
except ImportError:
    pass
CAMERA_NAME = re.compile(r"(img|dsc|dscn|dcim|pxl|photo|image|wp|mvimg)?[_ -]?\d[\d_ -]*(\(\d+\))?", re.I)


def place_from_name(stem):
    """'Byblos 2' -> 'Byblos'; camera names like 'IMG_1234' -> None."""
    if CAMERA_NAME.fullmatch(stem):
        return None
    name = re.sub(r"[\s_-]*(\(\d+\)|\d+)$", "", stem).replace("_", " ").strip()
    name = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", name)  # DowntownBeirut -> Downtown Beirut
    return name or None

GPS_IFD, EXIF_IFD = 0x8825, 0x8769
DATETIME_ORIGINAL, DATETIME = 0x9003, 0x0132


# ── EXIF ──────────────────────────────────────────────────────────────────────
def _deg(dms, ref):
    d, m, s = (float(x) for x in dms)
    v = d + m / 60 + s / 3600
    return -v if ref in ("S", "W") else v


def read_exif(im):
    exif = im.getexif()
    lat = lng = None
    gps = exif.get_ifd(GPS_IFD)
    try:
        if 2 in gps and 4 in gps:
            lat = round(_deg(gps[2], gps.get(1, "N")), COORD_DECIMALS)
            lng = round(_deg(gps[4], gps.get(3, "E")), COORD_DECIMALS)
            if lat == 0 and lng == 0:
                lat = lng = None
    except (TypeError, ValueError, ZeroDivisionError):
        lat = lng = None

    raw = exif.get_ifd(EXIF_IFD).get(DATETIME_ORIGINAL) or exif.get(DATETIME)
    date = None
    if raw:
        try:
            date = datetime.strptime(str(raw).strip(), "%Y:%m:%d %H:%M:%S").date().isoformat()
        except ValueError:
            pass
    return lat, lng, date


# ── Images ────────────────────────────────────────────────────────────────────
def pixels_only(im):
    """Upright RGB copy with no metadata attached."""
    im = ImageOps.exif_transpose(im).convert("RGB")
    bare = Image.new("RGB", im.size)
    bare.paste(im)
    return bare


def blur_areas(im, boxes):
    """Reduce each area to a few pixels and scale it back up, so it can't be read."""
    for l, t, r, b in boxes:
        box = (round(l * im.width), round(t * im.height), round(r * im.width), round(b * im.height))
        area = im.crop(box)
        im.paste(area.resize((4, 2), Image.BOX).resize(area.size, Image.BICUBIC), box)
    return im


def write_display(im, dest):
    w, h = im.size
    scale = min(1.0, DISPLAY_EDGE / max(w, h))
    out = im.resize((round(w * scale), round(h * scale)), Image.LANCZOS) if scale < 1 else im
    out.save(dest, "WEBP", quality=80, method=6)
    return out.size


def write_thumb(im, dest):
    side = min(im.size)
    left, top = (im.width - side) // 2, (im.height - side) // 2
    sq = im.crop((left, top, left + side, top + side)).resize((THUMB_SIZE, THUMB_SIZE), Image.LANCZOS)
    # Antialiased circular mask: draw at 4x, downsample.
    big = Image.new("L", (THUMB_SIZE * 4, THUMB_SIZE * 4), 0)
    ImageDraw.Draw(big).ellipse((0, 0, THUMB_SIZE * 4 - 1, THUMB_SIZE * 4 - 1), fill=255)
    mask = big.resize((THUMB_SIZE, THUMB_SIZE), Image.LANCZOS)
    out = sq.convert("RGBA")
    out.putalpha(mask)
    out.save(dest, "WEBP", quality=80, method=6)


# ── Teaser map ────────────────────────────────────────────────────────────────
# Same equirectangular projection as tools/build_lebanon_geo.py (Proj, RENDER_BBOX).
BBOX = (32.70, 34.40, 35.05, 37.40)  # s, w, n, e


def project(lon, lat, width=1000.0):
    s, w, n, e = BBOX
    c = math.cos(math.radians((s + n) / 2))
    k = width / ((e - w) * c)
    return (lon - w) * c * k, (n - lat) * k


def teaser_svg(entries):
    """Land shape goes to a cached SVG used as a CSS mask (so it follows the theme);
    only the photo dots are inlined in the page."""
    geo = json.loads(OUTLINE.read_text())
    vx, vy, vw, vh = geo["view"]
    LAND_SVG.write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vx} {vy} {vw} {vh}">'
        f'<path d="{geo["outline"]}"/></svg>\n'
    )
    dots = []
    for e in entries:
        if e.get("lat") is None or e.get("lng") is None:
            continue
        x, y = project(e["lng"], e["lat"])
        dots.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="7"/>')
    return (
        f'<span class="t-map" style="aspect-ratio: {vw} / {vh}"><span class="t-land"></span>'
        f'<svg viewBox="{vx} {vy} {vw} {vh}" role="img" aria-label="Map of Lebanon with '
        f'{len(dots)} photo locations marked" focusable="false">'
        f'<g class="t-dots">{"".join(dots)}</g></svg></span>'
    )


def map_base_svg():
    """Base layer of the /lebanon/ map: Lebanon's OSM outline, its districts (qadas, tinted
    by governorate as in the game) and governorate borders,
    in the projection's own units. lebanon/map.js scales and pans the .world group."""
    geo = json.loads(OUTLINE.read_text())
    s, w, n, e = BBOX
    cazas = "".join(f'<path class="g-{c["gov"]}" d="{c["d"]}" vector-effect="non-scaling-stroke"/>'
                    for c in geo["cazas"])
    govs = "".join(f'<path d="{g["d"]}" vector-effect="non-scaling-stroke"/>' for g in geo["govs"])
    # Beyond the data's box: sea to the west; land to the east, and along the top and
    # bottom edges east of where the land meets them, so no edge shows when zoomed out.
    W, H = geo["size"]
    top_x, bot_x = _edge_land_x(geo["land"], H)
    far = 100000
    # (Overlaps the box by half a unit so no seam shows where the two meet.)
    beyond = f"M{top_x} .5V{-far}H{far}V{far}H{bot_x}V{H - .5}H{W - .5}V.5Z"
    coast = f'{geo["coast"]}M{top_x} 0V{-far}M{bot_x} {H}V{far}'   # coast carried on past the box
    return (
        f'<svg id="map-svg" aria-hidden="true" focusable="false" data-bbox="[{s},{w},{n},{e}]" '
        f'data-view="{json.dumps(geo["view"])}">'
        f'<defs><path id="lb-outline" d="{geo["outline"]}" vector-effect="non-scaling-stroke"/>'
        f'<path id="lb-coast" d="{coast}" vector-effect="non-scaling-stroke"/>'
        f'<pattern id="lb-sea-lines" patternUnits="userSpaceOnUse" width="8" height="3.4">'
        f'<rect class="lb-sea-bg" width="8" height="3.4"/><line class="lb-sea-line" x1="0" y1="1.7" x2="8" y2="1.7"/>'
        f'</pattern>'
        f'<pattern id="lb-hatch" patternUnits="userSpaceOnUse" width="5" height="5">'
        f'<rect class="lb-hatch-bg" width="5" height="5"/><line class="lb-hatch-line" x1="0" y1="0" x2="0" y2="5"/>'
        f'</pattern></defs>'
        f'<g class="world"><rect class="lb-sea" x="{-far}" y="{-far}" width="{2 * far}" height="{2 * far}"/>'
        f'<use href="#lb-coast" class="lb-coast-blue"/><use href="#lb-coast" class="lb-coast-black"/>'
        f'<path class="lb-neigh" d="{geo["land"]}"/><path class="lb-neigh" d="{beyond}"/>'
        f'<use href="#lb-outline" class="lb-land"/><g class="lb-cazas">{cazas}</g>'
        f'<g class="lb-govs">{govs}</g>'
        f'<use href="#lb-outline" class="lb-edge"/>'
        f'<path class="lb-sel" d="M0 0" vector-effect="non-scaling-stroke" hidden/></g></svg>'
    )


def _edge_land_x(d, height):
    """Where the land meets the top and bottom of the data box: the smallest x of the
    land outline's points on each edge (the path uses M, relative l and z only)."""
    x = y = 0.0
    top, bot = [], []
    for cmd, args in re.findall(r"([MlZz])([^MlZz]*)", d):
        nums = [float(v) for v in re.findall(r"-?\d*\.?\d+(?:e-?\d+)?", args)]
        for k in range(0, len(nums) - 1, 2):
            if cmd == "M" and k == 0:
                x, y = nums[0], nums[1]
            else:
                x += nums[k]; y += nums[k + 1]
            if y < 0.6:
                top.append(x)
            elif y > height - 0.6:
                bot.append(x)
    return round(min(top), 2), round(min(bot), 2)


def update_map_page():
    if not MAP_PAGE.exists():
        return
    html = MAP_PAGE.read_text()
    pat = re.compile(r"(<!-- base:start -->).*?(<!-- base:end -->)", re.S)
    if not pat.search(html):
        print("  (no base markers in lebanon/index.html; skipped map base)")
        return
    MAP_PAGE.write_text(pat.sub(lambda m: m.group(1) + map_base_svg() + m.group(2), html))
    print("  updated base map in lebanon/index.html")


def update_teaser(entries):
    if not INDEX.exists():
        return
    html = INDEX.read_text()
    pat = re.compile(r"(<!-- teaser:start -->).*?(<!-- teaser:end -->)", re.S)
    if not pat.search(html):
        print("  (no teaser markers in index.html; skipped teaser)")
        return
    INDEX.write_text(pat.sub(lambda m: m.group(1) + teaser_svg(entries) + m.group(2), html))
    print("  updated teaser map in index.html")


# ── Main ──────────────────────────────────────────────────────────────────────
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default=str(ROOT / "photos-src" / "trips"))
    args = ap.parse_args()
    src = Path(args.src)

    old = {}
    if DATA.exists():
        old = {e["id"]: e for e in json.loads(DATA.read_text())}

    IMG.mkdir(parents=True, exist_ok=True)
    THUMB.mkdir(parents=True, exist_ok=True)
    DATA.parent.mkdir(parents=True, exist_ok=True)

    entries, seen = [], set()
    skipped = sorted(p.name for p in src.iterdir() if p.suffix.lower() in {".heic", ".heif"} - EXTS)
    for path in sorted(p for p in src.iterdir() if p.suffix.lower() in EXTS):
        pid = re.sub(r"[^a-z0-9]+", "-", path.stem.lower()).strip("-")
        seen.add(pid)
        with Image.open(path) as im:
            lat, lng, date = read_exif(im)
            clean = blur_areas(pixels_only(im), BLUR.get(pid, ()))
        w, h = write_display(clean, IMG / f"{pid}.webp")
        write_thumb(clean, THUMB / f"{pid}.webp")

        entry = {
            "id": pid,
            "file": f"/img/trips/{pid}.webp",
            "thumb": f"/img/trips/thumb/{pid}.webp",
            "width": w,
            "height": h,
            "lat": lat,
            "lng": lng,
            "date": date,
            "place": place_from_name(path.stem),
            "caption": None,
            "approx": None,
        }
        prev = old.get(pid, {})
        for key in EDITABLE:
            if prev.get(key) not in (None, ""):
                entry[key] = prev[key]
        entries.append(entry)

    for gone in sorted(set(old) - seen):
        print(f"  dropped {gone}: source photo no longer in {src}")
        for f in (IMG / f"{gone}.webp", THUMB / f"{gone}.webp"):
            f.unlink(missing_ok=True)

    entries.sort(key=lambda e: (e["date"] or "9999", e["id"]))
    DATA.write_text(json.dumps(entries, ensure_ascii=False, indent=2) + "\n")
    print(f"  wrote {DATA.relative_to(ROOT)} ({len(entries)} photos)")
    update_teaser(entries)
    update_map_page()

    print("\n  id                 date        lat        lng        place")
    for e in entries:
        lat = "—" if e["lat"] is None else f'{e["lat"]:.5f}'
        lng = "—" if e["lng"] is None else f'{e["lng"]:.5f}'
        print(f'  {e["id"]:<18} {e["date"] or "—":<11} {lat:<10} {lng:<10} {e["place"] or "(unnamed)"}')

    if skipped:
        print("\n  SKIPPED (HEIC needs: pip install pillow-heif, or export as JPEG):")
        for m in skipped:
            print(f"    {m}")

    missing = [e["id"] for e in entries if e["lat"] is None or e["lng"] is None]
    if missing:
        print("\n  NO GPS — add lat/lng by hand in lebanon/trips.json:")
        for m in missing:
            print(f"    {m}")


if __name__ == "__main__":
    main()
