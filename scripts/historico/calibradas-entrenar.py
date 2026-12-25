#!/usr/bin/env python3
"""Entrena los árboles de "Calibradas NBA" (sección del Selector) y los guarda para la página.

Primero los minutos de cada jugador y después, con esos minutos, la probabilidad de pasar
una línea de tapones, robos, robos + tapones, pérdidas y tiros libres (intentados y
anotados). Las variables las arma el mismo código de la página
(docs/js/analysis/calibradas.js). Se corre a mano, una vez por temporada
(pip install numpy scipy lightgbm):

    node scripts/historico/calibradas.mjs --matriz /tmp/cal
    python3 scripts/historico/calibradas-entrenar.py /tmp/cal 2026   # última temporada que entra

Escribe docs/data/modelo/calibradas-arboles.json.
"""
import json
import sys
from concurrent.futures import ProcessPoolExecutor

import lightgbm as lgb
import numpy as np

DIR, LAST = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 2026
OUT = sys.argv[3] if len(sys.argv) > 3 else 'docs/data/modelo/calibradas-arboles.json'
FIRST = 2015
info = json.load(open(f'{DIR}/columnas.json'))
meta = np.fromfile(f'{DIR}/meta.f64').reshape(info['rows'], len(info['meta']))
data = np.memmap(f'{DIR}/x.f32', np.float32, 'r', shape=(info['rows'], info['width']))
Y = meta[:, 0].astype(int)
nm, nc, np_ = len(info['min']), len(info['comunes']), len(info['propias'])
REAL = np.asarray(data[:, -15:])
COL = {c: i for i, c in enumerate(info['columnas'])}
STATS = {'blk': ['blk'], 'stl': ['stl'], 'sb': ['stl', 'blk'], 'tov': ['tov'], 'fta': ['fta'], 'ftm': ['ftm']}
FINE = {'pts': ['pts'], 'reb': ['reb'], 'ast': ['ast'], 'ra': ['reb', 'ast'], 'pr': ['pts', 'reb'], 'pa': ['pts', 'ast'], 'pra': ['pts', 'reb', 'ast']}
COMMON = dict(bagging_freq=1, lambda_l2=20, verbose=-1, num_threads=1, seed=1, deterministic=True, force_row_wise=True)
P_MIN = dict(COMMON, objective='regression', learning_rate=.08, num_leaves=24, min_data_in_leaf=600, feature_fraction=.6, bagging_fraction=.7)
P_STAT = dict(COMMON, objective='binary', learning_rate=.08, num_leaves=24, min_data_in_leaf=800, feature_fraction=.5, bagging_fraction=.7)
TREES = 160


def compact(model):
    """Cada árbol como listas: variable, umbral, tipo de decisión, hijos y valor de las hojas."""
    out = []
    for t in model.dump_model()['tree_info']:
        f, u, d, l, r, v = [], [], [], [], [], []

        def walk(n):
            if 'leaf_value' in n:
                v.append(float(f"{n['leaf_value']:.5g}"))
                return -len(v)
            i = len(f)
            f.append(n['split_feature'])
            u.append(float(f"{n['threshold']:.7g}"))
            d.append((2 if n['default_left'] else 0) | {'None': 0, 'Zero': 4, 'NaN': 8}[n['missing_type']])
            l.append(0)
            r.append(0)
            l[i] = walk(n['left_child'])
            r[i] = walk(n['right_child'])
            return i

        walk(t['tree_structure'])
        out.append(dict(f=f, u=u, d=d, l=l, r=r, v=v))
    return out


def minutes(task):
    """Minutos esperados: para entrenar los mercados, cada temporada con un modelo que no la vio."""
    fold, last = task
    ok = data[:, 0] >= 8
    seasons = Y - FIRST + 2
    if fold is None:
        train, test = (Y <= last) & ok, Y == last + 1
    else:
        train, test = (Y <= last) & ok & (seasons % 4 != fold), (Y <= last) & (seasons % 4 == fold)
    m = lgb.train(P_MIN, lgb.Dataset(np.asarray(data[train][:, :nm]), REAL[train, COL['min']]), TREES)
    test = np.where(test)[0]
    return test, m.predict(np.asarray(data[test][:, :nm])) if len(test) else np.zeros(0), compact(m) if fold is None else None


