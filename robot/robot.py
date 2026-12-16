"""Mario Fotball – videoroboten. Kjøres i skyen av .github/workflows/video.yml.

Jobbene ligger i lagringen (KV) til Cloudflare-serveren, og hentes/lagres med Cloudflare-API-et.
VIKTIG: repoet er offentlig, så loggen er offentlig. Skriv aldri ut lenker, navn eller resultater –
bare hvilket steg roboten er på.

Fase «valg»: last ned videoen, lag 8 bilder med nummererte spillere som Mario trykker seg selv på.
Fase «analyse»: følg alle spillerne gjennom kampen, finn Mario, finn øyeblikkene der han er ved ballen,
lag bilder av dem og la Coach (Claude) vurdere dem.
"""
from __future__ import annotations
import base64, json, math, os, subprocess, sys, tempfile, time, traceback, urllib.error, urllib.parse, urllib.request
import numpy as np
import cv2

sys.path.insert(0, os.path.dirname(__file__))
import analyse as A  # noqa: E402

FPS_ANALYSE = float(os.environ.get('FPS_ANALYSE', '3'))
MAKS_BREDDE = 1920
MODELL = os.environ.get('YOLO_MODELL', 'yolo11s.pt')
IMGSZ = int(os.environ.get('YOLO_IMGSZ', '1280'))
CLAUDE_MODELL = 'claude-opus-5-5'
TMP = tempfile.mkdtemp(prefix='robot-')


def logg(*a):
    print(time.strftime('%H:%M:%S'), *a, flush=True)


from kv import KV  # noqa: E402


TTL = 60 * 864e2  # resultater ligger i 60 dager


class Jobb:
    def __init__(self, kv: KV, jid: str):
        self.kv, self.id = kv, jid
        self.d = kv.hent_json('video:jobb:' + jid)

    def lagre(self, **endre):
        self.d.update(endre)
        self.d['oppdatert'] = int(time.time() * 1000)
        self.kv.lagre('video:jobb:' + self.id, self.d, TTL)

    def bilde(self, navn, jpg: bytes):
        self.kv.lagre(f'video:bilde:{self.id}:{navn}', jpg, TTL)


# ---------- video ----------
def ffmpeg():
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def direkte_lenke(url: str) -> str:
    """Gjør delingslenker om til nedlastingslenker."""
    u = urllib.parse.urlparse(url)
    vert = u.netloc.lower()
    if vert.endswith('drive.google.com') or vert.endswith('docs.google.com'):
        import re
        m = re.search(r'/d/([A-Za-z0-9_-]{10,})', u.path) or re.search(r'[?&]id=([A-Za-z0-9_-]{10,})', url)
        if m:
            return f'https://drive.usercontent.google.com/download?id={m[1]}&export=download&confirm=t'
    if vert.endswith('dropbox.com'):
        q = urllib.parse.parse_qs(u.query)
        q['dl'] = ['1']
        return urllib.parse.urlunparse(u._replace(query=urllib.parse.urlencode(q, doseq=True)))
    if vert in ('1drv.ms', 'onedrive.live.com') or vert.endswith('sharepoint.com'):
        return url + ('&' if '?' in url else '?') + 'download=1'
    return url


