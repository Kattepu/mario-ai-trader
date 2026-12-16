import anthropic, os
k = anthropic.Anthropic()
try:
    r = k.messages.create(model='claude-opus-5-5', max_tokens=20, messages=[{'role': 'user', 'content': 'Svar bare: ok'}])
    print('NØKKEL OK, stop_reason', r.stop_reason)
except anthropic.APIStatusError as e:
    print('FEIL', e.status_code, type(e).__name__, str(getattr(e, 'message', ''))[:200])
