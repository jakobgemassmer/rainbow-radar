#!/usr/bin/env python3
# Erzeugt js/dwd-coverage.js: wo das DWD-Radarkomposit (RV) Daten hat.
# Quelle: DWD Open Data (opendata.dwd.de/weather/radar/composite/rv/, HDF5, „nodata“ = kein Radar), die letzten
# zwei Tage, ein Lauf je Stunde. Gezählt werden nur vollständige Läufe (kein Radar in how/missing_nodes), sonst
# fehlt das Gebiet eines gerade ausgefallenen Radars dauerhaft. Abgedeckt ist eine Zelle, die in mindestens SHARE
# dieser Läufe Daten hat. Datenbasis: Deutscher Wetterdienst.
# Aufruf: python3 tools/dwd-coverage.py   (braucht h5py und numpy)
import io, re, sys, tarfile, urllib.request
import h5py, numpy as np

BASE = 'https://opendata.dwd.de/weather/radar/composite/rv/'
SHARE = 0.9
MIN_RUNS = 12  # so viele vollständige Läufe mindestens
W, H, NODATA = 1100, 1200, 4294967295
names = sorted(set(re.findall(r'composite_rv_(\d{8}_\d{2})00\.tar', urllib.request.urlopen(BASE).read().decode())))
cnt, n = np.zeros((H, W), np.int32), 0
for name in names:
    raw = urllib.request.urlopen(f'{BASE}composite_rv_{name}00.tar', timeout=60).read()
    with tarfile.open(fileobj=io.BytesIO(raw)) as tf:
        m = next(m for m in tf.getmembers() if m.name.endswith('_000-hd5'))
        with h5py.File(io.BytesIO(tf.extractfile(m).read()), 'r') as f:
            missing = f['how'].attrs.get('missing_nodes', b'')
            d = f['dataset1/data1/data'][()]
    assert d.shape == (H, W), d.shape
    if missing:
        print(name, 'unvollständig, ausgelassen:', missing, file=sys.stderr)
        continue
    cnt += d != NODATA
    n += 1
    print(name, file=sys.stderr)
if n < MIN_RUNS:
    sys.exit(f'nur {n} vollständige Läufe, mindestens {MIN_RUNS} nötig')
mask = cnt >= SHARE * n

def b36(v):
    s = ''
    while True:
        v, r = divmod(v, 36)
        s = '0123456789abcdefghijklmnopqrstuvwxyz'[r] + s
        if not v:
            return s

rows = []
for y in range(H):
    r, x = [], 0
    row = mask[y]
    while x < W:
        if row[x]:
            s = x
            while x < W and row[x]:
                x += 1
            r.append(f'{b36(s)}+{b36(x - s)}')
        else:
            x += 1
    rows.append(','.join(r))
data = ';'.join(rows)
open('js/dwd-coverage.js', 'w').write(
    '// Abdeckung des DWD-Radarkomposits (RV) auf dessen Raster (DWD_GRID in js/config/sources.js), erzeugt von\n'
    f'// tools/dwd-coverage.py aus {n} vollständigen Läufen (DWD Open Data). Je Zeile (Nord -> Süd, durch „;“ getrennt) die abgedeckten\n'
    '// Strecken als „Anfang+Länge“ (Spalten, Basis 36), durch Kommas getrennt. Datenbasis: Deutscher Wetterdienst.\n'
    f"export const DWD_COVERAGE = '{data}';\n")
print('Läufe', n, 'abgedeckt', round(float(mask.mean()), 3), 'Zeichen', len(data), file=sys.stderr)