def last_ned(url: str) -> str:
    """Laster ned videoen. Skriver aldri ut lenken – bare hva slags tjeneste den er fra."""
    vert = urllib.parse.urlparse(url).netloc.lower()
    tjeneste = next((n for d, n in (('google.com', 'Google Drive'), ('dropbox.com', 'Dropbox'), ('1drv.ms', 'OneDrive'), ('onedrive', 'OneDrive'),
                                     ('sharepoint.com', 'OneDrive'), ('spiideo', 'Spiideo'), ('icloud.com', 'iCloud'), ('direktesport', 'Direktesport')) if d in vert), 'annen')
    logg('laster ned fra', tjeneste)
    if tjeneste == 'iCloud':
        raise Fel('iCloud-lenker kan ikke lastes ned av roboten. Legg videoen i Google Drive eller Dropbox i stedet.')
    ut = os.path.join(TMP, 'video')
    fil = ut + '.mp4'
    direkte = direkte_lenke(url)
    # 1) direkte nedlasting (Drive, Dropbox, OneDrive og vanlige filer)
    try:
        req = urllib.request.Request(direkte, headers={'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131 Safari/537.36'})
        with urllib.request.urlopen(req, timeout=120) as r:
            ctype = (r.headers.get('Content-Type') or '').lower()
            if 'text/html' not in ctype:
                with open(fil, 'wb') as f:
                    while True:
                        b = r.read(1 << 22)
                        if not b:
                            break
                        f.write(b)
                if os.path.getsize(fil) > 1e6:
                    logg(f'lastet ned {os.path.getsize(fil) / 1e6:.0f} MB')
                    return fil
            logg('fikk en nettside, ikke en videofil')
    except urllib.error.HTTPError as e:
        logg('direkte nedlasting: HTTP', e.code)
        if e.code in (401, 403) and tjeneste in ('Google Drive', 'Dropbox', 'OneDrive'):
            raise Fel(f'Roboten fikk ikke tilgang til videoen i {tjeneste}. Åpne delingen og velg «Alle med lenken», og lim inn lenken på nytt.')
    except Exception as e:
        logg('direkte nedlasting:', type(e).__name__)
    # 2) yt-dlp (sider med innebygd video)
    try:
        import yt_dlp
        opts = {'outtmpl': ut + '.%(ext)s', 'quiet': True, 'no_warnings': True, 'noprogress': True, 'noplaylist': True,
                'format': 'bv*[height<=1080]+ba/b[height<=1080]/bv*+ba/b', 'merge_output_format': 'mp4',
                'max_filesize': 8 * 1024 ** 3, 'retries': 5, 'logger': _Stille()}
        with yt_dlp.YoutubeDL(opts) as y:
            info = y.extract_info(url, download=True)
            f2 = y.prepare_filename(info)
            for kandidat in (f2, os.path.splitext(f2)[0] + '.mp4'):
                if os.path.exists(kandidat) and os.path.getsize(kandidat) > 1e6:
                    return kandidat
    except Exception as e:
        logg('yt-dlp:', type(e).__name__)
    if tjeneste in ('Spiideo', 'Direktesport'):
        raise Fel(f'{tjeneste}-lenken krever innlogging, så roboten kommer ikke inn. Last ned kampen fra {tjeneste} (eller få fila fra klubben), legg den i Google Drive og del med «Alle med lenken».')
    if tjeneste == 'Google Drive':
        raise Fel('Fikk ikke lastet ned fra Google Drive. Sjekk at fila er en video, og at delingen står på «Alle med lenken».')
    raise Fel('Fikk ikke lastet ned videoen. Sjekk at lenken kan åpnes uten innlogging, f.eks. en Google Drive-lenke delt med «Alle med lenken».')


class _Stille:
    def debug(self, m): pass
    def info(self, m): pass
    def warning(self, m): pass
    def error(self, m): pass


class Fel(Exception):
    """Feil som Mario skal se (vennlig tekst, aldri lenker)."""


def video_info(fil):
    cap = cv2.VideoCapture(fil)
    fps, n, w, h = cap.get(cv2.CAP_PROP_FPS), cap.get(cv2.CAP_PROP_FRAME_COUNT), int(cap.get(3)), int(cap.get(4))
    cap.release()
    if not w or not h:
        raise Fel('Fila ser ikke ut som en video roboten kan lese.')
    varighet = n / fps if fps and n else None
    if not varighet:  # noen formater mangler antall bilder: spør ffmpeg
        r = subprocess.run([ffmpeg(), '-i', fil], capture_output=True, text=True)
        import re
        m = re.search(r'Duration: (\d+):(\d+):(\d+\.?\d*)', r.stderr)
        varighet = int(m[1]) * 3600 + int(m[2]) * 60 + float(m[3]) if m else 0
    skala = min(1.0, MAKS_BREDDE / w)
    W, H = int(round(w * skala / 2) * 2), int(round(h * skala / 2) * 2)
    return dict(varighet=varighet, W=W, H=H)


def ett_bilde(fil, t, W, H):
    r = subprocess.run([ffmpeg(), '-v', 'error', '-ss', f'{max(0, t):.2f}', '-i', fil, '-frames:v', '1', '-vf', f'scale={W}:{H}',
                        '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-'], capture_output=True)
    if len(r.stdout) != W * H * 3:
        return None
    return np.frombuffer(r.stdout, np.uint8).reshape(H, W, 3).copy()


