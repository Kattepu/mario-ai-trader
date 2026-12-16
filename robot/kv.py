"""Lagringen til Mario Fotball-serveren (Cloudflare KV), via Cloudflare-API-et. Bare standardbiblioteket.

`python robot/kv.py` tar neste jobb fra køen og skriver jobb-ID-en til GITHUB_OUTPUT (ikke til den offentlige loggen).
"""
import json, os, time, urllib.error, urllib.parse, urllib.request

CF = 'https://api.cloudflare.com/client/v4'


class KV:
    def __init__(self):
        self.tok, self.konto = os.environ['CLOUDFLARE_API_TOKEN'], os.environ.get('CLOUDFLARE_ACCOUNT_ID', '').strip()
        if not self.konto:  # som wrangler: finn kontoen ut fra nøkkelen
            kontoer = (self._json('GET', f'{CF}/accounts?per_page=50') or {}).get('result') or []
            if not kontoer:
                raise SystemExit('Fant ingen Cloudflare-konto for nøkkelen.')
            self.konto = kontoer[0]['id']
        ns = (self._json('GET', f'{CF}/accounts/{self.konto}/storage/kv/namespaces?per_page=100') or {}).get('result') or []
        treff = [n for n in ns if 'mario-whoop-db' in n['title']]
        if not treff:
            raise SystemExit('Fant ikke lagringen (KV).')
        self.base = f'{CF}/accounts/{self.konto}/storage/kv/namespaces/{treff[0]["id"]}'

    def _kall(self, metode, url, data=None, ctype=None):
        h = {'Authorization': 'Bearer ' + self.tok}
        if ctype:
            h['Content-Type'] = ctype
        for forsok in range(4):
            try:
                with urllib.request.urlopen(urllib.request.Request(url, data=data, method=metode, headers=h), timeout=120) as r:
                    return r.read()
            except urllib.error.HTTPError as e:
                if e.code == 404:
                    return None
                if e.code in (401, 403):
                    raise SystemExit(f'Cloudflare avviste nøkkelen ({e.code}).')
                if e.code < 500 and e.code != 429:
                    raise
            except urllib.error.URLError:
                pass
            time.sleep(2 + forsok * 3)
        raise RuntimeError('lagringen svarer ikke')

    def _json(self, metode, url):
        b = self._kall(metode, url)
        return json.loads(b) if b else None

    def _v(self, key):
        return f'{self.base}/values/{urllib.parse.quote(key, safe="")}'

    def liste(self, prefix):
        j = self._json('GET', f'{self.base}/keys?prefix={urllib.parse.quote(prefix)}&limit=1000')
        return [k['name'] for k in j.get('result', [])]

    def hent(self, key):
        return self._kall('GET', self._v(key))

    def hent_json(self, key):
        b = self.hent(key)
        return json.loads(b) if b else None

    def lagre(self, key, verdi, ttl=None):
        data = verdi if isinstance(verdi, (bytes, bytearray)) else json.dumps(verdi, ensure_ascii=False).encode()
        url = self._v(key) + (f'?expiration_ttl={int(ttl)}' if ttl else '')
        self._kall('PUT', url, data, 'application/octet-stream')

    def slett(self, key):
        self._kall('DELETE', self._v(key))



def neste_jobb():
    kv = KV()
    ko = sorted(kv.liste('video:ko:'))
    for key in ko:
        jid = key.split(':', 2)[2]
        kv.slett(key)  # ta jobben, så den ikke kjøres to ganger
        if kv.hent('video:jobb:' + jid):
            return jid
    return None


if __name__ == '__main__':
    # bare titt i køen (roboten tar jobbene selv)
    n = len(KV().liste('video:ko:'))
    with open(os.environ.get('GITHUB_OUTPUT', os.devnull), 'a') as f:
        f.write(f'jobb={"ja" if n else ""}\n')
    print(f'{n} jobb(er) i kø' if n else 'ingen jobber')
