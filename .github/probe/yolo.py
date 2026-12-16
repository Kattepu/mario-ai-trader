import json, time, urllib.request, urllib.parse, os, sys
import cv2
from ultralytics import YOLO
UA = {'User-Agent': 'MarioFotball-test/1.0 (testing; github actions)'}
def get(u): return urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=60).read()
kand = []
for sok in ['soccer filetype:video', 'Fußball Spiel filetype:video', 'football club match filetype:video', 'women soccer filetype:video']:
    q = urllib.parse.urlencode({'action': 'query', 'format': 'json', 'generator': 'search', 'gsrsearch': sok, 'gsrnamespace': 6, 'gsrlimit': 50, 'prop': 'videoinfo', 'viprop': 'url|size|mime|dimensions|mediatype'})
    j = json.loads(get('https://commons.wikimedia.org/w/api.php?' + q))
    print('SØK', sok, len(j.get('query', {}).get('pages', {})))
    for p in j.get('query', {}).get('pages', {}).values():
        vi = (p.get('videoinfo') or [{}])[0]
        t = p['title'].lower()
        if 5e6 < vi.get('size', 0) < 400e6 and vi.get('width', 0) >= 1000 and any(w in t for w in ['soccer', 'fußball', 'fc ', ' vs', 'match', 'liga', 'cup']) and not any(w in t for w in ['press', 'interview', 'american', 'nfl', 'college', 'celebration', 'training']): kand.append((vi['size'], p['title'], vi['url'], vi.get('width'), vi.get('height')))
kand.sort(reverse=True)
for k in kand[:15]: print('KAND', k[1], int(k[0]/1e6), 'MB', k[3], 'x', k[4])
tittel, url = kand[0][1], kand[0][2]
print('BRUKER', tittel)
open('v.webm', 'wb').write(get(url))
cap = cv2.VideoCapture('v.webm'); fps = cap.get(cv2.CAP_PROP_FPS); n = cap.get(cv2.CAP_PROP_FRAME_COUNT)
print('fps', fps, 'frames', n, 'w', cap.get(3), 'h', cap.get(4))
for modell, imgsz in (('yolo11n.pt', 1280), ('yolo11s.pt', 1280), ('yolo11s.pt', 1920)):
    m = YOLO(modell)
    cap.set(cv2.CAP_PROP_POS_FRAMES, int(n * 0.3)); t0 = time.time(); k = 0; ant = []; ids = set(); steg = max(1, round(fps / 3))
    i = 0
    while k < 60:
        ok, f = cap.read()
        if not ok: break
        i += 1
        if i % steg: continue
        r = m.track(f, persist=True, classes=[0, 32], imgsz=imgsz, verbose=False, tracker='bytetrack.yaml')[0]
        b = r.boxes; k += 1
        ant.append(int((b.cls == 0).sum())); 
        if b.id is not None: ids |= set(b.id.int().tolist())
    print(f'{modell} imgsz {imgsz}: {k} bilder på {time.time()-t0:.1f}s = {(time.time()-t0)/max(k,1):.2f}s/bilde, personer snitt {sum(ant)/max(len(ant),1):.1f}, spor-IDer {len(ids)}')