def alle_bilder(fil, W, H, fps):
    """Strøm av (t, bilde) med fast antall bilder per sekund."""
    p = subprocess.Popen([ffmpeg(), '-v', 'error', '-i', fil, '-vf', f'fps={fps},scale={W}:{H}', '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-'],
                         stdout=subprocess.PIPE, bufsize=W * H * 3 * 4)
    n, i = W * H * 3, 0
    try:
        while True:
            b = p.stdout.read(n)
            if len(b) < n:
                break
            yield i / fps, np.frombuffer(b, np.uint8).reshape(H, W, 3)
            i += 1
    finally:
        p.kill()


def jpg(bilde, bredde=1280, kvalitet=78) -> bytes:
    h, w = bilde.shape[:2]
    if w > bredde:
        bilde = cv2.resize(bilde, (bredde, int(h * bredde / w)), interpolation=cv2.INTER_AREA)
    return cv2.imencode('.jpg', bilde, [cv2.IMWRITE_JPEG_QUALITY, kvalitet])[1].tobytes()


# ---------- draktfarge ----------
def drakt(bilde, boks):
    """Gjennomsnittsfarge (Lab) på overkroppen, uten gress."""
    x1, y1, x2, y2 = [int(v) for v in boks]
    h, w = y2 - y1, x2 - x1
    if h < 8 or w < 4:
        return (0.0, 0.0, 0.0)
    del_ = bilde[max(0, y1 + int(h * .18)):max(1, y1 + int(h * .5)), max(0, x1 + int(w * .25)):max(1, x2 - int(w * .25))]
    if del_.size == 0:
        return (0.0, 0.0, 0.0)
    hsv = cv2.cvtColor(del_, cv2.COLOR_BGR2HSV).reshape(-1, 3)
    lab = cv2.cvtColor(del_, cv2.COLOR_BGR2LAB).reshape(-1, 3).astype(float)
    ikke_gress = ~((hsv[:, 0] > 30) & (hsv[:, 0] < 90) & (hsv[:, 1] > 50))
    px = lab[ikke_gress] if ikke_gress.sum() > 10 else lab
    m = px.mean(0)
    return (float(m[0] * 100 / 255), float(m[1] - 128), float(m[2] - 128))


# ---------- fase 1: bilder Mario trykker seg selv på ----------
def fase_valg(jobb: Jobb, fil, info, modell):
    v = info['varighet']
    kandidater = [v * (0.04 + 0.92 * k / 23) for k in range(24)]
    funn = []
    for i, t in enumerate(kandidater):
        b = ett_bilde(fil, t, info['W'], info['H'])
        if b is None:
            continue
        r = modell.predict(b, classes=[0], imgsz=IMGSZ, conf=0.35, verbose=False)[0]
        bokser = [tuple(float(x) for x in bb) for bb in r.boxes.xyxy.tolist() if bb[3] - bb[1] > info['H'] * 0.025]
        funn.append((t, b, bokser))
        jobb.lagre(fremdrift=10 + int(60 * (i + 1) / len(kandidater)), melding='Leter etter gode bilder av kampen…')
    if not funn:
        raise Fel('Fant ingen bilder med spillere i videoen.')
    # de 8 bildene med flest spillere, spredt utover kampen (ett fra hver del)
    deler = np.array_split(np.arange(len(funn)), min(8, len(funn)))
    valgte = [funn[max(d, key=lambda j: len(funn[j][2]))] for d in deler if len(d)]
    ut = []
    for n, (t, b, bokser) in enumerate(valgte):
        bokser = sorted(bokser, key=lambda bb: (bb[0] + bb[2]) / 2)[:40]
        tegn = b.copy()
        for k, bb in enumerate(bokser):
            x1, y1, x2, y2 = [int(z) for z in bb]
            cv2.rectangle(tegn, (x1, y1), (x2, y2), (255, 255, 255), 1)
            cv2.putText(tegn, str(k + 1), (x1, max(12, y1 - 3)), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 255, 255), 1, cv2.LINE_AA)
        jobb.bilde(f'valg{n}', jpg(b, 1600, 82))
        ut.append(dict(navn=f'valg{n}', t=round(t, 2), bokser=[[round(z / info['W'] if j % 2 == 0 else z / info['H'], 4) for j, z in enumerate(bb)] for bb in bokser]))
    jobb.lagre(status='velg', fremdrift=100, melding='Trykk på deg selv i bildene.', valgBilder=ut,
               video=dict(varighet=round(info['varighet'], 1), W=info['W'], H=info['H']))


