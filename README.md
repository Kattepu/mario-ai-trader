# Mario AI Trader – v1

Et trading-dashboard for **BTC/EUR** med valgfri tidsramme: **15m, 1t eller 4t**. Du velger med knappene øverst i chartet. Det henter offentlig markedsdata fra Kraken og analyserer markedet med flere indikatorer samtidig. Svaret er **BUY**, **SELL** eller **WAIT**.

> **Sikkerhet i v1:** Ingen API-nøkler, ingen innlogging, ingen ekte ordre, ingen uttak, ingen belåning.
> Alle handler er *simulerte* (papirhandel) og må godkjennes manuelt av deg med en avkrysning.

---

## Hva appen gjør

**Alle 10 mynter i hovedvisningen (v1.18):** Myntstripen øverst på Hjem viser pris og endring for alle myntene (én Ticker-forespørsel hvert 20. sekund). Trykk på en mynt for å få chart, AI-analyse, risikokalkulator og papirhandel for den. Valget lagres (`mat.coin`), og hver mynt har egen signallogg. Lenken `?coin=ETHEUR&tf=240` åpner en mynt direkte (brukes av varslene).

**Utseende (v1.18):** Hero-kort med stor live-pris som blinker grønt/rødt, 24t-spenn (lav–høy), sikkerhetsring med strek ved 60 %-kravet, nedtelling til neste analyse, chart med ▲ BUY / ▼ SELL-piler og grønne/røde take-profit/stop-loss-soner for tidligere signaler (fra backtesten), det aktive signalet og dine åpne papirhandler. Journal har **Statistikk** med kontokurve, treffprosent og snitt-R for dine handler, eller fasiten for strategien på mynten. En kort guide vises første gang (Innstillinger → Vis guiden igjen).

**Fanene nederst:** Hjem (myntstripe, pris, chart, AI-analyse, indikatorer og AI-radar) · AI (chat med Mario AI) · Skanner (10 mynter) · Journal (statistikk, risikokalkulator, simulerte handler, signallogg, backtest) · Innstillinger (varsler, AI-overvåking).

**Mario AI** (`js/assistant.js`) er en chat-assistent som kjører helt på telefonen, uten API-nøkler. Den svarer med live-data fra appen (analysen nå, indikatorer, posisjonsstørrelse, skanneren, en bestemt mynt, dine handler) og forklarer trading-begreper fra en kunnskapsbase. Nye temaer legges til i `KB`-listen.

**Claude-chat** (valgfritt, ikke i bruk nå – kortet i Innstillinger vises først når serveren er satt opp): Er den satt opp, svarer ekte Claude (`claude-opus-5-5`) i AI-fanen. Appen sender spørsmålet og et sammendrag av markedsdataene til en liten server i `worker/` på Cloudflare. Bare serveren kjenner Claude-nøkkelen. Uten server eller nett svarer den innebygde assistenten.

Oppsett (én gang):
1. **Claude-nøkkel:** platform.claude.com → API Keys → Create key. Legg inn litt kreditt, og sett gjerne en månedsgrense under Limits.
2. **Cloudflare:** lag en gratis konto på dash.cloudflare.com, og åpne *Workers & Pages* én gang (velg et workers.dev-navn). Gå så til *My Profile → API Tokens → Create Token* og velg malen **Edit Cloudflare Workers**.
3. **GitHub secrets** (Settings → Secrets and variables → Actions): `ANTHROPIC_API_KEY`, `CLOUDFLARE_API_TOKEN` og `CHAT_KODE` (kopieres fra appen: Innstillinger → Claude-chat). `CLOUDFLARE_ACCOUNT_ID` trengs bare hvis du har flere Cloudflare-kontoer.
4. **Actions → Claude-chat → Run workflow.** Den legger ut serveren, lagrer nøklene på Cloudflare og skriver adressen i `chat-config.json`. Appen finner den automatisk.

