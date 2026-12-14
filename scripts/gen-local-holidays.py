#!/usr/bin/env python3
"""Genera server/holidays-municipal.json: los festivos locales de todos los municipios de España.

Los datos son de festivos.io (CC BY 4.0, «Datos de festivos.io — CC BY 4.0 — https://festivos.io»), que los recoge
de los boletines oficiales de cada comunidad y provincia. Descarga el fichero de cada municipio y año (unos 8.100 por
año) con poca concurrencia y los guarda en una caché, así que repetirlo solo baja lo que falta. Con --refresh vuelve
a bajarlos todos (para recoger lo publicado desde la última vez).

    python3 scripts/gen-local-holidays.py 2026 2027 [--cache DIR] [--refresh]

Solo guarda los festivos de nivel local que valen para todo el municipio (no los de una pedanía o núcleo concreto).
"""

import argparse
import datetime as dt
import json
import os
import sys
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor

BASE = 'https://festivos.io/v1'
UA = 'notes-desk-holidays/1.0'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'server', 'holidays-municipal.json')


def fetch(url, path, refresh):
    """Baja un JSON con curl (el Python de macOS no trae certificados raíz) y lo guarda en la caché."""
    if not refresh and os.path.exists(path):
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    for attempt in range(5):
        r = subprocess.run(
            ['curl', '-sS', '-A', UA, '-H', 'Accept: application/json', '--max-time', '30', '-o', path + '.tmp', '-w', '%{http_code}', url],
            capture_output=True, text=True,
        )
        code = r.stdout.strip()
        if code == '404':
            return None
        if r.returncode == 0 and code == '200':
            os.replace(path + '.tmp', path)
            with open(path, encoding='utf-8') as f:
                return json.load(f)
        time.sleep(2 ** attempt)
    raise RuntimeError(f'No se pudo bajar {url}')


def name_of(h):
    n = h.get('name') or {}
    return (n.get('es') or next(iter(n.values()), None) or 'Fiesta local').strip()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('years', nargs='+', type=int)
    ap.add_argument('--cache', default=os.path.join(ROOT, 'data', 'festivos-io-cache'))
    ap.add_argument('--refresh', action='store_true')
    ap.add_argument('--workers', type=int, default=4)
    args = ap.parse_args()

    ref = fetch(f'{BASE}/ref/municipios.json', os.path.join(args.cache, 'municipios.json'), args.refresh)
    munis = ref['municipalities']
    out = {
        'source': 'Datos de festivos.io — CC BY 4.0 — https://festivos.io',
        'generated': dt.date.today().isoformat(),
        'years': args.years,
        # ine → [nombre, comunidad (código ISO sin «ES-»), provincia]
        'municipalities': {m['ine']: [m['name'], m['ccaa_iso'].removeprefix('ES-'), m['province_name']] for m in munis},
        # año → ine → [[MM-DD, nombre], …]
        'holidays': {},
        # año → comunidades cuyas fiestas locales aún no están publicadas
        'pending': {},
    }

    for year in args.years:
        done = 0
        per_year = {}
        pending = set()

        def one(m):
            path = os.path.join(args.cache, str(year), f"{m['ine']}.json")
            return m, fetch(f"{BASE}/{year}/municipio/{m['ine']}.json", path, args.refresh)

        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            for m, data in pool.map(one, munis):
                done += 1
                if done % 500 == 0:
                    print(f'{year}: {done}/{len(munis)}', file=sys.stderr, flush=True)
                if not data:
                    continue
                if data.get('local_status') == 'pending':
                    pending.add(m['ccaa_iso'].removeprefix('ES-'))
                local = sorted(
                    {(h['date'][5:], name_of(h)) for h in data.get('holidays', []) if h.get('level') == 'local' and not h.get('localities')}
                )
                if local:
                    per_year[m['ine']] = [list(x) for x in local]
        out['holidays'][str(year)] = per_year
        out['pending'][str(year)] = sorted(pending)
        print(f'{year}: {len(per_year)} municipios con festivos locales; pendientes: {sorted(pending)}', file=sys.stderr)

    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
    print(f'Escrito {OUT} ({os.path.getsize(OUT) // 1024} KB)', file=sys.stderr)


if __name__ == '__main__':
    main()
