# CLAUDE.md – arbeidsregler for Mario Fotball

Les dette før du endrer noe. Repoet er **offentlig**.

## Brukeren
- Mario: 19 år, høyreving i Rana FK (2. divisjon), heltidsspiller, bruker WHOOP. Nybegynner på teknikk.
- **Svar alltid på norsk (bokmål)**, enkelt og konkret. Han bruker appen og GitHub fra mobilen.
- Han krever 100 % riktig info: sjekk mot kilden (fotball.no, WHOOP), ikke gjett.
- På fotball.no er han «Mario Bjørhusdal Nilsskog», **fiksId 3825686**. Id 3789703 i samme tropp er en annen spiller.
- En gammel lagret preferanse om «trading-assistent for aksjer og krypto» er utdatert – trading-appen er fjernet.

## Sikkerhetsregler (absolutte)
- Ingen hemmelige nøkler i appen, i koden, i chat eller i logger. Nøkler ligger bare som GitHub-secrets → Cloudflare-secrets.
  Be aldri Mario lime inn nøkler i chatten; gi ham lenken til `Settings → Secrets and variables → Actions`.
- Personlige data (XPS-plan, videolenker, bilder, resultater) skal aldri i GitHub Actions-logger eller artifacts – repoet er offentlig.
- Lagre aldri passord (Spiideo, Direktesport).
- Fra det opprinnelige prosjektet: ingen automatisk handel, ingen uttak, ingen futures/belåning, ingen ordre uten eksplisitt godkjenning.

## Struktur
- `index.html`, `app.js`, `app.css`, `sw.js`, `manifest.json` – appen (PWA på GitHub Pages: https://kattepu.github.io/mario-ai-trader/). Data lagres i `localStorage` (`mf.v1`).
- `whoop/` – Cloudflare Worker «mario-whoop» (https://mario-whoop.mario-anb07.workers.dev), KV-binding `DB`.
  - `src/index.js`: ruter (WHOOP OAuth, `/data`, `/kamper`, `/lagkamper`, `/kamprapport`, `/spiller`, `/kalender`, `/coach`, `/video/*`) og fotball.no-parsere.
  - `src/coach.js`: Coach (Claude, manuell verktøyløkke, samtale lagres append-only i KV).
  - `src/video.js`: jobbkø for videoroboten (`video:jobb:<id>`, `video:ko:<id>`, `video:bilde:<id>:<navn>`, `video:mine:<sha256(sid)>`).
  - `test/whoop.test.mjs`: tester med falsk WHOOP/Claude/KV.
- `robot/` – videoroboten (Python, kjøres i GitHub Actions): `analyse.py` (ren logikk + `test_analyse.py`), `robot.py` (nedlasting, YOLO-sporing, bilder, Claude-vurdering), `kv.py` (Cloudflare KV via REST, bare stdlib).
- `.github/workflows/whoop.yml` – tester og legger ut serveren ved push til `whoop/**`, og kopierer secrets til Cloudflare. Committer `whoop-config.json`.
- `.github/workflows/video.yml` – videoroboten (cron + `workflow_dispatch`; serveren starter den via GitHub-API hvis `GH_ROBOT_TOKEN` finnes).

## Rutiner
- **Hver utgivelse av appen:** øk `VER` i `app.js` og `VERSION` i `sw.js` (samme verdi, f.eks. `f3.5` → `f3.6`).
  Sjekk at den er ute: `curl -s "https://kattepu.github.io/mario-ai-trader/sw.js?x=$RANDOM" | grep -q "f3.6"`.
- **Push:** `git push -q origin main || (git pull --rebase -q && git push -q origin main)` – whoop-workflowen committer, så pull først ved konflikt.
- **Tester før commit:**
  - Server: `cd whoop && npm test` (alle må bestå).
  - Robot: `cd robot && python test_analyse.py` (krever numpy).
  - App: `node --check app.js`; test gjerne i Playwright med `serviceWorkers: 'block'` og en falsk server via `page.route`.
- **Nettverk:** Claudes sandkasse når ikke fotball.no eller workers.dev. Test mot dem ved å lage en midlertidig
  `workflow_dispatch`-workflow, kjør den med `gh api -X POST repos/Kattepu/mario-ai-trader/actions/workflows/<fil>/dispatches -f ref=main`,
  les loggen via `gh api repos/.../actions/jobs/<id>/logs`, og **slett den midlertidige workflowen etterpå**. Skriv aldri personlige data i slike logger.
- GitHubs cron i dette repoet er svært treg/upålitelig – ikke stol på den for noe som haster.

## fotball.no-parsing (viktig for riktige tall)
- Normaliser whitespace i HTML først. Hendelser: `timelineEventLine homeTeam|awayTeam`.
- Ikon `SportsAndOutdoors` = mål. `SportsAndOutdoorsRed` = **selvmål** (teller for motstanderen).
- «Kampen er slutt» gir kamplengden (90/120).
- Assist registreres ikke på fotball.no – lagres manuelt i appen (`D.assist`, per kamp `ass`).
- Kontrollert 2026: 28 kamper, 4 mål, 1 gult (Serie 25/3/1 + NM 3/1). Alle 29 kamprapporter stemmer med sluttresultat.

## Claude API
- Modell `claude-opus-5-5`, beta create/stream med `betas: ['server-side-fallback-2026-07-01']` og `fallbacks: 'default'`.
- Ikke send `thinking`-parameter (adaptiv er alltid på); bruk `output_config.effort`. Send assistant-innhold tilbake uendret (append-only historikk).
- Nøkkel: secret `ANTHROPIC_API_KEY` (lagt inn og testet).

## Status (desember 2026, f3.5)
- Ferdig: WHOOP, kamplogg/sesongtabell mot fotball.no, kosthold, XPS, Coach (på), videorobot (testet på testklipp).
- Gjenstår: Mario legger inn `GH_ROBOT_TOKEN` (fine-grained PAT, kun dette repoet, Actions read/write), deretter kjør `whoop.yml`.
  Så første test av videoroboten med en ekte kamp (Google Drive-lenke delt med «Alle med lenken»).