def matrix(stat, i, mhat, line):
    j = info['mercados'].index(stat)
    own = np.array(data[i, nm + nc + j * np_: nm + nc + (j + 1) * np_])
    own[:, 0] *= mhat  # lo esperado: ritmo por minuto x minutos
    own[:, info['propias'].index('mhat')] = mhat
    return np.column_stack([line, own[:, 0] - line, own, data[i, nm: nm + nc]]).astype(np.float32)


def stat_model(task):
    stat, mhat, last = task
    j = info['mercados'].index(stat)
    y = REAL[:, [COL[c] for c in STATS[stat]]].sum(1)
    e = np.asarray(data[:, nm + nc + j * np_]) * mhat
    ok = (Y >= FIRST) & (Y <= last) & (mhat >= 6)
    X, L = [], []
    for d in (-1, 0, 1):  # la línea más cercana a lo esperado y sus vecinas
        line = np.maximum(.5, np.floor(e) + .5) + d
        i = np.where(ok & (line >= .5))[0]
        X.append(matrix(stat, i, mhat[i], line[i]))
        L.append(y[i] > line[i])
    # Con una línea más alta no puede ser más probable pasarla.
    mono = [-1, 1] + [0] * (X[0].shape[1] - 2)
    m = lgb.train(dict(P_STAT, monotone_constraints=mono), lgb.Dataset(np.concatenate(X), np.concatenate(L).astype(float)), TREES)
    test = np.where((Y == last + 1) & (mhat >= 14))[0]
    text = ''
    if len(test):
        line = np.floor(e[test]) + .5
        p = np.clip(m.predict(matrix(stat, test, mhat[test], line)), .001, .999)
        w = y[test] > line
        q, g = np.maximum(p, 1 - p), np.where(p > .5, w, ~w)
        text = f'{stat} en {last + 1}: error {-np.mean(np.where(w, np.log(p), np.log(1 - p))):.4f} · ' + ' · '.join(
            f'dice {100 * q[k].mean():.1f} pasa {100 * g[k].mean():.1f} ({k.sum()})' for a, b in ((.6, .65), (.65, .7), (.7, .75), (.75, .85)) if (k := (q >= a) & (q < b)).sum() > 50)
    return stat, compact(m), text


def variance(mhat, last):
    """Varianza de cada estadística según su media (a·m + b·m²), para leer las cuotas de la casa."""
    out = {}
    ok = (Y > last - 5) & (Y <= last) & (mhat >= 14)
    for s, cols in FINE.items():
        y = REAL[ok][:, [COL[c] for c in cols]].sum(1)
        # Lo esperado de cada jugador: su media de la temporada por minuto.
        key = meta[ok][:, 2] * 10 + Y[ok] % 10
        _, inv = np.unique(key, return_inverse=True)
        rate = np.bincount(inv, y) / np.maximum(1, np.bincount(inv, mhat[ok]))
        e = rate[inv] * mhat[ok]
        edges = np.quantile(e, np.linspace(0, 1, 25))
        b = np.digitize(e, edges[1:-1])
        mu = np.array([y[b == i].mean() for i in range(24)])
        v = np.array([((y[b == i] - e[b == i]) ** 2).mean() for i in range(24)])
        out[s] = [round(float(x), 4) for x in np.linalg.lstsq(np.column_stack([mu, mu ** 2]), v, rcond=None)[0]]
    return out


if __name__ == '__main__':
    mhat = np.full(len(Y), np.nan, np.float32)
    trees = None
    with ProcessPoolExecutor(4) as pool:
        for i, p, t in pool.map(minutes, [(None, LAST), (0, LAST), (1, LAST), (2, LAST), (3, LAST)]):
            mhat[i] = p
            trees = t or trees
        k = (Y == LAST + 1) & (data[:, 0] >= 15)
        if k.any():
            print(f'minutos en {LAST + 1}: error {np.sqrt(np.mean((mhat[k] - REAL[k, 0]) ** 2)):.2f} (con sus minutos habituales, {np.sqrt(np.mean((data[k, 0] - REAL[k, 0]) ** 2)):.2f})')
        models = {}
        for stat, t, text in pool.map(stat_model, [(s, mhat, LAST) for s in STATS]):
            models[stat] = t
            print(text)
    out = dict(v=1, temporadas=[FIRST, LAST], min=trees, modelos=models, var=variance(mhat, LAST))
    json.dump(out, open(OUT, 'w'), separators=(',', ':'))
    print('varianza', out['var'])
