# Mario Fotball ⚽

En app som hjelper deg å bli en bedre fotballspiller: **trening, søvn og kosthold** på ett sted.

**Åpne appen:** https://kattepu.github.io/mario-ai-trader/
iPhone: åpne lenken i Safari → Del → «Legg til på Hjem-skjerm».

## Hva den gjør

| Fane | Innhold |
|---|---|
| 🏠 I dag | Sesongfase og kampuke-råd (MD-4 … MD+2). Morgensjekk (søvn, energi, stølhet, humør) → **klar-score 0–100** som sier hvor hardt du bør trene. Dagens utfordring, vann, protein, belastning og søvnsnitt. |
| ⚽ Trening | Logg økter (minutter × hvor hardt) → **belastning** og varsel når du øker for fort (skaderisiko). Øvelsesbank og rekorder. |
| 😴 Søvn | Leggetid/opp-tid, graf for 14 netter, mål etter alder (9 t for 17 år og yngre). |
| 🥗 Kosthold | Måltider, vann, proteinteller med vanlig norsk mat og kampdag-plan. |
| 👤 Profil | Alder, vekt, posisjon, klubb, liga, sterk fot, neste kamp og mål. Sikkerhetskopi av dataene. |

Alle data lagres **bare på telefonen** (ingen konto, ingen server). Appen virker uten nett.

## Filer

`index.html` · `app.js` · `app.css` · `sw.js` (offline) · `manifest.json` · `icons/` · `personvern.html` · `whoop/` (WHOOP-server) · `whoop-config.json`

Ny versjon: øk `VERSION` i `sw.js` og `VER` i `app.js`.

## WHOOP

`whoop/` er en liten Cloudflare-server som holder WHOOP-nøkkelen (client secret) og innloggingen.
Appen henter restitusjon, søvn, strain og økter (siste 14 dager) med **bare lesetilgang**.

Oppsett:
1. Lag en app på developer-dashboard.whoop.com med Redirect URL `https://mario-whoop.mario-anb07.workers.dev/callback`
   og personvern-siden `https://kattepu.github.io/mario-ai-trader/personvern.html`.
2. Legg inn GitHub-secrets `WHOOP_CLIENT_ID` og `WHOOP_CLIENT_SECRET`.
3. Kjør workflowen «WHOOP-kobling». Trykk så «Koble til WHOOP» under Profil i appen.

Tester: `cd whoop && npm test`.

## Planer

1. Koble på fotball-apper du bruker.

> Ikke medisinske råd. Snakk med trener, lege eller fysio ved skader.