**Robot (steg 2) – TØRRKJØRING** (`ordre/`, `js/robot.js`): Når det kommer et BUY-signal på 1t eller 4t, kan du trykke «Send til roboten» under AI-analysen. Din egen ordre-server på Cloudflare regner ut signalet *på nytt* fra Kraken-data. Den sjekker 2 %-regelen, maksbeløpet (200 €), maks 3 åpne handler og at prisen ikke har løpt fra signalet. Så viser den ordren, og du godkjenner med PIN. Stop-loss legges alltid hos Kraken, og serveren følger med hvert minutt for take-profit.
- **Tørrkjøring er standard:** ordren sendes til Kraken med `validate=true` (Kraken sjekker den, men legger den aldri inn), eller simuleres helt uten Kraken-nøkkel. Resultatene vises i Journal → Robot-handler.
- **Sikkerhet:** Hver forespørsel signeres av en nøkkel som bare finnes på telefonen din (kan ikke kopieres ut), og ordre krever PIN. 5 feil PIN eller 3 tap på rad stopper roboten. Bare BUY på spot, ingen belåning. Kraken-nøkkelen ligger bare på serveren, **uten uttaksrett**.
- **Ekte ordre** krever at `LIVE_ORDRE = "ja"` settes i `ordre/wrangler.toml`. Gjør det først når papirhandelen og tørrkjøringen har vist gode resultater.

Oppsett av roboten (én gang):
1. **Appen:** Innstillinger → Robot → velg PIN → «Lag ordre-nøkkel» → «Kopier ordre-nøkkel».
2. **GitHub secret** `ORDRE_NOKKEL`: lim inn det du kopierte.
3. **Cloudflare:** gratis konto på dash.cloudflare.com, åpne *Workers & Pages* én gang. *My Profile → API Tokens → Create Token → Edit Cloudflare Workers*. Lagre som secret `CLOUDFLARE_API_TOKEN`.
4. **Kraken (valgfritt i tørrkjøring):** Kraken Pro → Settings → API → Create API key. Huk av **bare** *Query Funds*, *Query Open Orders & Trades*, *Query Closed Orders & Trades*, *Create & Modify Orders* og *Cancel/Close Orders*. **Aldri** *Withdraw Funds*. Lagre som secrets `KRAKEN_API_KEY` og `KRAKEN_API_SECRET`.
5. **Actions → Ordre-server → Run workflow.** Den tester koden, lager lagring (KV), legger ut serveren og skriver adressen i `ordre-config.json`. Appen finner den automatisk.

Tester: `cd ordre && npm test` (falsk Kraken; signaturen er sjekket mot Krakens eget eksempel).

**AI-radar** (`events()` i `js/analysis.js`) ser etter: RSI under 30 / over 70, brudd gjennom motstand/støtte med volum, volum over 2,5× snittet, trendskifte og oppsett som nærmer seg et signal. Det er *ikke* kjøpssignaler. Varslene (`notifier/check.js`) sender BUY/SELL for alle 10 myntene på 1t og 4t, og radaren på 4t samlet i ett varsel per candle (samme hendelse tidligst igjen etter 6 candles). Myntene står i `js/coins.js`.

| Funksjon | Hvor i koden |
|---|---|
| Henter candles og live-pris fra Kraken (offentlig) | `js/kraken.js` |
| Candlestick-chart med MA50, volum, støtte/motstand og RSI | `js/chart.js` |
| RSI (14), MA50, ATR, volum, pivot-punkter, støtte/motstand | `js/indicators.js` |
| Analyse som gir BUY / SELL / WAIT med begrunnelse | `js/analysis.js` |
| Risikokalkulator (maks 2 %), simulerte handler, signallogg, backtest | `js/app.js` |
| Design (mørkt, tilpasset iPhone) | `css/style.css` |
| Demodata når Kraken ikke kan nås | `js/demo.js` |
| App-modus: virker uten nett, melding om ny versjon, push-varsler | `sw.js` |
| Automatisk sjekk hvert 15. min + varsel ved BUY/SELL | `notifier/check.js`, `.github/workflows/varsler.yml` |

