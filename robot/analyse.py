"""Mario Fotball – videorobot: ren logikk (ingen video, ingen nett), så den kan testes.

Sporene kommer fra YOLO + ByteTrack: for hvert analysert bilde en liste med
(spor_id, x1, y1, x2, y2, drakt) der drakt er draktfargen (Lab, 3 tall).
Kameraet (Spiideo) følger ballen, så midten av bildet er omtrent der ballen er
når ballen selv ikke blir funnet.
"""
from __future__ import annotations
import math
import numpy as np


# ---------- lag: to grupper draktfarger (enkel k-means, uten ekstra pakker) ----------
def kmeans2(x: np.ndarray, runder: int = 25, seed: int = 1) -> tuple[np.ndarray, np.ndarray]:
    """Deler draktfargene i to lag. Gir (sentre[2,d], merkelapp[n])."""
    x = np.asarray(x, dtype=float)
    if len(x) < 2:
        return np.vstack([x[:1], x[:1]]) if len(x) else np.zeros((2, 3)), np.zeros(len(x), dtype=int)
    rng = np.random.default_rng(seed)
    # start: ett tilfeldig punkt, og punktet lengst unna det (k-means++ for k=2)
    c0 = x[rng.integers(len(x))]
    c1 = x[np.argmax(((x - c0) ** 2).sum(1))]
    c = np.vstack([c0, c1])
    lab = np.zeros(len(x), dtype=int)
    for _ in range(runder):
        d = ((x[:, None, :] - c[None]) ** 2).sum(2)
        ny = d.argmin(1)
        for k in (0, 1):
            if (ny == k).any():
                c[k] = np.median(x[ny == k], axis=0)  # median tåler dommer/keeper bedre
        if (ny == lab).all():
            break
        lab = ny
    return c, lab


def lag_for(drakt, sentre) -> int:
    d = ((np.asarray(sentre) - np.asarray(drakt)) ** 2).sum(1)
    return int(d.argmin())


# ---------- spor ----------
def bygg_spor(bilder):
    """bilder: liste av dict(t, dets=[(id, x1, y1, x2, y2, drakt)]) → {id: [(i, t, boks, drakt)]}"""
    spor: dict[int, list] = {}
    for i, b in enumerate(bilder):
        for d in b['dets']:
            tid = d[0]
            if tid is None:
                continue
            spor.setdefault(int(tid), []).append((i, b['t'], tuple(d[1:5]), tuple(d[5])))
    return spor


def iou(a, b) -> float:
    x1, y1, x2, y2 = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    ua = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / ua if ua > 0 else 0.0


def finn_ankerspor(bilder, t: float, boks, maks_dt: float = 1.0):
    """Sporet som passer best med boksen Mario trykket på (ved tid t)."""
    beste, best_iou = None, 0.15
    for b in bilder:
        if abs(b['t'] - t) > maks_dt:
            continue
        for d in b['dets']:
            if d[0] is None:
                continue
            v = iou(d[1:5], boks)
            if v > best_iou:
                beste, best_iou = int(d[0]), v
    return beste


def _midt(boks):
    return ((boks[0] + boks[2]) / 2, (boks[1] + boks[3]) / 2)


def _hoyde(boks):
    return max(1.0, boks[3] - boks[1])


def kjede(spor, ankre, lag_sentre, mario_lag, maks_gap: float = 4.0, maks_farge: float = 30.0):
    """Følger Mario gjennom kampen ved å lenke sammen spor.

    ByteTrack mister spilleren når han blir skjult eller kameraet svinger. Da leter vi etter et nytt
    spor som starter like etter (≤ maks_gap s), i samme lag, nær der han forsvant, og med lik draktfarge.
    Gir et sett med spor-ID-er som er Mario.
    """
    if not ankre:
        return set()
    farge = np.mean([np.mean([p[3] for p in spor[a]], axis=0) for a in ankre if a in spor], axis=0)
    info = {}
    for tid, pts in spor.items():
        f = np.mean([p[3] for p in pts], axis=0)
        info[tid] = dict(start=pts[0], slutt=pts[-1], farge=f, lag=lag_for(f, lag_sentre), n=len(pts))
    valgt = set(a for a in ankre if a in spor)
    brukte_bilder = set()
    for a in valgt:
        brukte_bilder |= {p[0] for p in spor[a]}

    def passer(fra, til, fremover: bool):
        """Hvor godt spor `til` fortsetter (fremover) eller går foran (bakover) spor `fra`. Lavere er bedre."""
        a = info[fra]['slutt'] if fremover else info[fra]['start']
        b = info[til]['start'] if fremover else info[til]['slutt']
        dt = (b[1] - a[1]) if fremover else (a[1] - b[1])
        if dt <= 0 or dt > maks_gap:
            return None
        if info[til]['lag'] != mario_lag:
            return None
        if any(p[0] in brukte_bilder for p in spor[til]):
            return None
        h = (_hoyde(a[2]) + _hoyde(b[2])) / 2
        (ax, ay), (bx, by) = _midt(a[2]), _midt(b[2])
        avst = math.hypot(ax - bx, ay - by) / h          # i spillerhøyder
        if avst > 3 + 2.5 * dt:                           # kameraet kan svinge litt
            return None
        fd = float(np.sqrt(((info[til]['farge'] - farge) ** 2).sum()))
        if fd > maks_farge:
            return None
        return avst + dt * 0.5 + fd / 10

    endret = True
    while endret:
        endret = False
        for fremover in (True, False):
            # finn kjedens ender
            ender = sorted(valgt, key=lambda s: info[s]['slutt'][1] if fremover else -info[s]['start'][1])
            for ende in ender:
                kandidater = []
                for tid in spor:
                    if tid in valgt:
                        continue
                    s = passer(ende, tid, fremover)
                    if s is not None:
                        kandidater.append((s, tid))
                if not kandidater:
                    continue
                kandidater.sort()
                _, beste = kandidater[0]
                # ikke la to ender ta samme spor i samme runde
                valgt.add(beste)
                brukte_bilder |= {p[0] for p in spor[beste]}
                endret = True
    return valgt


