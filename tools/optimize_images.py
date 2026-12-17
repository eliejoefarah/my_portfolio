"""Convert the site's raster images to resized WebP with no metadata.

Usage (from the repo root):
    python3 tools/optimize_images.py

Needs Pillow. Each output is written from scratch from pixel data only, so EXIF
(camera, GPS, timestamps), XMP and ICC blocks are not carried over. EXIF
orientation is applied to the pixels first so nothing ends up rotated.

Trip photos for the Lebanon map are handled by tools/build_trips.py, not here.
"""
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "img"

# source -> list of (output name, target width)
JOBS = {
    "photos-src/profile.JPG": [("profile-960.webp", 960), ("profile-560.webp", 560)],
    "logo/seal_crimson_deepest.png": [("seal-96.webp", 96)],
    "screenshots/lca-admin-dashboard.png": [("lca-admin-dashboard.webp", 1600)],
    "screenshots/lca-exchange-table.png": [("lca-exchange-table.webp", 1600)],
    "screenshots/lca-import-complete.png": [("lca-import-complete.webp", 1600)],
    "screenshots/lca-monte-carlo-distribution.png": [("lca-monte-carlo-distribution.webp", 1600)],
    "screenshots/lca-monte-carlo-results.png": [("lca-monte-carlo-results.webp", 1600)],
    "screenshots/lca-revision-list.png": [("lca-revision-list.webp", 1600)],
}


def clean_copy(im: Image.Image) -> Image.Image:
    """Return a copy holding pixels only (no info dict, no EXIF)."""
    im = ImageOps.exif_transpose(im)
    mode = "RGBA" if im.mode in ("RGBA", "LA", "P") else "RGB"
    im = im.convert(mode)
    bare = Image.new(mode, im.size)
    bare.paste(im)
    return bare


def main() -> None:
    OUT.mkdir(exist_ok=True)
    for src, outputs in JOBS.items():
        path = ROOT / src
        if not path.exists():
            print(f"skip (missing): {src}")
            continue
        with Image.open(path) as im:
            base = clean_copy(im)
        for name, width in outputs:
            im = base
            if im.width > width:
                height = round(im.height * width / im.width)
                im = im.resize((width, height), Image.LANCZOS)
            dest = OUT / name
            im.save(dest, "WEBP", quality=82, method=6)
            print(f"{src} -> img/{name} {im.width}x{im.height} {dest.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