### Slik bestemmer analysen seg

1. **Den bruker bare lukkede candles.** Candlen som fortsatt pågår, blir ignorert.
2. **Markedsretning:** pris over eller under MA50, MA50-helning og prisstruktur (høyere eller lavere topper og bunner).
3. **Momentum:** RSI over eller under 50, og om RSI og prisen stiger eller faller.
4. **Trigger (påkrevd):**
   - *Brudd:* candlen lukker tydelig over motstand (eller under støtte), med sterk candle og minst 1,5x snittvolum.
   - *Reversering:* prisen tester støtte eller motstand (også MA50), lager en reverseringscandle (hammer eller engulfing) og RSI snur.
5. **Poeng (0–100 %):** trend, MA50, struktur, RSI, volum, trigger og risiko/belønning.
6. **Trendfiltre (fra v1.9):** Ingen handel i sidelengs marked, og trenden på høyere tidsramme (15m→1t, 1t→4t, 4t→1d) må peke samme vei.
7. **Sikkerhetssjekker:** Er noe av dette tilfellet, blir svaret **WAIT**:
   - risiko/belønning *etter gebyrer* under 1:1,5
   - RSI overkjøpt ved BUY eller oversolgt ved SELL
   - signalet går mot trenden eller momentumet
   - for lite volum
   - sikkerhet under 60 %

En enkelt grønn eller rød candle gir **aldri** signal alene. Det er også testet automatisk.

**Spot:** SELL betyr å selge BTC du allerede eier. Appen shorter aldri.

### Viktig om gebyrer
Kraken Pro tar omtrent 0,25 % (maker) til 0,40 % (taker) per handel, altså 0,5–0,8 % tur-retur. På 15 minutter beveger BTC seg ofte bare 0,2–0,4 % per candle. Analysen regner derfor risiko/belønning **etter gebyrer**, og den svarer ofte **WAIT**. Det er med vilje: en handel der gebyrene spiser gevinsten, er en dårlig handel. Du kan endre gebyret i risikokalkulatoren.

---

## Slik tester du på iPhone

Appen er bare vanlige filer (HTML, CSS og JavaScript). Ingenting må installeres. Den må likevel ligge på en nettadresse med `https://`. Den enkleste gratisløsningen er **GitHub Pages**:

1. Lag en gratis konto på github.com, gjerne fra Safari på iPhonen.
2. Lag et nytt repository som heter `mario-ai-trader` og velg **Public**.
3. Last opp alle filene og mappene i dette prosjektet: **Add file → Upload files**.
4. Gå til **Settings → Pages**. Under *Source* velger du `Deploy from a branch`, deretter `main` og `/ (root)`, og trykker **Save**.
5. Etter 1–2 minutter er appen klar på `https://<brukernavn>.github.io/mario-ai-trader/`.
6. Åpne adressen i **Safari**, trykk **Del**-knappen og velg **Legg til på Hjem-skjerm**. Nå starter appen som en egen app.

> Claude kan pushe prosjektet til GitHub for deg hvis du kobler et repository til denne økten.

**Demomodus:** Legg `#demo` på slutten av adressen. Da brukes tilfeldige priser i stedet for Kraken, for å teste uten nett. Appen bytter også automatisk til demodata med et gult varsel hvis den ikke får kontakt med Kraken.

### Teste på en PC/Mac (valgfritt)
```bash
cd mario-ai-trader
python3 -m http.server 8000      # åpne http://localhost:8000
node tests/run-tests.js          # kjører de automatiske testene
```

### Sjekkliste for første test
- [ ] Prisen øverst oppdateres, og statusen viser grønn **Live**.
- [ ] Chartet viser candles, gul MA50-linje, volum og RSI. Dra sideveis og trykk på en candle.
- [ ] AI-analysen viser BUY/SELL/WAIT med begrunnelse og «Hva jeg følger med på».
- [ ] Skriv inn kontostørrelse i risikokalkulatoren og sjekk at maks tap er ≤ 2 %.
- [ ] Trykk **Simuler handel…** og godkjenn. Handelen dukker opp under *Simulerte handler*.
- [ ] Trykk **Kjør backtest** for å se hvordan strategien ville gjort det de siste ~7 dagene.

