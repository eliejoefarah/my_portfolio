# Missing municipalities, for a later OpenStreetMap contribution

`missing_municipalities.geojson` is written by `build_lebanon_geo.py` on every build. It lists what the
secret game has that OpenStreetMap does not:

- `kind: missing municipality` — a municipality with no `admin_level=7` boundary in OSM. The shape is the
  part of its COD-AB cadastral area that no OSM boundary covers, so it fits against the existing OSM
  boundaries. Properties: Arabic and English names, caza, COD-AB pcode, area.
- `kind: extend existing OSM municipality` — disputed (Litige) or common land the game gives to an
  existing OSM municipality (`add_to_osm_relation`).
- `kind: name differs from COD-AB`, `duplicate OSM boundary`, `OSM boundary far from COD-AB` — no
  geometry; OSM relations worth a second look.

The file opens in JOSM or QGIS.

## Before anything goes into OSM

- **Licence.** The shapes come from OCHA COD-AB (Lebanon admin level 3, from CDR), licensed CC BY-IGO.
  OSM only accepts imports from sources whose licence is compatible with the ODbL or whose owner has
  given written permission. Ask OCHA / CDR for that permission (or check the OSM wiki's list of
  approved sources) first.
- **Import process.** Bulk-adding boundaries counts as an import: it needs a plan on the OSM wiki and a
  discussion on the imports mailing list and the Lebanese community before upload.
- **Cadastral areas are not always municipalities.** Some municipalities span several cadastral areas
  (الشويفات, تنورين, زحلة), and one area can hold two municipalities (الشياح والغبيري). Group or split
  them before mapping them as `admin_level=7`.
- **Names.** COD-AB often drops the article (حدث for الحدث, شياح for الشياح); check each name.
