import sys, os
sys.path.insert(0, 'robot')
from kv import KV
kv = KV()
kv.lagre('video:test:probe', b'\xff\xd8binar', 120)
assert kv.hent('video:test:probe') == b'\xff\xd8binar', 'binær'
kv.lagre('video:test:json', {'æøå': 1}, 120)
assert kv.hent_json('video:test:json') == {'æøå': 1}
assert 'video:test:probe' in kv.liste('video:test:')
kv.slett('video:test:probe'); kv.slett('video:test:json')
assert kv.hent('video:test:probe') is None
print('KV OK')
