#!/usr/bin/env python3
"""Entrena el modelo de "Especial NBA" (sección del Selector) y lo guarda para la página.

Tapones, robos, robos + tapones y tiros libres (intentados y anotados): con lo que se
sabía antes de cada partido, la probabilidad de que un jugador pase una línea. Son
eventos raros y agrupados (muchos ceros), donde una media y un desvío no alcanzan.

Usa data/historico/nba (temporadas terminadas) y escribe los árboles en
docs/data/modelo/especial-nba-arboles.json; los evalúa docs/js/analysis/especial-nba.js.
Se corre a mano, una vez por temporada (pip install numpy lightgbm):

    python3 scripts/historico/especial-nba-entrenar.py 2026   # última temporada que entra

Las variables tienen que ser las mismas, y en el mismo orden, que features() y
playerState() de especial-nba.js.
"""
import collections
import json
import sys

import lightgbm as lgb
import numpy as np

LAST = int(sys.argv[1]) if len(sys.argv) > 1 else 2026
FIRST = 2015
# Columnas de cada jugador en data/historico/nba, desde los minutos.
STATS = {'fta': [14], 'ftm': [10], 'blk': [6], 'stl': [5], 'sb': [5, 6]}
KS = list(STATS)
W = np.zeros((15, len(KS)))
for j, k in enumerate(KS):
    W[STATS[k], j] = 1
PARAMS = dict(objective='binary', learning_rate=0.05, num_leaves=24, min_data_in_leaf=1200, feature_fraction=0.6,
              bagging_fraction=0.6, bagging_freq=1, lambda_l2=30, verbose=-1, num_threads=4, seed=1, deterministic=True)


def records():
    hist, starts, allow = (collections.defaultdict(list) for _ in range(3))
    last = {}
    for y in range(FIRST - 2, LAST + 1):
        for g in sorted(json.load(open(f'data/historico/nba/{y}.json'))['games'], key=lambda g: g['t']):
            totals = []
            for s in (0, 1):
                me, opp = (g['h'][0], g['a'][0]) if s == 0 else (g['a'][0], g['h'][0])
                box = np.array([p[3:] for p in g['p'][s] if p[3]], float)
                if len(box):
                    totals.append((opp, box.sum(0) @ W / max(1, box[:, 0].sum()) * 240))
                oa = np.mean(allow[opp][-25:], 0) if len(allow[opp]) >= 5 else np.full(len(KS), np.nan)
                rest = min(8, (g['t'] - last.get(me, g['t'] - 6e5)) / 86400)
                for p in g['p'][s]:
                    if not p[3]:
                        continue
                    h, st, b = hist[p[0]], starts[p[0]], np.array(p[3:], float)
                    if len(h) >= 8 and y >= FIRST:
                        H = np.array(h[-80:])
                        V, mn, n = H @ W, H[:, 0], len(H)
                        rate = lambda d: ((w := d ** np.arange(n)[::-1])[:, None] * V).sum(0) / max(1, (w * mn).sum())
                        c = [.5 * mn[-5:].mean() + .5 * mn[-15:].mean(), mn[-3:].mean(), mn[-10:].mean(), mn[-1], mn[-10:].std(), st[-1], s == 0, rest, n,
                             *(H[-15:, i].mean() for i in (12, 13, 2, 3, 14)), sum(st[-5:]) / 5]
                        yield b @ W, V[-10:].mean(0), V[-25:].mean(0), rate(.98), rate(.93), (V[-15:] == 0).mean(0), (V == 0).mean(0), (V <= 1).mean(0), oa, np.array(c, float)
                    h.append(b)
                    st.append(p[2] or 0)
            for opp, v in totals:
                allow[opp].append(v)
            last[g['h'][0]] = last[g['a'][0]] = g['t']


def train(cols, j):
    y, m10, m25, rl, rw, z15, za, l1, oa = (c[:, j] for c in cols[:9])
    C = cols[9]
    e = (.5 * rw + .5 * rl) * C[:, 0]
    ok, base = C[:, 2] >= 10, np.floor(e) + .5
    I, L = [], []
    for d in (-1, 0, 1):  # la línea más cercana a lo esperado y sus vecinas
        ln = base + d
        i = np.where(ok & (ln >= .5))[0]
        I.append(i)
        L.append(ln[i])
    i, ln = np.concatenate(I), np.concatenate(L)
    X = np.column_stack([ln, e[i], e[i] - ln, m10[i] - ln, m25[i] - ln, rl[i] * 36, rw[i] * 36, z15[i], za[i], l1[i], oa[i], C[i]])
    return lgb.train(PARAMS, lgb.Dataset(X, (y[i] > ln).astype(float)), 130)


def compact(model):
    """Cada árbol: f variable, u umbral, d tipo de decisión, l y r hijos (negativo = hoja), v hojas."""
    out = []
    for block in model.model_to_string().split('\nTree=')[1:]:
        t = dict(x.split('=', 1) for x in block.split('\n\n')[0].split('\n')[1:] if '=' in x)
        ints, floats = (lambda k: [int(x) for x in t[k].split()]), (lambda k, n: [float(f'%.{n}g' % float(x)) for x in t[k].split()])
        out.append(dict(f=ints('split_feature'), u=floats('threshold', 9), d=ints('decision_type'), l=ints('left_child'), r=ints('right_child'), v=floats('leaf_value', 6)))
    return out


if __name__ == '__main__':
    recs = list(records())
    cols = [np.array([r[i] for r in recs], float) for i in range(10)]
    print(len(recs), 'registros de jugador', flush=True)
    models = {k: compact(train(cols, j)) for j, k in enumerate(KS)}
    with open('docs/data/modelo/especial-nba-arboles.json', 'w') as f:
        json.dump(dict(v=1, temporadas=[FIRST, LAST], modelos=models), f, separators=(',', ':'))
    print('guardado', {k: len(m) for k, m in models.items()})
