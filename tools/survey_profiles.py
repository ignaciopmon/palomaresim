#!/usr/bin/env python3
"""Perfiles de calle a partir de las fichas del censo (public/data/survey/<zona>.json).

  survey_profiles.py <zona.json> [salida.json]

Cada edificio con ficha se asigna a la vía con nombre más cercana a su planta (< 35 m, la misma regla que usa
src/facades.js), y por calle se cuentan los valores vistos de cada campo: { "<vía>": { n, wall: [[color, peso]], …,
garage: prob, fence: { type: [[…]], color, baseColor, h, gate, gateColor, hedge: prob }, uniform } }. Además un
perfil de zona '*' con toda la zona y su bbox. Las vallas salen de `fence` de los edificios y del apartado `parcels`.
Sin salida, escribe los perfiles dentro del propio archivo (clave "profiles").
"""
import json, math, os, sys
from collections import Counter, defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIELDS = ['wall', 'wall2', 'wallMat', 'plinth', 'plinthMat', 'plinthH', 'trim', 'floors', 'door', 'doorColor', 'garageColor',
          'windows', 'shutters', 'shutterColor', 'grilles', 'balcony', 'roofEdge']
FFIELDS = ['type', 'color', 'baseColor', 'h', 'gate', 'gateColor']


def segdist(x, z, a, c):
    dx, dz = c[0] - a[0], c[1] - a[1]; l2 = dx * dx + dz * dz or 1e-9
    t = max(0, min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2))
    return math.hypot(x - a[0] - dx * t, z - a[1] - dz * t)


def main(src, dst=None):
    town = json.load(open(os.path.join(ROOT, 'public/data/town.json')))
    S = json.load(open(src))
    G = 40; grid = defaultdict(list)
    for r in town['roads']:
        if not r.get('n') or any(k in (r.get('k') or '') for k in ('footway', 'path', 'cycleway', 'steps', 'track')): continue
        for a, c in zip(r['p'], r['p'][1:]):
            for i in range(int(min(a[0], c[0]) // G), int(max(a[0], c[0]) // G) + 1):
                for j in range(int(min(a[1], c[1]) // G), int(max(a[1], c[1]) // G) + 1):
                    grid[(i, j)].append((a, c, r['n']))

    def street(P):
        cx = sum(q[0] for q in P) / len(P); cz = sum(q[1] for q in P) / len(P); best, bd = None, 35
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                for a, c, n in grid.get((int(cx // G) + i, int(cz // G) + j), []):
                    d = segdist(cx, cz, a, c)
                    if d < bd: bd, best = d, n
        return best, cx, cz

    B = {b['id']: b for b in town['buildings']}; Par = {p['id']: p['p'] for p in town['parcels']}
    acc = defaultdict(lambda: {'n': 0, 'f': defaultdict(Counter), 'gar': [0, 0], 'fence': defaultdict(Counter), 'hedge': [0, 0], 'walls': Counter(), 'pset': Counter(), 'fset': Counter()})
    xs, zs = [], []

    def add_fence(A, fe):
        if not isinstance(fe, dict) or not fe.get('type'): return
        A['fset'][json.dumps({k: fe[k] for k in FFIELDS + ['hedge'] if k in fe}, sort_keys=True)] += 1
        for k in FFIELDS:
            if k in fe and fe[k] is not None: A['fence'][k][json.dumps(fe[k])] += 1
        if 'hedge' in fe: A['hedge'][0] += bool(fe['hedge']); A['hedge'][1] += 1

    for id, F in S.get('buildings', {}).items():
        b = B.get(id)
        if not b or F.get('missing') or F.get('synth'): continue
        st, cx, cz = street(b['parts'][0]['p']); xs.append(cx); zs.append(cz)
        if (F.get('shop') or F.get('shopKind')): continue          # los locales no hacen perfil de vivienda
        for key in (st, '*'):
            if key is None: continue
            A = acc[key]; A['n'] += 1
            for f in FIELDS:
                if f in F: A['f'][f][json.dumps(F[f])] += max(1, F.get('conf', 1))
            if isinstance(F.get('garage'), bool): A['gar'][0] += F['garage']; A['gar'][1] += 1
            if 'wall' in F: A['walls'][json.dumps([F.get('wall'), F.get('trim'), F.get('plinth')])] += 1
            if 'plinth' in F: A['pset'][json.dumps([F['plinth'], F.get('plinthMat'), F.get('plinthH')])] += 1
            add_fence(A, F.get('fence'))
    for pid, PF in (S.get('parcels') or {}).items():
        P = Par.get(pid)
        if not P or not isinstance(PF, dict): continue
        st, cx, cz = street(P)
        for key in (st, '*'):
            if key: add_fence(acc[key], PF.get('fence'))
    out = {}
    for key, A in acc.items():
        if A['n'] < 2 and key != '*': continue
        pr = {'n': A['n']}
        for f, C in A['f'].items(): pr[f] = [[json.loads(v), w] for v, w in C.most_common(8)]
        if A['gar'][1]: pr['garage'] = round(A['gar'][0] / A['gar'][1], 2)
        if A['fence']:
            pr['fence'] = {k: [[json.loads(v), w] for v, w in C.most_common(6)] for k, C in A['fence'].items()}
            if A['hedge'][1]: pr['fence']['hedge'] = round(A['hedge'][0] / A['hedge'][1], 2)
        # combinaciones vistas juntas (el juego sortea de aquí para no mezclar zócalo de azulejo con color de ladrillo, etc.)
        if A['pset']: pr['plinthSet'] = [[json.loads(v), w] for v, w in A['pset'].most_common(8)]
        if A['fset']: pr['fenceSet'] = [[json.loads(v), w] for v, w in A['fset'].most_common(8)]
        top = A['walls'].most_common(1)
        pr['uniform'] = bool(A['n'] >= 4 and top and top[0][1] / A['n'] >= 0.8)
        if key == '*': pr['bbox'] = [round(min(xs) - 20), round(min(zs) - 20), round(max(xs) + 20), round(max(zs) + 20)]
        pr['note'] = 'calculado de %d fichas' % A['n']
        out[key] = pr
    if dst:
        json.dump({'version': 1, 'profiles': out}, open(dst, 'w'), ensure_ascii=False, indent=1)
    else:
        S['profiles'] = out; json.dump(S, open(src, 'w'), ensure_ascii=False, indent=1)
    print(len(out), 'perfiles;', sum(1 for p in out.values() if p['uniform']), 'uniformes')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None)