# ---------- fase 2: følg Mario gjennom kampen ----------
def fase_analyse(jobb: Jobb, fil, info, modell):
    W, H, v = info['W'], info['H'], info['varighet']
    valg = [x for x in (jobb.d.get('valg') or []) if x and x.get('boks') is not None]
    vb = {x['navn']: x for x in jobb.d.get('valgBilder') or []}
    ankre_t = []
    for x in valg:
        b = vb.get(x['bilde'])
        if b and 0 <= x['boks'] < len(b['bokser']):
            nb = b['bokser'][x['boks']]
            ankre_t.append((b['t'], (nb[0] * W, nb[1] * H, nb[2] * W, nb[3] * H)))
    if not ankre_t:
        raise Fel('Du må trykke på deg selv i minst ett bilde.')

    # 1) spor alle spillere (og ballen) gjennom hele videoen
    bilder, sist, t0 = [], 0, time.time()
    for t, b in alle_bilder(fil, W, H, FPS_ANALYSE):
        r = modell.track(b, persist=True, classes=[0, 32], imgsz=IMGSZ, conf=0.25, verbose=False, tracker='bytetrack.yaml')[0]
        dets, ball = [], None
        if r.boxes is not None and len(r.boxes):
            ids = r.boxes.id.int().tolist() if r.boxes.id is not None else [None] * len(r.boxes)
            for bb, c, cf, tid in zip(r.boxes.xyxy.tolist(), r.boxes.cls.int().tolist(), r.boxes.conf.tolist(), ids):
                if c == 32:
                    if ball is None or cf > ball[1]:
                        ball = (tuple(round(z, 1) for z in bb), cf)
                elif bb[3] - bb[1] > H * 0.02:
                    dets.append((tid, *[round(z, 1) for z in bb], drakt(b, bb)))
        bilder.append(dict(t=round(t, 3), dets=dets, ball=ball[0] if ball else None))
        p = int(100 * t / v) if v else 0
        if p >= sist + 2:
            sist = p
            jobb.lagre(fremdrift=min(85, int(p * 0.85)), melding=f'Følger spillerne gjennom kampen… {p} %')
            logg(f'sporing {p} % ({time.time() - t0:.0f} s)')
    if not bilder:
        raise Fel('Fikk ikke lest videoen.')

    # 2) lag og Mario
    alle = [d for b in bilder for d in b['dets'] if d[5] != (0.0, 0.0, 0.0)]
    hoyder = np.array([d[4] - d[2] for d in alle])
    store = [d for d in alle if d[4] - d[2] >= np.median(hoyder)] if len(alle) else []
    rng = np.random.default_rng(3)
    utvalg = [store[i] for i in rng.choice(len(store), min(len(store), 20000), replace=False)] if store else []
    sentre, _ = A.kmeans2(np.array([d[5] for d in utvalg]) if utvalg else np.zeros((0, 3)))
    spor = A.bygg_spor(bilder)
    ankre = [a for a in (A.finn_ankerspor(bilder, t, bx, maks_dt=0.5) for t, bx in ankre_t) if a is not None]
    if not ankre:
        raise Fel('Roboten fant deg ikke igjen i videoen ut fra bildene du trykket på. Prøv igjen og trykk på deg selv i flere bilder.')
    m_farge = np.mean([np.mean([p[3] for p in spor[a]], axis=0) for a in ankre], axis=0)
    m_lag = A.lag_for(m_farge, sentre)
    valgt = A.kjede(spor, ankre, sentre, m_lag)
    mario = A.mario_per_bilde(spor, valgt)
    tall = A.tall(bilder, mario, FPS_ANALYSE)
    oy, ant_naer = A.finn_oyeblikk(bilder, mario, W, H, maks=10)
    tall['situasjoner_ved_ballen'] = ant_naer
    logg(f'fulgt {tall["andel_fulgt"]:.0%}, {len(oy)} øyeblikk valgt')
    jobb.lagre(fremdrift=88, melding='Lager bilder av situasjonene dine…')

    # 3) bilder av øyeblikkene: før – under – etter, med Mario markert
    tider = {i: b['t'] for i, b in enumerate(bilder)}
    def boks_ved(t):
        i = min(mario, key=lambda k: abs(tider[k] - t)) if mario else None
        return (mario[i], bilder[i]['ball']) if i is not None and abs(tider[i] - t) < 1.0 else (None, None)
    for n, o in enumerate(oy):
        o['nr'] = n + 1
        o['tid'] = A.tidskode(o['midt'])
        o['bilder'] = []
        for k, t in enumerate((o['start'] - 1.0, o['midt'], o['slutt'] + 1.0)):
            b = ett_bilde(fil, t, W, H)
            if b is None:
                continue
            mb, ball = boks_ved(t)
            if mb is not None:
                x1, y1, x2, y2 = [int(z) for z in mb]
                cv2.rectangle(b, (x1 - 3, y1 - 3), (x2 + 3, y2 + 3), (40, 40, 240), 3)
                cv2.putText(b, 'MARIO', (x1 - 3, max(18, y1 - 8)), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (40, 40, 240), 2, cv2.LINE_AA)
                if ball:
                    bx, by = int((ball[0] + ball[2]) / 2), int((ball[1] + ball[3]) / 2)
                    cv2.circle(b, (bx, by), 14, (0, 230, 255), 2)
                # utsnitt rundt Mario med nok rundt seg til å se medspillere og motstandere
                bh = y2 - y1
                bw = int(min(W, max(W * 0.55, bh * 16)))
                bhh = int(min(H, bw * 9 / 16))
                cx, cy = (x1 + x2) // 2, (y1 + y2) // 2
                sx, sy = int(min(max(0, cx - bw / 2), W - bw)), int(min(max(0, cy - bhh / 2), H - bhh))
                b = b[sy:sy + bhh, sx:sx + bw]
            navn = f'oy{n + 1}_{k}'
            jobb.bilde(navn, jpg(b, 1280, 78))
            o['bilder'].append(navn)
    return dict(tall=tall, oyeblikk=oy, fulgt=bool(mario))


