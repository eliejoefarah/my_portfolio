"""Overpass queries used by build_lebanon_geo.py.

The cache key is the exact query text: edit a query and it is refetched.
"""
LB_AREA = 'area["ISO3166-1"="LB"]["admin_level"="2"]->.lb;'
# south, west, north, east of the rendered map (Lebanon plus a margin of sea
# and neighbouring land)
MAP_BBOX = (32.93, 34.86, 34.82, 36.86)
_BB = "({},{},{},{})".format(*MAP_BBOX)

COUNTRY = '[out:json][timeout:180];rel["ISO3166-1"="LB"]["admin_level"="2"];out geom;'
GOV_CAZA = ('[out:json][timeout:300];' + LB_AREA +
            'rel(area.lb)["boundary"="administrative"]["admin_level"~"^(4|5)$"];out geom;')
MUNI = ('[out:json][timeout:600];' + LB_AREA +
        'rel(area.lb)["boundary"="administrative"]["admin_level"="7"];out geom;')
COAST = '[out:json][timeout:180];way["natural"="coastline"]' + _BB + ';out geom;'
RIVERS = ('[out:json][timeout:300];(way["waterway"="river"]' + _BB +
          ';rel["waterway"="river"]' + _BB + ';);out geom;')
PEAKS = '[out:json][timeout:180];node["natural"~"^(peak|volcano)$"]' + _BB + ';out body;'
RANGES = ('[out:json][timeout:180];(node["natural"~"^(mountain_range|ridge)$"]' + _BB +
          ';way["natural"~"^(mountain_range|ridge)$"]' + _BB +
          ';rel["natural"~"^(mountain_range|ridge)$"]' + _BB + ';);out geom;')
ALL = {"country": COUNTRY, "gov_caza": GOV_CAZA, "muni": MUNI, "coast": COAST,
       "rivers": RIVERS, "peaks": PEAKS, "ranges": RANGES}
# Rivers whose main course OSM tags as stream/other, found by name.
NAMED_WATERWAYS = ('[out:json][timeout:180];way["waterway"]["name"~"حاصباني|حاصبانی|اسطوان|أسطوان|عرقا|عرقة|الكلب|اللبن|العسل|الصليب|الجوز|Hasbani|Ostou|Ostuene|Arqa|Kalb|Laban|Assal"]' + _BB + ';out geom;')
ALL["named_waterways"] = NAMED_WATERWAYS
# Beirut sectors (ahya) are admin_level=8 inside Beirut.
SECTORS = ('[out:json][timeout:300];' + LB_AREA +
           'rel(area.lb)["boundary"="administrative"]["admin_level"="8"];out geom;')
ALL["sectors"] = SECTORS
# Extent actually rendered (wider than MAP_BBOX so wide/tall screens never run
# off the data). Only the coastline needs this wider box.
RENDER_BBOX = (32.70, 34.40, 35.05, 37.40)
COAST_WIDE = ('[out:json][timeout:180];way["natural"="coastline"]({},{},{},{});out geom;'
              .format(*RENDER_BBOX))
ALL["coast_wide"] = COAST_WIDE
# Every waterway (any name, any type) around the rivers OSM leaves broken
# (Kalb, Jawz, Hasbani); used only to bridge gaps along the real watercourse.
GAP_WATERWAYS = ('[out:json][timeout:240];('
                 'way["waterway"](33.92,35.56,34.06,35.86);'
                 'way["waterway"](34.14,35.62,34.36,35.96);'
                 'way["waterway"](33.22,35.58,33.47,35.78););out geom;')
ALL["gap_waterways"] = GAP_WATERWAYS
# Town centres, for the mohafaza capital stars
PLACES = ('[out:json][timeout:180];node["place"~"^(city|town|village|suburb)$"]'
          '(33.0,35.0,34.75,36.7);out body;')
ALL["places"] = PLACES
# Remaining rivers from Wikipedia's "List of rivers of Lebanon", searched by name
# across every waterway type.
EXTRA_RIVERS = ('[out:json][timeout:240];(way["waterway"]["name"~"سطوان|عرقا|عرقة|غدير|سينيق|صنيق|Ostou|Ostu|Estou|Arqa|Aarqa|Arka|Ghadir|Ghadeer|Sainiq|Sayniq|Siniq|Saniq"]'
                + _BB + ';rel["waterway"]["name"~"سطوان|عرقا|عرقة|غدير|سينيق|صنيق|Ostou|Ostu|Estou|Arqa|Aarqa|Arka|Ghadir|Ghadeer|Sainiq|Sayniq|Siniq|Saniq"]'
                + _BB + ';way["waterway"]["name:en"~"Ostou|Ostu|Estou|Arqa|Aarqa|Arka|Ghadir|Ghadeer|Sainiq|Sayniq|Siniq|Saniq"]' + _BB + ';);out geom;')
ALL["extra_rivers"] = EXTRA_RIVERS
# All waterways in coastal Akkar (Arqa / Ostouene basins), used to follow
# partly-named rivers downstream to the sea.
AKKAR_WATERWAYS = '[out:json][timeout:240];way["waterway"](34.45,35.93,34.68,36.30);out geom;'
ALL["akkar_waterways"] = AKKAR_WATERWAYS
# Islands and islets off the Lebanese coast
ISLANDS = ('[out:json][timeout:180];(node["place"~"^(island|islet)$"](33.0,35.0,34.75,36.1);'
           'way["place"~"^(island|islet)$"](33.0,35.0,34.75,36.1);'
           'rel["place"~"^(island|islet)$"](33.0,35.0,34.75,36.1);'
           'way["natural"="coastline"]["name"](33.0,35.0,34.75,36.1););out geom;')
ALL["islands"] = ISLANDS
# Smaller named places (hamlets, localities: monasteries, passes, quarters) for town placement
PLACES_MINOR = ('[out:json][timeout:180];node["place"~"^(hamlet|locality|neighbourhood|isolated_dwelling|quarter)$"]["name"]'
                '(33.0,35.0,34.75,36.7);out body;')
ALL["places_minor"] = PLACES_MINOR
