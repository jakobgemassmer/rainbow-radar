#!/usr/bin/env python3
"""Erzeugt js/cities.js: Lage der Städte, in deren Nähe ein Tippen auf die Radarkarte einrastet (js/radar-place.js).

Quelle: GeoNames (CC BY 4.0) in der Fassung des npm-Pakets „all-the-cities“ (cities.pbf).
Aufruf:  npm pack all-the-cities && tar xzf all-the-cities-*.tgz && python3 -I tools/build-cities.py package/cities.pbf js/cities.js
"""
import base64
import struct
import sys

CLASSES = (200000, 100000, 50000, 20000)  # Größenklassen (Einwohner)
WORLD_FROM = 100000                       # außerhalb Europas erst ab hier
SCALE_LAT, SCALE_LON = 300, 180
PARTS = {"PPLX", "PPLH", "PPLQ", "PPLW"}  # Stadtteile, historische und verlassene Orte

data, pos = open(sys.argv[1], "rb").read(), 0


def varint():
    global pos
    r = shift = 0
    while True:
        b = data[pos]
        pos += 1
        r |= (b & 127) << shift
        shift += 7
        if b < 128:
            return r


def zigzag(n):
    return (n >> 1) ^ -(n & 1)


lat = lon = 0
found = []
while pos < len(data):
    end = varint()
    end += pos
    city = {}
    while pos < end:
        key = varint()
        field, wire = key >> 3, key & 7
        if wire == 0:
            v = varint()
            if field == 10:
                lon += zigzag(v)
            elif field == 11:
                lat += zigzag(v)
            else:
                city[field] = v
        else:
            n = varint()
            city[field] = data[pos:pos + n].decode()
            pos += n
    la, lo, people = lat / 1e5, lon / 1e5, city.get(9, 0)
    europe = 34 <= la <= 72 and -12 <= lo <= 45
    if city.get(7) in PARTS or people < (CLASSES[-1] if europe else WORLD_FROM):
        continue
    found.append((next(k for k, c in enumerate(CLASSES) if people >= c), la, lo))

found.sort()
packed = b"".join(struct.pack("<HH", round((la + 90) * SCALE_LAT), round((lo + 180) * SCALE_LON)) for _, la, lo in found)
count = [sum(1 for f in found if f[0] == k) for k in range(len(CLASSES))]
open(sys.argv[2], "w").write(f"""// Lage der Städte, in deren Nähe ein Tippen auf die Radarkarte einrastet (js/radar-place.js): Europa ab 20.000, sonst ab 100.000
// Einwohnern, ohne Namen (die kommen auf Deutsch von Nominatim). Quelle: GeoNames (geonames.org, CC BY 4.0), aufbereitet mit
// tools/build-cities.py. Je Stadt zwei Zahlen (16 Bit, kleines Ende zuerst): (Breite + 90) × {SCALE_LAT} und (Länge + 180) × {SCALE_LON},
// geordnet nach Größe; CITY_COUNT: so viele ab 200.000, 100.000, 50.000 und 20.000 Einwohnern.
export const CITY_SCALE = Object.freeze({{ lat: {SCALE_LAT}, lon: {SCALE_LON} }});
export const CITY_COUNT = Object.freeze({count});
export const CITY_DATA = '{base64.b64encode(packed).decode()}';
""")
print(len(found), count)