# ---------- Coach (Claude) vurderer øyeblikkene ----------
SKJEMA = {
    'type': 'object', 'additionalProperties': False,
    'required': ['oppsummering', 'bra', 'jobbe_med', 'ovelser', 'oyeblikk'],
    'properties': {
        'oppsummering': {'type': 'string', 'description': '2–4 setninger om kampen hans, ut fra det du faktisk kan se.'},
        'bra': {'type': 'array', 'items': {'type': 'string'}, 'description': '2–4 konkrete ting som var bra.'},
        'jobbe_med': {'type': 'array', 'items': {'type': 'string'}, 'description': '2–4 konkrete ting å jobbe med.'},
        'ovelser': {'type': 'array', 'items': {'type': 'string'}, 'description': '2–3 øvelser han kan gjøre på egenhånd eller på trening.'},
        'oyeblikk': {'type': 'array', 'items': {
            'type': 'object', 'additionalProperties': False, 'required': ['nr', 'tittel', 'vurdering', 'sikkerhet'],
            'properties': {
                'nr': {'type': 'integer'},
                'tittel': {'type': 'string', 'description': 'Kort, f.eks. «Mottak på kanten».'},
                'vurdering': {'type': 'string', 'description': '1–3 setninger: hva skjer, hva var bra, hva kunne vært gjort annerledes.'},
                'sikkerhet': {'type': 'string', 'enum': ['høy', 'middels', 'lav'], 'description': 'Hvor sikker du er på at du ser situasjonen riktig.'},
            }}},
    },
}

