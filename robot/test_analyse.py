"""Tester for videorobotens logikk – kjør: python robot/test_analyse.py (trenger bare numpy)."""
import numpy as np
from analyse import kmeans2, lag_for, bygg_spor, kjede, finn_ankerspor, mario_per_bilde, finn_oyeblikk, tall, tidskode, iou

ROD, BLA, ROD2 = (55, 60, 40), (45, -5, -45), (57, 58, 42)   # draktfarger (Lab)
FPS = 3


def lag_bilder():
    """60 s video, 3 bilder/s. Mario (rød) blir borte to ganger og får nye spor-ID-er (1 → 5 → 9).
    Lagkamerat (rød, id 2) og motstander (blå, id 3) er i nærheten."""
    bilder = []
    for i in range(60 * FPS):
        t = i / FPS
        dets = []
        mx = 300 + i * 4
        if t < 20:
            dets.append((1, mx, 400, mx + 40, 500, ROD))
        elif 21 <= t < 40:
            dets.append((5, mx + 10, 405, mx + 50, 505, ROD2))
        elif 42 <= t:
            dets.append((9, mx, 395, mx + 40, 495, ROD))
        dets.append((2, 900, 300, 940, 400, ROD))               # lagkamerat langt unna
        if 19 <= t < 23:
            dets.append((3, mx + 30, 400, mx + 70, 500, BLA))   # motstander der Mario forsvant
        if 39 <= t < 45:
            dets.append((7, mx + 20, 400, mx + 60, 500, BLA))
        ball = (mx + 30, 490, mx + 40, 500) if 10 <= t < 13 or 50 <= t < 52 else None
        bilder.append(dict(t=t, dets=dets, ball=ball))
    return bilder


def test_lag():
    x = np.array([ROD] * 20 + [BLA] * 18 + [(90, 0, 0)])  # + dommer i hvitt
    c, lab = kmeans2(x)
    assert len(set(lab[:20])) == 1 and len(set(lab[20:38])) == 1 and lab[0] != lab[20]
    assert lag_for(ROD2, c) == lag_for(ROD, c) != lag_for(BLA, c)
    print('  ✓ lagene skilles på draktfarge')


def test_folger_mario():
    bilder = lag_bilder()
    spor = bygg_spor(bilder)
    alle = np.array([d[5] for b in bilder for d in b['dets']])
    sentre, _ = kmeans2(alle)
    anker = finn_ankerspor(bilder, 30.0, (300 + 90 * 4 + 10, 405, 300 + 90 * 4 + 50, 505))
    assert anker == 5, anker
    valgt = kjede(spor, [anker], sentre, lag_for(ROD, sentre))
    assert valgt == {1, 5, 9}, valgt          # ikke lagkamerat (2) eller motstander (3, 7)
    mario = mario_per_bilde(spor, valgt)
    t = tall(bilder, mario, FPS)
    assert 0.9 < t['andel_fulgt'] < 0.96 and t['minutter_video'] == 1.0
    print('  ✓ roboten følger Mario gjennom kampen selv om sporet brytes, og tar ikke lagkamerat eller motstander')


def test_oyeblikk():
    bilder = lag_bilder()
    spor = bygg_spor(bilder)
    sentre, _ = kmeans2(np.array([d[5] for b in bilder for d in b['dets']]))
    mario = mario_per_bilde(spor, kjede(spor, [1], sentre, lag_for(ROD, sentre)))
    oy, totalt = finn_oyeblikk(bilder, mario, 4000, 1080, min_avstand_s=5)   # bildemidten (x=2000) er langt fra Mario
    assert [round(o['start']) for o in oy] == [10, 50], oy
    # uten ball: kameraet følger ballen, så Mario midt i bildet regnes som nær ballen
    uten = [dict(b, ball=None) for b in bilder]
    oy2, _ = finn_oyeblikk(uten, {i: (980, 500, 1020, 600) for i in range(30, 36)}, 2000, 1080, min_avstand_s=5)
    assert len(oy2) == 1 and not oy2[0]['ball_sett']
    assert [round(o['start']) for o in oy] == [10, 50], oy
    assert all(o['ball_sett'] for o in oy) and totalt == 2
    print('  ✓ finner øyeblikkene der Mario er ved ballen')


def test_diverse():
    assert tidskode(65) == '1:05' and tidskode(3725) == '1:02:05'
    assert iou((0, 0, 10, 10), (0, 0, 10, 10)) == 1 and iou((0, 0, 1, 1), (5, 5, 6, 6)) == 0
    assert kjede({}, [], None, 0) == set()
    print('  ✓ tidskoder og hjelpefunksjoner')


if __name__ == '__main__':
    test_lag(); test_folger_mario(); test_oyeblikk(); test_diverse()
    print('Alle robot-tester bestått')