def mario_per_bilde(spor, valgt):
    """{bilde_indeks: boks} for bildene der Mario er funnet."""
    ut = {}
    for tid in valgt:
        for (i, t, boks, _f) in spor.get(tid, []):
            if i not in ut or _hoyde(boks) > _hoyde(ut[i]):
                ut[i] = boks
    return ut


# ---------- øyeblikk der Mario er nær ballen ----------
def ballposisjon(bilde, bredde: int, hoyde: int):
    """Ballen hvis den er funnet, ellers midten av bildet (kameraet følger ballen)."""
    if bilde.get('ball'):
        x1, y1, x2, y2 = bilde['ball']
        return ((x1 + x2) / 2, (y1 + y2) / 2), True
    return (bredde / 2, hoyde * 0.55), False


def finn_oyeblikk(bilder, mario, bredde: int, hoyde: int, maks: int = 10, naer: float = 2.2,
                  min_varighet: float = 0.9, maks_pause: float = 2.0, min_avstand_s: float = 25.0):
    """Perioder der Mario er nær ballen. Gir de beste, spredt utover kampen, sortert på tid."""
    naere = []
    for i, b in enumerate(bilder):
        if i not in mario:
            continue
        boks = mario[i]
        (bx, by), ekte = ballposisjon(b, bredde, hoyde)
        mx, my = _midt(boks)
        # med ekte ball: avstand fra føttene; uten: avstand fra midten av bildet (grovere)
        fot_y = boks[3]
        d = math.hypot(mx - bx, (fot_y if ekte else my) - by) / _hoyde(boks)
        if d <= (naer if ekte else naer * 1.2):
            naere.append((b['t'], d, ekte))
    perioder = []
    for t, d, ekte in naere:
        if perioder and t - perioder[-1]['slutt'] <= maks_pause:
            p = perioder[-1]
            p['slutt'] = t
            p['d'].append(d)
            p['ekte'] += int(ekte)
        else:
            perioder.append(dict(start=t, slutt=t, d=[d], ekte=int(ekte)))
    ut = []
    for p in perioder:
        varighet = p['slutt'] - p['start']
        if varighet < min_varighet:
            continue
        poeng = min(varighet, 8) + 2.0 / (0.5 + min(p['d'])) + (1.0 if p['ekte'] else 0)
        ut.append(dict(start=round(p['start'], 2), slutt=round(p['slutt'], 2), midt=round((p['start'] + p['slutt']) / 2, 2),
                       varighet=round(varighet, 1), naermest=round(min(p['d']), 2), ball_sett=bool(p['ekte']), poeng=round(poeng, 2)))
    ut.sort(key=lambda o: -o['poeng'])
    valgte = []
    for o in ut:
        if all(abs(o['midt'] - v['midt']) >= min_avstand_s for v in valgte):
            valgte.append(o)
        if len(valgte) >= maks:
            break
    return sorted(valgte, key=lambda o: o['midt']), len(ut)


def tall(bilder, mario, fps_analyse: float):
    """Enkle tall for rapporten."""
    n = len(bilder)
    funnet = len(mario)
    return dict(
        analyserte_bilder=n,
        minutter_video=round(n / fps_analyse / 60, 1) if fps_analyse else None,
        minutter_fulgt=round(funnet / fps_analyse / 60, 1) if fps_analyse else None,
        andel_fulgt=round(funnet / n, 3) if n else 0,
    )


def tidskode(sek: float) -> str:
    sek = max(0, int(round(sek)))
    return f'{sek // 3600}:{sek // 60 % 60:02d}:{sek % 60:02d}' if sek >= 3600 else f'{sek // 60}:{sek % 60:02d}'