SYSTEM = """Du er videoanalytiker og trener for Mario, 19 år, høyreving i Rana FK (2. divisjon menn, Norge), høyrebeint.
En robot har fulgt ham gjennom en kampvideo (Spiideo-kamera) og plukket ut situasjoner der han er nær ballen.
For hver situasjon får du tre stillbilder: litt før, midt i og litt etter. Mario er markert med rød boks og «MARIO». Ballen har gul ring når roboten fant den.

Vurder bare det du faktisk ser på bildene: plassering i forhold til sidelinja og backen, kroppsstilling ved mottak (åpen mot banen/mål eller med ryggen), avstand til motstander, rom foran ham, medspillere i nærheten, om han er i boksen ved innlegg, og hvordan han står når laget mister ballen.
Du ser stillbilder, ikke bevegelse: ikke påstå noe om fart, teknikk eller hva som skjedde mellom bildene uten at det er tydelig. Hvis markeringen ser feil ut, ballen ikke er i nærheten eller bildet er uklart, si det og sett sikkerhet «lav». Ikke finn på mål, pasninger eller resultater.
Skriv på norsk (bokmål), direkte og konkret som en god trener: hva var bra, hva kan han gjøre bedre neste gang. Vær ærlig, men oppmuntrende."""


def coach_vurdering(jobb: Jobb, res, rapport):
    nokkel = os.environ.get('ANTHROPIC_API_KEY')
    if not nokkel:
        return dict(feil='Coach-vurderingen mangler fordi API-nøkkelen til Claude ikke er lagt inn ennå.')
    if not res['oyeblikk']:
        return dict(feil='Roboten fant ingen tydelige situasjoner der du var ved ballen, så Coach har ingenting å vurdere.')
    import anthropic
    k = jobb.d.get('kamp') or {}
    t = res['tall']
    tekst = [f"Kamp: {k.get('dato', '?')} {('hjemme' if k.get('hb') == 'H' else 'borte')} mot {k.get('mot', '?')}, resultat {k.get('res', '?')} (Rana–motstander). "
             f"Mario: {('startet' if k.get('start') else ('kom inn ' + str(k.get('inn')) + '. min' if k.get('inn') is not None else 'ukjent rolle'))}, {k.get('min', '?')} min, {k.get('mal', 0)} mål.",
             f"Roboten fulgte ham i {t.get('minutter_fulgt')} av {t.get('minutter_video')} videominutter ({round(100 * t.get('andel_fulgt', 0))} %), og fant {t.get('situasjoner_ved_ballen')} situasjoner nær ballen. Her er de {len(res['oyeblikk'])} tydeligste."]
    if rapport:
        tekst.append('Hendelser fra fotball.no (offisielle): ' + '; '.join(rapport)[:3000])
    innhold = [{'type': 'text', 'text': '\n'.join(tekst)}]
    for o in res['oyeblikk']:
        innhold.append({'type': 'text', 'text': f"Situasjon {o['nr']} – ca. {o['tid']} i videoen ({o['varighet']} s nær ballen{', ball sett' if o['ball_sett'] else ''}):"})
        for navn in o['bilder']:
            data = jobb.kv.hent(f'video:bilde:{jobb.id}:{navn}')
            if data:
                innhold.append({'type': 'image', 'source': {'type': 'base64', 'media_type': 'image/jpeg', 'data': base64.standard_b64encode(data).decode()}})
    innhold.append({'type': 'text', 'text': 'Vurder hver situasjon og gi en samlet vurdering av kampen hans.'})
    klient = anthropic.Anthropic(api_key=nokkel, max_retries=3, timeout=600)
    try:
        with klient.beta.messages.stream(
            model=CLAUDE_MODELL, max_tokens=32000,
            betas=['server-side-fallback-2026-07-01'], fallbacks='default',
            output_config={'effort': 'medium', 'format': {'type': 'json_schema', 'schema': SKJEMA}},
            system=SYSTEM, messages=[{'role': 'user', 'content': innhold}],
        ) as s:
            svar = s.get_final_message()
    except anthropic.AuthenticationError:
        return dict(feil='API-nøkkelen til Claude er feil. Lag en ny og legg den inn på GitHub.')
    except anthropic.RateLimitError:
        return dict(feil='Claude hadde for mye å gjøre. Prøv analysen igjen senere.')
    except anthropic.APIStatusError as e:
        return dict(feil=f'Coach fikk en feil fra Claude ({e.status_code}).')
    except anthropic.APIConnectionError:
        return dict(feil='Fikk ikke kontakt med Claude.')
    if svar.stop_reason == 'refusal':
        return dict(feil='Coach kunne ikke vurdere disse bildene.')
    if svar.stop_reason == 'max_tokens':
        return dict(feil='Vurderingen ble for lang og ble kuttet. Prøv igjen.')
    tekst = next((b.text for b in svar.content if b.type == 'text'), '')
    try:
        return json.loads(tekst)
    except json.JSONDecodeError:
        return dict(feil='Coach svarte i feil format.')