### Når du endrer koden
Appen lagrer filene sine på telefonen. Etter en endring må du øke `VERSION` øverst i `sw.js` (f.eks. `v1.2` → `v1.3`). Da viser appen «En ny versjon av appen er klar» med en **Oppdater**-knapp.

**Uten nett:** Appen åpnes fortsatt og viser sist lagrede priser med et gult varsel. Når nettet er tilbake, oppdaterer den seg selv innen ett minutt.

### Strategiforskning (v1.9)
Strategien er testet på **10 mynter** (BTC, ETH, SOL, XRP, ADA, DOT, LINK, LTC, DOGE, AVAX) på 1t og 4t med gebyrer. Reglene ble justert bare på de 5 første (*trening*). De 5 siste (*kontroll*) ble brukt til å sjekke at forbedringen er ekte.

| Strategi | Trening | Kontroll |
|---|---|---|
| v1 (gammel) | 20 handler, 25 % treff, **−3,7 R** | 23 handler, 37 % treff, +2,3 R |
| v1.9 (trendfiltre) | 11 handler, 38 % treff, **+3,0 R** | 15 handler, 55 % treff, **+9,4 R** |

Testet, men ikke tatt i bruk: bredere stop-loss (liten effekt), bare BUY (ustabil), mykere reverseringsregel (ingen effekt).

**Take-profit (v1.11):** Testet uten tidsgrense, slik simulerte handler virker i appen.

| Utgang | Trening | Kontroll | Første halvdel | Andre halvdel |
|---|---|---|---|---|
| Mål ved nærmeste motstand (maks 3 R) | +5,1 R | +11,5 R | +1,9 R | +14,7 R |
| **Fast mål 3 R (ny standard)** | **+7,6 R** | **+15,0 R** | **+3,9 R** | **+18,7 R** |
| Trailing stop etter +2 R | +9,2 R | +9,5 R | +0,5 R | +18,2 R |

Analysen krever fortsatt minst 1:1,5 etter gebyrer fram til nærmeste motstand før den gir signal. Den sier fra hvis en motstand ligger før målet.

**Ærlige forbehold:** Testperioden er kort (~120 dager på 4t, ~30 dager på 1t), og markedet falt mye i den. 22 av 26 signaler var SELL, og det meste av gevinsten kom i andre halvdel av perioden. Papirhandel fremover er den egentlige testen.

**Inngang på 15m etter 4t-signal (testet, ikke tatt i bruk):** 4t-signalet ga retning, stop-loss og mål. 15m ble brukt til å vente på en bedre inngangspris i opptil 24 timer. 15m-candles ble bygget av enkelthandler fra Kraken (`tools/inngang15m.js`).

| Inngang | Handler | Alle | Trening | Kontroll | 1. halvdel | 2. halvdel |
|---|---|---|---|---|---|---|
| **Kjøp ved signalet (dagens)** | 19/19 | **+21,3 R** | **+6,3 R** | **+15,0 R** | +5,2 R | **+16,2 R** |
| Limit 0,25 ATR bedre | 17/19 | +18,1 R | +4,5 R | +13,6 R | +6,5 R | +11,6 R |
| Limit 0,5 ATR bedre | 14/19 | +15,0 R | +6,3 R | +8,7 R | +1,6 R | +13,4 R |
| Limit 1 ATR bedre | 11/19 | +12,5 R | +1,4 R | +11,1 R | +3,9 R | +8,6 R |
| 15m-tilbakefall + snu | 16/19 | +17,1 R | +5,1 R | +12,0 R | +4,6 R | +12,5 R |

Bedre pris ga mer per handel, men de beste handlene kom aldri tilbake til den bedre prisen og ble misset. Det kostet mer enn det ga.

