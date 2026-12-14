#!/usr/bin/env python3
"""
Genera server/holidays-data.json: festivos nacionales y regionales (comunidad, estado o provincia) de los países
que usa Notes Desk (Iberia y LATAM, más Brasil y EE. UU.), con la librería `holidays`.

Solo se usa al desarrollar: la app lee el JSON y no necesita Python. Para regenerarlo (por ejemplo, para añadir
años o cuando el BOE publique los traslados de un año nuevo):

    python3 -m venv /tmp/hvenv && /tmp/hvenv/bin/pip install holidays
    /tmp/hvenv/bin/python scripts/gen-holidays.py 2026 2028

Los festivos locales (de cada ciudad) no están en la librería: van en server/holidays-local.js.
"""
import json
import os
import sys

import holidays

FIRST, LAST = (int(sys.argv[1]), int(sys.argv[2])) if len(sys.argv) > 2 else (2026, 2028)
YEARS = list(range(FIRST, LAST + 1))
COUNTRIES = ['ES', 'PT', 'AD', 'MX', 'CO', 'PE', 'CL', 'AR', 'PA', 'EC', 'CR', 'GT', 'DO', 'UY', 'PY', 'BO', 'SV',
             'HN', 'NI', 'VE', 'BR', 'US']

# Nombres en castellano de las comunidades autónomas (la librería da varios alias por código).
ES_REGIONS = {
    'AN': 'Andalucía', 'AR': 'Aragón', 'AS': 'Asturias', 'CB': 'Cantabria', 'CE': 'Ceuta', 'CL': 'Castilla y León',
    'CM': 'Castilla-La Mancha', 'CN': 'Canarias', 'CT': 'Cataluña', 'EX': 'Extremadura', 'GA': 'Galicia',
    'IB': 'Islas Baleares', 'MC': 'Región de Murcia', 'MD': 'Comunidad de Madrid', 'ML': 'Melilla', 'NC': 'Navarra',
    'PV': 'País Vasco', 'RI': 'La Rioja', 'VC': 'Comunidad Valenciana',
}


def language(cc):
    langs = holidays.country_holidays(cc).supported_languages
    for pref in ('es', 'pt_PT' if cc == 'PT' else None, 'pt_BR' if cc == 'BR' else None, 'ca' if cc == 'AD' else None):
        if pref and pref in langs:
            return pref
    return None


def days(cc, subdiv=None):
    h = holidays.country_holidays(cc, subdiv=subdiv, years=YEARS, language=language(cc))
    # Si coinciden dos festivos el mismo día, la librería los junta con «; »: nos quedamos con los dos nombres.
    return sorted([d.isoformat(), name] for d, name in h.items())


def region_names(cc):
    if cc == 'ES':
        return ES_REGIONS
    names = {}
    for alias, code in (getattr(holidays.country_holidays(cc), 'subdivisions_aliases', None) or {}).items():
        names.setdefault(code, alias)
    return names


out = {'source': f'python-holidays {holidays.__version__}', 'years': [FIRST, LAST], 'countries': {}}
for cc in COUNTRIES:
    national = days(cc)
    nat_set = {tuple(x) for x in national}
    names = region_names(cc)
    regions = {}
    for sub in holidays.country_holidays(cc).subdivisions:
        if cc == 'ES' and sub not in ES_REGIONS:
            continue  # «Barcelona» es una ciudad: los locales van en holidays-local.js
        full = days(cc, sub)
        full_set = {tuple(x) for x in full}
        # Solo la diferencia con el nacional: lo que la región añade y lo que no celebra (o traslada).
        regions[sub] = {
            'name': names.get(sub, sub),
            'add': sorted(list(x) for x in full_set - nat_set),
            'drop': sorted(x[0] for x in nat_set - full_set),
        }
    out['countries'][cc] = {'national': national, 'regions': regions}

target = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'server', 'holidays-data.json')
with open(target, 'w', encoding='utf-8') as fh:
    json.dump(out, fh, ensure_ascii=False, separators=(',', ':'))
    fh.write('\n')
print(f'{target}: {sum(len(c["regions"]) for c in out["countries"].values())} regiones, años {FIRST}-{LAST}')