def hendelser_fra_fotball(jobb: Jobb):
    """Offisielle hendelser (mål, bytter) fra fotball.no via serveren, for å gi Coach sammenheng."""
    try:
        url = json.load(open(os.path.join(os.path.dirname(__file__), '..', 'whoop-config.json')))['url'].rstrip('/')
        kid = (jobb.d.get('kamp') or {}).get('fiksKamp')
        pid = jobb.d.get('fiksId')
        if not kid:
            return []
        q = f'{url}/kamprapport?id={urllib.parse.quote(str(kid))}' + (f'&spiller={urllib.parse.quote(str(pid))}' if pid else '')
        r = json.loads(urllib.request.urlopen(urllib.request.Request(q, headers={'Origin': 'https://kattepu.github.io'}), timeout=30).read())
        navn = {}
        for lag in (r.get('hjemme'), r.get('borte')):
            for x in (lag or {}).get('start', []) + (lag or {}).get('benk', []):
                navn[x['id']] = x['navn']
        typer = {'mal': 'mål', 'selvmal': 'selvmål', 'gult': 'gult kort', 'rodt': 'rødt kort'}
        ut = []
        for e in r.get('hendelser', []):
            if e['type'] == 'bytte':
                ut.append(f"{e.get('min')}' bytte ({'hjemme' if e['side'] == 'H' else 'borte'}): inn {navn.get(e.get('inn'), '?')}, ut {navn.get(e.get('ut'), '?')}")
            elif e['type'] in typer:
                ut.append(f"{e.get('min')}' {typer[e['type']]} ({'hjemme' if e['side'] == 'H' else 'borte'}): {navn.get(e.get('spiller'), '?')}")
        return ut
    except Exception:
        return []


# ---------- hovedløkke ----------
def kjor(jid: str):
    kv = KV()
    jobb = Jobb(kv, jid)
    if not jobb.d:
        logg('jobben finnes ikke lenger')
        return
    fase = jobb.d.get('fase', 'valg')
    logg('starter fase', fase)
    jobb.lagre(status='jobber', fremdrift=2, melding='Laster ned videoen…')
    try:
        from ultralytics import YOLO
        fil = last_ned(jobb.d['url'])
        info = video_info(fil)
        if info['varighet'] < 20:
            raise Fel('Videoen er for kort.')
        if info['varighet'] > 3.5 * 3600:
            raise Fel('Videoen er lengre enn 3,5 timer. Bruk en video med bare kampen.')
        logg(f'video {info["varighet"] / 60:.0f} min, {info["W"]}x{info["H"]}')
        jobb.lagre(fremdrift=8, melding='Video lastet ned. Starter roboten…')
        modell = YOLO(MODELL)
        if fase == 'valg':
            fase_valg(jobb, fil, info, modell)
        else:
            res = fase_analyse(jobb, fil, info, modell)
            jobb.lagre(fremdrift=92, melding='Coach ser på situasjonene dine…')
            vurd = coach_vurdering(jobb, res, hendelser_fra_fotball(jobb))
            jobb.lagre(status='ferdig', fremdrift=100, melding='Ferdig!', resultat=dict(tall=res['tall'], oyeblikk=res['oyeblikk'], vurdering=vurd), url=None)
        logg('ferdig')
    except Fel as e:
        logg('stoppet med melding til brukeren')
        jobb.lagre(status='feil', melding=str(e), url=None)
    except Exception as e:
        logg('feil:', type(e).__name__)
        traceback.print_exc(limit=3, file=open(os.devnull, 'w'))  # ikke i offentlig logg
        jobb.lagre(status='feil', melding='Roboten fikk en uventet feil (' + type(e).__name__ + '). Prøv igjen, eller si ifra.', url=None)


if __name__ == '__main__':
    from kv import neste_jobb
    start = time.time()
    while time.time() - start < 3 * 3600:  # ta jobber til køen er tom
        jid = neste_jobb()
        if not jid:
            break
        kjor(jid)