Gjenta forskningen:
```bash
node tools/hent-data.js data
node tools/forskning.js data '{}' detaljer                  # dagens strategi
node tools/forskning.js data '{"htf":false}'                 # uten trendfilter på høyere tidsramme
NODE_USE_ENV_PROXY=1 node tools/inngang15m.js                # 15m-inngang etter 4t-signal (tar noen minutter)
```
I appen: **Test på 10 mynter** under *Test strategien på historikk*.

### Varsler
GitHub Actions kjører `notifier/check.js` hvert 15. minutt. Den bruker samme analyse som appen, på 1t og 4t, og sender push-varsel ved nye BUY/SELL-signaler.
Det trengs én *secret* i GitHub (**Settings → Secrets and variables → Actions**):
- `VARSEL_NOKKEL`: varsel-nøkkelen du kopierer fra appen (kortet **Varsler**). Telefonen lager nøklene selv, så den private nøkkelen ligger aldri i koden.

Test: **Actions → Varsler → Run workflow**. Tidsrammene endres i `.github/workflows/varsler.yml` (`TIMEFRAMES`).
Merk: GitHub stopper planlagte kjøringer hvis repositoriet ikke har hatt aktivitet på 60 dager. Da trykker du **Enable workflow** under Actions.

---

## Plan for videre utvikling (steg for steg)

| Steg | Innhold | Status |
|---|---|---|
| 1 | Offentlig data, chart, indikatorer, analyse, risikokalkulator, papirhandel, logg, backtest | ✅ v1 |
| 1b | Valg av tidsramme (15m / 1t / 4t), egen signallogg per tidsramme | ✅ |
| 1c | Fullverdig web-app: oppstartsskjerm, åpnes uten nett med sist lagrede data, melding når ny versjon er klar | ✅ |
| 1d | Push-varsler til iPhonen ved BUY/SELL på 1t og 4t (GitHub Actions) | ✅ |
| 1e | Strategiforskning på 10 mynter: trendfiltre, «Test på 10 mynter» i appen | ✅ |
| 1f | Take-profit = 3 R (testet mot trailing stop) | ✅ |
| 2b | Robot i tørrkjøring: egen ordre-server, PIN + enhetsnøkkel, stop-loss hos Kraken, 2 %-regel og maksgrenser på serveren | ✅ v1.19 |
| 1k | Alle 10 mynter i hovedvisningen, nytt design (hero, sikkerhetsring, nedtelling), signalpiler og TP/SL-soner i chartet, statistikk med kontokurve, guide | ✅ v1.18 |
| 1j | Testet 15m-inngang etter 4t-signal: dagens inngang er best | ✅ |
| 1i | Claude-chat via egen server (Cloudflare Worker), innebygd assistent som reserve | ✅ |
| 1h | Mario AI chat-assistent i AI-fanen; AI-analysen tilbake på Hjem | ✅ |
| 1g | 5 faner (Hjem, AI, Skanner, Journal, Innstillinger), markedsskanner for 10 mynter og AI-radar med varsler | ✅ |
| 2 | Papirhandel i 2–4 uker. Juster reglene i `analysis.js` (`CFG`) ut fra signalloggen og backtesten | Neste |
| 4 | Ekte AI-tekstanalyse med Claude: en server sender indikatorene til Claude API og viser en skriftlig vurdering. API-nøkkelen ligger **kun på serveren** | |
| 5 | Ekte ordre: sett `LIVE_ORDRE = "ja"` (koden er klar, men testes først med et lite beløp) | Bare hvis papirhandel og tørrkjøring viser gode resultater |

**Om «AI» i v1:** Analysen er en regelbasert motor som veier sammen mange indikatorer. Hver beslutning kan forklares og testes. Ekte språkmodell-analyse (steg 4) krever en server, fordi API-nøkler aldri skal ligge i nettleseren.

---

*Dette er et hjelpemiddel, ikke finansiell rådgivning. Krypto er svært volatilt, og du kan tape hele innsatsen.*
