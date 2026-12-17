/*
 * Mario Fotball – trening, søvn og kosthold for fotballspillere.
 * Alt lagres lokalt på telefonen (localStorage). Ingen konto, ingen server.
 */
(function () {
  'use strict';
  const VER = 'f3.7';
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const nb = (n, d = 0) => Number(n).toLocaleString('nb-NO', { minimumFractionDigits: d, maximumFractionDigits: d });

  // ---------- datoer (lokal tid) ----------
  const key = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const today = () => key(new Date());
  const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return key(d); };
  const dayName = k => new Date(k + 'T12:00').toLocaleDateString('nb-NO', { weekday: 'short' }).replace('.', '');
  const longDate = k => new Date(k + 'T12:00').toLocaleDateString('nb-NO', { weekday: 'long', day: 'numeric', month: 'long' });

  // ---------- lagring ----------
  const LS = 'mf.v1';
  const blank = () => ({ profil: { navn: 'Mario', fodt: '2007-12-13', aar: 2007, vekt: null, pos: 'Høyre ving', klubb: 'Rana FK', liga: 'PostNord-ligaen', fot: 'Høyre', mal: '', kamp: '' }, dager: {}, okter: [], rek: {} });
  let D;
  try { D = Object.assign(blank(), JSON.parse(localStorage.getItem(LS) || 'null') || {}); } catch { D = blank(); }
  const save = () => localStorage.setItem(LS, JSON.stringify(D));
  if (!D.profil.v3) { // fødselsdato 13.12.2007
    if (!D.profil.fodt && (!D.profil.aar || D.profil.aar === 2007)) { D.profil.fodt = '2007-12-13'; D.profil.aar = 2007; }
    D.profil.v3 = true; localStorage.setItem(LS, JSON.stringify(D));
  }
  if (!D.profil.v2) {
    const p = D.profil;
    Object.assign(p, { aar: p.aar || 2007, pos: p.pos && p.pos !== 'Ving' ? p.pos : 'Høyre ving', klubb: p.klubb || 'Rana FK', liga: p.liga || 'PostNord-ligaen', fot: p.fot || 'Høyre', kamp: p.kamp || '', v2: true });
    localStorage.setItem(LS, JSON.stringify(D));
  }
  if (!Array.isArray(D.kamper)) D.kamper = [];
  if (!Array.isArray(D.whoopSkip)) D.whoopSkip = [];
  if (!Array.isArray(D.mfSjekket)) D.mfSjekket = [];
  // Mario oppga selv sesongen 2026: 1 assist i serien og 1 i NM (fotball.no registrerer ikke assist)
  if (!D.assist) D.assist = { 2026: { serie: 1, nm: 1 } };
  if (!D.tilsk) D.tilsk = { omega3: true, magnesium: true, kreatin: true, vitd: true };
  const day = (k = today()) => (D.dager[k] = D.dager[k] || {});
  const peek = k => D.dager[k] || {};

  function toast(t) {
    const el = $('toast'); el.textContent = t; el.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 2400);
  }
  function confetti() {
    const em = ['⚽', '🏆', '⭐', '🔥', '💪'];
    for (let i = 0; i < 18; i++) {
      const s = document.createElement('span'); s.className = 'confetti'; s.textContent = em[i % em.length];
      s.style.left = Math.random() * 100 + 'vw'; s.style.animationDelay = Math.random() * .4 + 's';
      document.body.appendChild(s); setTimeout(() => s.remove(), 2200);
    }
  }

  // ---------- profil-avledet ----------
  const alder = () => {
    const f = D.profil.fodt; if (!f) return D.profil.aar ? new Date().getFullYear() - D.profil.aar : null;
    const n = new Date(), [y, m, d] = f.split('-').map(Number);
    return n.getFullYear() - y - (n.getMonth() + 1 < m || (n.getMonth() + 1 === m && n.getDate() < d) ? 1 : 0);
  };
  const bursdag = () => { const f = D.profil.fodt; return !!f && f.slice(5) === today().slice(5); };
  const sovnMal = () => { const a = alder(); return a != null && a <= 17 ? 9 : 8.5; }; // idrettsutøvere: 8–10 t
  // svak fot: «svak fot» i tekstene blir «venstre fot» når du er høyrebeint
  const svak = () => D.profil.fot === 'Høyre' ? 'venstre' : D.profil.fot === 'Venstre' ? 'høyre' : '';
  const sf = t => { const w = svak(); return w ? t.replace(/svak fot/gi, `${w} fot`).replace(/svakfot/gi, `${w}fot`) : t; };
  const ving = () => /ving/i.test(D.profil.pos || '');

  // ---------- WHOOP-data (hentet via WHOOP-koblingen, lagret på telefonen) ----------
  const WD = () => (D.whoop && D.whoop.data) || {};
  const wFinn = (liste, k) => (WD()[liste] || []).find(x => x.dato === k) || null;
  const wRest = (k = today()) => wFinn('restitusjon', k);
  const wSovn = k => wFinn('sovn', k);
  const sovnTimer = k => { const d = peek(k), w = wSovn(k); return d.sovn ? d.sovn.t : w ? w.timer : d.sjekk ? d.sjekk.sovn : null; };
  const protMal = () => D.profil.vekt ? Math.round(D.profil.vekt * 1.6) : 100;
  const VANN_MAL = 10;

  // ---------- belastning (økt-RPE: minutter × hvor hardt) ----------
  const load = o => o.min * o.rpe;
  function loadSum(fra, til) { // dager siden: fra (inkl.) .. til (ekskl.)
    const a = daysAgo(til - 1), b = daysAgo(fra);
    return D.okter.filter(o => o.dato >= a && o.dato <= b).reduce((s, o) => s + load(o), 0);
  }
  function acwr() {
    if (!D.okter.length) return null;
    const first = D.okter.reduce((m, o) => o.dato < m ? o.dato : m, today());
    if (first > daysAgo(14)) return null; // trenger minst 2 uker
    const akutt = loadSum(0, 7), kronisk = loadSum(0, 28) / 4;
    return kronisk ? akutt / kronisk : null;
  }

  // ---------- klar-score ----------
  function score(k = today()) {
    const s = peek(k).sjekk; if (!s) return null;
    const sc = v => (v - 1) / 4 * 100;
    let x = .30 * clamp(s.sovn / sovnMal(), 0, 1) * 100 + .12 * sc(s.kval) + .18 * sc(s.energi) + .25 * sc(s.stol) + .15 * sc(s.humor);
    const r = acwr(); if (r && r > 1.5) x -= 10;
    return Math.round(clamp(x, 0, 100));
  }
  const ANB = {
    hi: ['Klar for hard økt 💪', 'Kroppen er klar. Kjør på med høy intensitet – sprint, kamp eller tøff trening.'],
    mid: ['Moderat økt 👍', 'Tren, men hold litt igjen: teknikk, pasninger og korte sprinter med god pause.'],
    lo: ['Restitusjonsdag 🧘', 'Kroppen trenger hvile. Lett jogg, tøying, mobilitet eller rolig ballteknikk. Legg deg tidlig i kveld.'],
  };

  function streak() {
    let n = 0, i = peek(today()).sjekk ? 0 : 1;
    while (peek(daysAgo(i)).sjekk) { n++; i++; }
    return n;
  }

  // ---------- innhold ----------
  const SKALA = { kval: ['😫', '😕', '😐', '🙂', '🤩'], energi: ['🪫', '😴', '😐', '⚡', '🚀'], stol: ['🤕', '😣', '😐', '🙂', '💪'], humor: ['😞', '😕', '😐', '😊', '🔥'], skval: ['😫', '😕', '😐', '🙂', '🤩'] };
  const SKALA_TIPS = { stol: 'Mye vondt → helt fin' };
  const TYPER = [
    ['fotball', '⚽', 'Fotballtrening'], ['kamp', '🏟️', 'Kamp'], ['teknikk', '🎯', 'Teknikk alene'], ['fart', '⚡', 'Fart / sprint'],
    ['styrke', '🏋️', 'Styrke'], ['kondis', '🏃', 'Kondisjon'], ['restitusjon', '🧘', 'Restitusjon'],
  ];
  const RPE = ['', 'Veldig lett', 'Lett', 'Lett', 'Moderat', 'Litt hardt', 'Hardt', 'Hardt', 'Veldig hardt', 'Ekstremt hardt', 'Maks – alt du har'];
  const UTF = [
    ['Triksing', 'Triks så mange ganger du klarer på 3 forsøk. Logg rekorden under Trening → Rekorder.'],
    ['100 svakfot-pasninger', 'Spill 100 pasninger mot en vegg med svak fot. Bruk innsiden, og se på ballen når du treffer.'],
    ['Førsteberøring 5 × 20', 'Spill mot vegg, ta imot med én berøring til siden og spill tilbake. 5 runder à 20, bytt fot hver runde.'],
    ['Kjegle-dribling', 'Sett opp 6 kjegler (eller sko) med 1 m mellomrom. Drible gjennom 10 ganger – bare innsiden, så bare utsiden.'],
    ['Avslutning 30 skudd', '15 skudd med hver fot fra kanten av sekstenmeteren. Sikt i hjørnene, ikke på keeperen.'],
    ['Sprintstart 8 × 10 m', '8 eksplosive sprinter på 10 m fra ulike startstillinger. Full pause (ca. 1 min) mellom hver.'],
    ['Kjernestyrke', '3 runder: 40 sek planke, 30 sek sideplanke hver side, 15 «dead bugs». Sterk kjerne = bedre balanse i duell.'],
    ['Se en proff', 'Se 10 min av en kamp og følg BARE én spiller i din posisjon. Hvor står hen når laget har ballen? Når laget mister den?'],
    ['Ballmestring 10 min', 'Sålerulle, «toe taps», V-dra og innside–utside. 30 sek hver, så fort du kan uten å miste kontroll.'],
    ['Lange pasninger', '20 lange pasninger (25–35 m) til en kompis eller et mål. Treff ballen litt under midten, len deg litt bakover.'],
    ['Mobilitet 15 min', 'Hofter, lyske, hamstring og ankler. Fotballspillere med god mobilitet får færre skader.'],
    ['Keepy-up med svak fot', 'Triks bare med svak fot. Slå rekorden din fra forrige gang!'],
    ['Skanning', 'På trening i dag: se deg over skulderen FØR du får ballen – minst 2 ganger hver gang. Proffene gjør det 6–8 ganger på 10 sek.'],
    ['Spenst', '3 × 8 knebøyhopp og 3 × 6 utfallshopp hver side. Land mykt og kontrollert.'],
  ];
  // Ekstra for vinger – blandes inn annenhver dag
  const UTF_VING = [
    ['Innlegg i fart', '20 innlegg med høyre fot etter en kort dribling i fart: 10 tidlige innlegg fra kanten av sekstenmeteren, 10 fra dødlinja. Sikt på første og bakre stolpe.'],
    ['Cutback', 'Drible til dødlinja og legg ballen skrått tilbake til straffemerket. 15 repetisjoner – den farligste pasningen en ving har.'],
    ['Inn i banen på svak fot', 'Fra høyre kant: vend inn i banen og avslutt eller slå pasning med svak fot. 15 ganger. Gjør deg uforutsigbar for backen!'],
    ['Gjentatte sprinter', '2 serier med 6 × 30 m sprint, 20 sek pause mellom hver og 3 min mellom seriene. Vinger har mest høyintensiv løping på laget.'],
    ['1 mot 1 langs linja', 'Mot en kompis eller kjegle: fart mot backen, finte, akselerer forbi på utsiden. 10 med kroppsfinte, 10 med tempoveksling.'],
    ['Hjemløp', '6 × 40 m sprint tilbake til egen halvdel rett etter et «balltap» (start på signal). Gode vinger jobber begge veier.'],
  ];
  const OVELSER_VING = {
    'Ving (din posisjon)': [
      ['Innlegg i fart', 'Middels', 'Kort dribling i fart langs linja, så innlegg med høyre fot. Varier: tidlig innlegg bak forsvarslinja, lavt hardt innlegg, og innlegg til bakre stolpe. 3 × 8.'],
      ['Cutback fra dødlinja', 'Middels', 'Kom til dødlinja, se opp, legg ballen tilbake til straffemerket eller kanten av sekstenmeteren. Lavt og fast – 15 repetisjoner.'],
      ['Inn i banen på svak fot', 'Avansert', 'Fra høyre side: drible inn i banen og avslutt med svak fot mot lengste hjørne. Backen må ikke kunne «vise deg» ut mot linja hver gang.'],
      ['1 mot 1 mot back', 'Avansert', 'Angrip backen i fart. Bruk tempoveksling (sakte → eksplosiv) og en finte før du går forbi. 10 forsøk hver side.'],
      ['Gjentatte sprinter (RSA)', 'Avansert', '2 × 6 × 30 m med 20 sek pause. Måler evnen til å sprinte igjen og igjen – akkurat det en ving gjør i 90 minutter.'],
      ['Løp i bakrom', 'Middels', 'Med en pasningsspiller: buet løp bak backen på signal, ta imot i fart med første berøring framover. Pass på offside-linja.'],
    ],
  };
  const OVELSER = {
    'Førsteberøring': [
      ['Vegg-touch', 'Lett', 'Spill mot vegg fra 5 m. Ta imot med innsiden og legg ballen ut til siden i én bevegelse. 3 × 2 min.'],
      ['Luftballer', 'Middels', 'Kast ballen opp og ta den ned med lår, vrist og bryst. Målet er at den skal ligge død på bakken etter 1 berøring.'],
      ['Åpen kropp', 'Avansert', 'Med en kompis: ta imot med bakerste fot og vend opp i samme berøring. Se deg over skulderen før ballen kommer.'],
    ],
    'Pasning': [
      ['Svakfot-vegg', 'Lett', '100 pasninger med svak fot mot vegg. Låst ankel, standfot peker mot målet.'],
      ['Én-touch trekant', 'Middels', 'Tre spillere i trekant, bare én berøring. Bytt retning hvert minutt.'],
      ['Diagonalen', 'Avansert', 'Lange crossballer 30–40 m mot et lite mål (kjegle). Tell treff av 20.'],
    ],
    'Avslutning': [
      ['Hjørnene', 'Lett', 'Sett kjegler i hjørnene innenfor stolpene. 20 skudd med innsidebredside – presisjon før kraft.'],
      ['Første-gangs avslutning', 'Middels', 'Spill ballen mot vegg/kompis og avslutt direkte på returen. 10 med hver fot.'],
      ['Under press', 'Avansert', 'Dribl forbi en kjegle i fart og avslutt innen 2 berøringer. Ta tiden: under 4 sek fra start.'],
    ],
    'Dribling': [
      ['Kjegleslalåm', 'Lett', '6 kjegler, 1 m mellomrom. Innsiden, utsiden, sålen. Øk tempoet hver runde.'],
      ['1 mot 1-finter', 'Middels', 'Øv på stepover, kroppsfinte og Cruyff-vending mot en kjegle. 10 av hver, begge veier.'],
      ['Boks-dribling', 'Avansert', '5 × 5 m boks. Hold ballen inne i 30 sek mens en kompis prøver å ta den.'],
    ],
    'Fart & spenst': [
      ['Reaksjonsstart', 'Lett', 'Ligg på magen, spring 10 m på signal. 8 repetisjoner, full pause.'],
      ['Flygende 20', 'Middels', '20 m tilløp, så 20 m maks fart. 5 reps. Ta tiden på mobilen.'],
      ['Retningsendring', 'Avansert', '5-10-5-testen: sprint 5 m, snu, 10 m, snu, 5 m. Lav kropp i vendingen.'],
    ],
    'Styrke': [
      ['Kroppsvekt-runde', 'Lett', '3 runder: 15 knebøy, 10 utfall per bein, 10 armhevinger, 30 sek planke.'],
      ['Nordic hamstring', 'Middels', '3 × 5 med en kompis som holder anklene. Senk deg sakte – forebygger strekk bak i låret!'],
      ['Copenhagen-planke', 'Avansert', 'Sideplanke med øverste bein på en benk. 3 × 20 sek per side. Forebygger lyskeskader.'],
    ],
  };
  const REKORDER = [
    ['triks', 'Triksing (antall)', 'høy', '⚽'], ['triksSvak', 'Triksing svak fot', 'høy', '🦶'], ['sprint10', '10 m sprint (sek)', 'lav', '🚀'], ['sprint30', '30 m sprint (sek)', 'lav', '⚡'],
    ['vegg1min', 'Veggpasninger på 1 min', 'høy', '🧱'], ['planke', 'Planke (sek)', 'høy', '🧱'],
  ];
  const MALTIDER = [['frokost', 'Frokost', 'Første drivstoff før økt'], ['lunsj', 'Lunsj', ''], ['mellom', 'Mellommåltid', 'Frukt, yoghurt, brødskive'],
    ['for', 'Før trening', '1–2 t før'], ['etter', 'Etter trening', 'Innen 1 time'], ['middag', 'Middag', 'Protein + karbo + grønt'],
    ['kveld', 'Kveldsmat', 'Protein før søvn – skyr, kesam, brødskive']];
  // Vanlig norsk ukeskost per porsjon: [navn, protein g, ikon, karbo g, kcal] – omtrentlige verdier (Matvaretabellen-nivå)
  const MAT_KAT = {
    'Frokost & kveldsmat': [['Egg', 6, '🥚', 0, 80], ['Havregryn 1 dl', 5, '🥣', 21, 130], ['Brødskive m/ makrell i tomat', 9, '🐟', 15, 170], ['Brødskive m/ leverpostei', 6, '🥪', 16, 150],
      ['Brødskive m/ gulost', 8, '🧀', 15, 160], ['Brødskive m/ skinke/kalkun', 8, '🥪', 15, 120], ['Brødskive m/ egg', 10, '🍳', 15, 175], ['Brødskive m/ brunost', 5, '🧀', 18, 150],
      ['Brødskive m/ peanøttsmør', 8, '🥜', 17, 190], ['Brødskive m/ syltetøy', 4, '🍓', 25, 130], ['Knekkebrød m/ pålegg 2 stk', 5, '🍘', 14, 110], ['Naturell yoghurt 2 dl', 7, '🍶', 8, 130],
      ['Gresk yoghurt 2 dl', 14, '🍶', 8, 230], ['Skyr (beger)', 17, '🥣', 10, 120], ['Kesam 1 dl', 11, '🥣', 4, 70], ['Cottage cheese ½ boks', 13, '🥣', 2, 95],
      ['Müsli/granola 1 dl', 4, '🥣', 30, 200], ['Tunfisk (boks)', 25, '🐟', 0, 110]],
    'Middag': [['Kyllingfilet 150 g', 35, '🍗', 0, 165], ['Kjøttdeig 150 g (taco/spagetti)', 28, '🥩', 0, 300], ['Laks 150 g', 30, '🐟', 0, 300], ['Torsk / sei 150 g', 27, '🐟', 0, 120],
      ['Fiskekaker 3 stk', 14, '🐟', 12, 250], ['Fiskepinner 6 stk', 13, '🐟', 25, 300], ['Karbonader / burger 150 g', 28, '🍔', 3, 330], ['Svinekotelett / biff 150 g', 32, '🥩', 0, 280],
      ['Pølser 2 stk', 16, '🌭', 6, 360], ['Pølse i lompe/brød', 9, '🌭', 25, 300], ['Kyllingpålegg/kebabkjøtt 100 g', 22, '🥙', 2, 220], ['Pizza ½ frossenpizza', 26, '🍕', 75, 650],
      ['Taco 3 lefser/skjell m/ fyll', 30, '🌮', 60, 700], ['Pasta porsjon (kokt)', 12, '🍝', 75, 370], ['Ris porsjon (kokt)', 6, '🍚', 70, 320], ['Poteter 3 stk', 4, '🥔', 40, 200],
      ['Bønner/linser 1 dl', 8, '🫘', 15, 100], ['Grønnsaker (stor porsjon)', 3, '🥦', 10, 60], ['Egg i middag 2 stk', 12, '🍳', 0, 160], ['Saus (brun/hvit) 1 dl', 2, '🥫', 8, 90]],
    'Mellommåltid': [['Proteinbar', 20, '🍫', 20, 210], ['Proteinpudding', 20, '🍮', 10, 150], ['Sjokoladebar', 4, '🍫', 30, 260], ['Nøtter (håndfull)', 6, '🥜', 4, 180],
      ['Banan', 1, '🍌', 25, 105], ['Eple / appelsin', 0, '🍎', 15, 65], ['Rosiner (liten pakke)', 1, '🍇', 25, 100], ['Smoothie m/ yoghurt', 8, '🥤', 45, 250],
      ['Riskaker m/ pålegg 2 stk', 4, '🍘', 18, 110], ['Wienerbrød / bolle', 5, '🥐', 35, 280], ['Chips (liten pose)', 2, '🍟', 25, 270], ['Is (pinne/beger)', 3, '🍦', 25, 200]],
    'Drikke': [['Glass melk 2 dl', 7, '🥛', 9, 90], ['Sjokolademelk 0,5 l', 17, '🍫', 50, 350], ['Proteinshake (vann)', 25, '🥤', 3, 120], ['Kefir / Biola 2 dl', 7, '🥛', 9, 110],
      ['Restitusjonsdrikk (melk)', 20, '🥤', 30, 220], ['Havremelk 2 dl', 2, '🥛', 13, 90], ['Juice 2 dl', 1, '🧃', 20, 90], ['Sportsdrikk 0,5 l', 0, '🧃', 30, 120], ['Brus 0,5 l', 0, '🥤', 53, 210]],
  };
  // dagens behov: karbo fra Dagens drivstoff, kalorier = hvilestoffskifte (Mifflin-St Jeor) × aktivitet
  const AKT = { lav: 1.6, trening: 1.8, moderat: 1.75, hard: 1.95, kamp: 1.9, md1: 1.7, 'md+1': 1.75 };
  function kcalMal() {
    const kg = vekt(), cm = ((WD().kropp && WD().kropp.hoyde) || 1.8) * 100, a = alder() || 19;
    return Math.round((10 * kg + 6.25 * cm - 5 * a + 5) * (AKT[dagType()] || 1.8) / 50) * 50;
  }
  const karboMal = () => { const [a, b] = DAG[dagType()][1]; return [Math.round(a * vekt() / 10) * 10, Math.round(b * vekt() / 10) * 10]; };
  let matKat = 'Frokost & kveldsmat';
  const matListe = () => matKat === 'Mine' ? (D.egenMat || []) : MAT_KAT[matKat];

  // ---------- I DAG ----------
  const sjekk = { kval: 3, energi: 3, stol: 3, humor: 3, skval: 3 };
  function scales() {
    document.querySelectorAll('.scale').forEach(el => {
      const k = el.dataset.k;
      el.innerHTML = SKALA[k].map((e, i) => `<button type="button" data-v="${i + 1}" class="${sjekk[k] === i + 1 ? 'on' : ''}" aria-label="${i + 1}">${e}</button>`).join('');
      if (SKALA_TIPS[k]) el.title = SKALA_TIPS[k];
    });
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('.scale button'); if (!b) return;
    sjekk[b.parentElement.dataset.k] = +b.dataset.v; scales();
  });

  // ---------- sesong og kampdag (PostNord-ligaen: april–oktober) ----------
  const MD = {
    0: ['Kampdag ⚽', 'Stort karbo-måltid 3–4 t før, drikk godt, aktiv oppvarming. Tenk på dine 3 første aksjoner: tidlig 1 mot 1, et løp i bakrom, et hjemløp.'],
    1: ['Dagen før kamp (MD-1)', 'Kort og raskt: aktivering, korte sprinter, dødballer. Lav belastning. Legg deg tidlig – denne natten og natten før teller.'],
    2: ['MD-2', 'Moderat økt: taktikk og pasningsspill. Unngå tunge bein. Spis karbo til middag.'],
    3: ['MD-3', 'Siste harde dag før kamp: høy fart, sprinter og eksplosivitet – kort og kvalitet.'],
    4: ['MD-4', 'Ukas tøffeste økt: styrke + høy intensitet. Godt tidspunkt for gjentatte sprinter.'],
  };
  const MDP = { 1: ['Dagen etter kamp (MD+1)', 'Restitusjon: rolig sykkel/jogg 20 min, tøying, mye vann og protein. Har du spilt over 60 min: ingen hard trening.'], 2: ['MD+2', 'Fortsatt restitusjon eller lett teknikk. Kroppen trenger ca. 48–72 t etter en kamp.'] };
  // alle kampdatoer: terminliste fra fotball.no + dato under Profil + loggede kamper
  const dagDiff = k => Math.round((new Date(k + 'T12:00') - new Date(today() + 'T12:00')) / 864e5);
  // terminliste: kalenderen fra fotball.no + kommende kamper fra lagets kampliste (samme data som MinFotball)
  const fixKamper = () => {
    const a = ((D.fix && D.fix.kamper) || []).slice(), dager = new Set(a.map(k => k.start.slice(0, 10)));
    ((D.mf && D.mf.kamper) || []).filter(k => !k.res && k.dato >= today() && !dager.has(k.dato))
      .forEach(k => a.push({ start: `${k.dato}T${k.tid || '00:00'}`, heldag: !k.tid, tittel: `${k.hjemme.navn} - ${k.borte.navn}`, sted: k.bane }));
    return a.sort((x, y) => x.start.localeCompare(y.start));
  };
  function kampDiff() {
    const datoer = new Set(fixKamper().map(k => k.start.slice(0, 10)));
    if (D.profil.kamp) datoer.add(D.profil.kamp);
    D.kamper.forEach(k => datoer.add(k.dato));
    xpsOkter().filter(e => XPS_KAMP.test(e.tittel)).forEach(e => datoer.add(e.start.slice(0, 10)));
    let neste = null, siste = null;
    datoer.forEach(d => { const x = dagDiff(d); if (x >= 0 && (neste == null || x < neste)) neste = x; if (x < 0 && (siste == null || x > siste)) siste = x; });
    return { neste, siste };
  }
  const naaMinus3 = () => { const n = new Date(Date.now() - 3 * 36e5); return `${key(n)}T${String(n.getHours()).padStart(2, '0')}:${String(n.getMinutes()).padStart(2, '0')}`; };
  const nesteFix = () => { const ns = naaMinus3(); return fixKamper().find(k => k.start >= ns); };
  const motFra = tittel => { const kl = (D.profil.klubb || 'Rana').replace(/\s*(FK|IL|FC|BK)$/i, '').trim().toLowerCase(); const [a = '', b = ''] = String(tittel).split(/\s+[-–]\s+/); const hjemme = a.toLowerCase().includes(kl); return { hb: hjemme ? 'H' : 'B', mot: (hjemme ? b : a).trim() || tittel }; };
  function kampInfo() {
    const { neste, siste } = kampDiff(), nf = nesteFix();
    const mot = nf && dagDiff(nf.start.slice(0, 10)) === neste ? ` mot ${motFra(nf.tittel).mot}` : '';
    if (neste != null && neste <= 1) return { tittel: MD[neste][0] + mot, tekst: MD[neste][1], pill: neste === 0 ? 'I DAG' : 'i morgen' };
    if (siste != null && -siste <= 2) return { tittel: MDP[-siste][0], tekst: MDP[-siste][1], pill: 'Restitusjon' };
    if (neste != null && neste <= 4) return { tittel: MD[neste][0] + mot, tekst: MD[neste][1], pill: `om ${neste} d` };
    if (neste != null) { const d = new Date(); d.setDate(d.getDate() + neste); return { tittel: `Neste kamp om ${neste} dager${mot}`, tekst: 'Bygg form nå: 2–3 harde økter i uka, styrke og sprint. Hold søvnen stabil.', pill: longDate(key(d)).split(' ').slice(1).join(' ') }; }
    const m = new Date().getMonth() + 1;
    if (m >= 11 || m === 1 && new Date().getDate() < 5) return { tittel: 'Lavsesong 🏝️', tekst: 'Sesongen er over. Ta 2–3 uker med lett aktivitet, så bygg styrke og grunnform før oppkjøringen starter i januar. Perfekt tid for å jobbe med svak fot!', pill: 'Nov–des' };
    if (m <= 3) return { tittel: 'Oppkjøring 🏗️', tekst: 'Bygg motoren: kondisjon, styrke og fart. Øk belastningen gradvis (maks ca. 10 % per uke) for å unngå skader før seriestart i april.', pill: 'Jan–mar' };
    return { tittel: 'Sesong 🏆', tekst: 'Terminlisten hentes fra fotball.no. Du kan også legge inn neste kamp selv under Profil.', pill: 'Apr–okt' };
  }

  // ---------- heltidsspiller: dagstype, drivstoff, dagsplan og proff-tips ----------
  const vekt = () => D.profil.vekt || 70;
  function dagType() {
    const { neste, siste } = kampDiff();
    if (neste === 0) return 'kamp';
    if (neste === 1) return 'md1';
    if (siste === -1) return 'md+1';
    if (neste === 2) return 'moderat';
    if (neste === 3 || neste === 4) return 'hard';
    const m = new Date().getMonth() + 1;
    if (m >= 11 || (m === 1 && new Date().getDate() < 5)) return 'lav';
    return 'trening';
  }
  const DAG = {
    kamp: ['Kampdag', [6, 8], 'Fyll lagrene: karborike måltider hele dagen og et kampmåltid 3–4 t før avspark.'],
    md1: ['Dagen før kamp', [6, 8], 'Lad opp: ekstra karbo til alle måltider (pasta, ris, poteter, brød). Lett økt, tidlig i seng.'],
    'md+1': ['Dagen etter kamp', [6, 8], 'Fyll på igjen: karbo + protein til hvert måltid. Lett restitusjonsøkt.'],
    hard: ['Hard treningsdag', [5, 7], 'Mye energi trengs: karbo før og etter økta, protein jevnt gjennom dagen.'],
    moderat: ['Moderat dag', [4, 6], 'Normale porsjoner. Litt ekstra karbo til middag hvis det er kamp om to dager.'],
    trening: ['Treningsdag', [4, 6], 'Tilpass karbo etter økta: mer på harde dager, mindre på rolige.'],
    lav: ['Lavsesong', [3, 5], 'Rolig periode: litt mindre karbo, fortsatt mye protein, grønnsaker og fisk. Bygg vaner til oppkjøringen.'],
  };
  function renderDrivstoff() {
    const t = dagType(), [navn, [a, b], tekst] = DAG[t], kg = vekt();
    const k1 = Math.round(a * kg / 10) * 10, k2 = Math.round(b * kg / 10) * 10;
    $('ds-type').textContent = navn;
    $('ds-karbo').textContent = `${k1}–${k2} g`;
    $('ds-prot').textContent = `${Math.round(1.6 * kg)}–${Math.round(2.2 * kg)} g`;
    $('ds-maltid').textContent = `${Math.round(.3 * kg / 5) * 5}–${Math.round(.4 * kg / 5) * 5} g`;
    $('ds-tekst').innerHTML = `${esc(tekst)} <b>${k1}–${k2} g karbo</b> er omtrent ${Math.round(k1 / 75)}–${Math.round(k2 / 75)} store porsjoner pasta/ris (à ca. 75 g karbo).`
      + (D.profil.vekt ? '' : ' <i>Regnet ut fra 70 kg – legg inn vekten din under Profil.</i>');
    const pre1 = Math.round(1 * kg), pre3 = Math.round(3 * kg);
    $('kampdag-plan').innerHTML = [
      `<b>Dagen før og kampdagen:</b> ${Math.round(6 * kg)}–${Math.round(8 * kg)} g karbo per dag (6–8 g per kg).`,
      `<b>3–4 timer før avspark:</b> kampmåltid med ${pre1}–${pre3} g karbo – pasta/ris/poteter + litt magert protein. Lite fett og fiber (lett for magen).`,
      `<b>1 time før:</b> noe lett om du er sulten – banan, sportsdrikk eller en brødskive med syltetøy.`,
      `<b>Drikk</b> 5–7 ml per kg (ca. ${String(Math.round(6 * kg / 100) / 10).replace('.', ',')} l) de siste 2–4 timene.`,
      `<b>Pausen:</b> vann/sportsdrikk og gjerne gel eller banan – energien faller mot slutten av kampen.`,
      `<b>Etter kamp:</b> ca. ${kg} g karbo i timen de første 4 timene + 20–25 g protein hver 3.–4. time. Sjokolademelk er en god start.`,
    ].map(x => `<li>${x}</li>`).join('');
  }
  const PLAN = {
    lav: [['08:00', 'Opp – ut i dagslys 10–15 min'], ['08:30', 'Frokost med protein (egg, skyr, havregryn)'], ['10:30', 'Styrke + skadeforebygging (60 min)'], ['12:30', 'Lunsj'], ['14:00', 'Lur 20–30 min eller hvile'],
      ['16:00', 'Ballteknikk / venstre fot (45 min, rolig)'], ['18:00', 'Middag – fisk 2–3 ganger i uka'], ['21:00', 'Kveldsmat med protein (kesam/skyr)'], ['22:30', 'Skjerm av, dempet lys'], ['23:00', 'Sove (mål 8,5–9 t)']],
    trening: [['07:30', 'Opp – dagslys og et glass vann'], ['08:00', 'Frokost med karbo + protein'], ['10:00', 'Økt 1: styrke/forebygging eller fart'], ['12:00', 'Lunsj – fyll på etter økta'], ['13:30', 'Lur 20–30 min'],
      ['15:00', 'Mellommåltid 1–2 t før økt'], ['16:30', 'Økt 2: lagtrening / fotball'], ['18:30', 'Middag innen 1 time etter økt'], ['21:30', 'Kveldsmat med protein'], ['22:30', 'Skjerm av'], ['23:00', 'Sove']],
    kamp: [['', 'Sov ut – ikke sett vekkerklokke for tidlig'], ['', 'Karborik frokost'], ['−4 t', 'Kampmåltid (se Kosthold)'], ['−3 t', 'Rolig: musikk, visualiser 3 gode aksjoner'], ['−1,5 t', 'Oppmøte, drikk jevnt'],
      ['−1 t', 'Aktiv oppvarming (FIFA 11+ / lagets rutine)'], ['0', 'Avspark ⚽'], ['+0–1 t', 'Sjokolademelk / restitusjonsmåltid'], ['', 'Nedtrapping: dusj, dempet lys, ingen skjerm i sengen']],
    md1: [['08:00', 'Opp – dagslys'], ['08:30', 'Frokost – ekstra karbo'], ['11:00', 'Kort, rask økt: aktivering, korte sprinter, dødballer'], ['13:00', 'Lunsj – ekstra karbo'], ['14:00', 'Hvile / lur 20–30 min'],
      ['18:00', 'Middag: pasta/ris + protein'], ['21:00', 'Kveldsmat'], ['22:00', 'Skjerm av – rolig kveld'], ['22:30', 'Tidlig i seng']],
    'md+1': [['09:00', 'Sov ut etter kampen'], ['09:30', 'Stor frokost: karbo + protein'], ['11:00', 'Restitusjon: 20 min rolig sykkel/jogg + mobilitet'], ['12:30', 'Lunsj'], ['14:00', 'Lur'],
      ['18:00', 'Middag – mye karbo, protein og grønt'], ['21:00', 'Kveldsmat med protein'], ['22:30', 'Tidlig i seng']],
  };
  function renderDagsplan() {
    let t = dagType(), plan = PLAN[t] || PLAN[t === 'hard' || t === 'moderat' ? 'trening' : 'trening'];
    $('plan-pill').textContent = DAG[t][0];
    const n = new Date(), naa = `${String(n.getHours()).padStart(2, '0')}:${String(n.getMinutes()).padStart(2, '0')}`;
    // økter fra XPS i dag erstatter de generelle treningsradene
    const xi = xpsOkter().filter(e => e.start.slice(0, 10) === today() && !e.heldag);
    if (xi.length) {
      plan = plan.filter(p => !/^(Økt \d|Styrke \+|Ballteknikk|Kort, rask økt|Restitusjon:)/.test(p[1]))
        .concat(xi.map(e => [e.start.slice(11, 16), `📅 ${e.tittel}${e.slutt ? ` (til ${e.slutt.slice(11, 16)})` : ''}${e.sted ? ' · ' + e.sted : ''}`]))
        .sort((a, b) => (/^\d\d:\d\d$/.test(a[0]) ? a[0] : '99') .localeCompare(/^\d\d:\d\d$/.test(b[0]) ? b[0] : '99'));
    }
    let neste = plan.findIndex(p => /^\d\d:\d\d$/.test(p[0]) && p[0] > naa);
    const tf = TILSKUDD.filter(x => D.tilsk[x[0]] && ['kreatin', 'omega3', 'vitd'].includes(x[0])).map(x => x[2].split(' (')[0].toLowerCase().replace('vitamin d', 'vitamin D'));
    const mg = D.tilsk.magnesium, kof = D.tilsk.koffein && t === 'kamp';
    plan = plan.map(p => /frokost/i.test(p[1]) && tf.length ? [p[0], `${p[1]} · 💊 ${tf.join(', ')}`]
      : /skjerm av/i.test(p[1]) && mg ? [p[0], `${p[1]} · 💊 magnesium`] : /oppmøte/i.test(p[1]) && kof ? [p[0], `${p[1]} · ☕ koffein`] : p);
    $('dagsplan').innerHTML = plan.map((p, i) => `<div class="pl${i === neste ? ' na' : ''}"><b>${esc(p[0])}</b><span>${esc(sf(p[1]))}${i === neste ? ' <span class="pill">Neste</span>' : ''}</span></div>`).join('');
  }
  const PROFF = [
    ['Konsistens slår alt. De som blir best, trener godt hver eneste uke i mange år – ikke ekstremt én uke og ingenting den neste.', 'Gjennomgående råd fra trenere og idrettsforskere'],
    ['Skann før du får ballen. Forskning fra Norges idrettshøgskole (Geir Jordet) viser at de beste spillerne ser seg rundt oftere før ballen kommer – og tar bedre valg.', 'Geir Jordet, NIH'],
    ['Cristiano Ronaldo er kjent for å prioritere søvn og hvile like høyt som trening, og har brukt korte hvileperioder gjennom dagen.', 'Mye omtalt i media'],
    ['Erling Haaland har fortalt at han er nøye med kvalitetsmat, søvn og restitusjon – og bruker blålysbriller om kvelden.', 'Intervjuer'],
    ['Fart trenes uthvilt: sprint med full pause (1–2 min mellom drag). Sliten sprinting trener utholdenhet – ikke toppfart.', 'Sprinttrening i elitefotball'],
    ['Styrke gjør deg raskere og mer skadefri. Tunge knebøy, utfall og markløft 2 ganger i uka i oppkjøringen gir bedre akselerasjon.', 'Styrketrening i elitefotball'],
    ['Dagen etter kamp gjør proffklubbene restitusjon: lett sykkel, mobilitet, mat og søvn – aldri hard trening.', 'Periodisering i elitefotball'],
    ['Karbo følger belastningen. Proffene spiser mer på kampdager og harde dager, mindre på rolige dager.', 'UEFAs ekspertgruppe om ernæring (2021)'],
    ['Se klipp av dine egne aksjoner hver uke: Hva gjorde du før du fikk ballen? Hvor kunne du løpt i bakrom?', 'Videoanalyse i proffklubber'],
    ['Visualiser før kamp: tenk gjennom 3 situasjoner du skal lykkes i – første 1 mot 1, første innlegg, første hjemløp.', 'Idrettspsykologi'],
    ['Vinger må tåle mange sprinter: øv gjentatte sprinter (6 × 30 m med 20 sek pause) i oppkjøringen.', 'Kampkrav for vinger'],
    ['Nordic hamstring og Copenhagen-planke 2–3 ganger i uka er det mest effektive du kan gjøre for å unngå strekk og lyskeskader.', 'van Dyk m.fl. 2019 · Harøy m.fl. 2019'],
    ['De fleste toppidrettsutøvere sover for lite. Å øke søvnen mot 8–10 t gir bedre reaksjonstid, humør og restitusjon.', 'Walsh m.fl., søvnkonsensus (BJSM 2021)'],
    ['Venstre foten din er et våpen som venter. Backer i PostNord-ligaen vil «vise deg» ut mot linja – kan du gå innover også, blir du umulig å lese.', 'Spillerutvikling'],
  ];
  function renderProff() {
    const doy = Math.floor((new Date() - new Date(new Date().getFullYear(), 0, 0)) / 864e5), t = PROFF[doy % PROFF.length];
    $('proff-tekst').textContent = sf(t[0]); $('proff-kilde').textContent = 'Kilde: ' + t[1];
  }

  function renderNeste() {
    const ns = naaMinus3(), kom = fixKamper().filter(k => k.start >= ns).slice(0, 3);
    $('neste-kort').hidden = !kom.length;
    if (!kom.length) return;
    const d0 = dagDiff(kom[0].start.slice(0, 10));
    $('neste-pill').textContent = d0 === 0 ? 'I DAG' : d0 === 1 ? 'i morgen' : `om ${d0} dager`;
    $('neste-liste').innerHTML = kom.map(k => { const m = motFra(k.tittel), tid = k.heldag ? '' : ' kl. ' + k.start.slice(11, 16);
      return `<div class="list-item"><div class="ic">${m.hb === 'H' ? '🏠' : '✈️'}</div><div class="grow"><b>${esc(k.tittel)}</b>
        <p class="small muted">${esc(longDate(k.start.slice(0, 10)))}${tid}${k.sted ? ' · ' + esc(k.sted) : ''}</p></div></div>`; }).join('');
    $('neste-kilde').textContent = 'Terminliste fra fotball.no' + (D.fix && D.fix.hentet ? ' · oppdatert ' + new Date(D.fix.hentet).toLocaleString('nb-NO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
  }
  // ---------- MinFotball / fotball.no: kampene dine hentes automatisk ----------
  const MF = { busy: false };
  async function mfGet(path) {
    if (!WH.url) await whoopConfig();
    if (!WH.url) throw new Error('Koblingen er ikke klar ennå.');
    const r = await fetch(WH.url + path, { cache: 'no-store' }), j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.feil || 'HTTP ' + r.status);
    return j;
  }
  async function mfKamper() {
    const j = await mfGet('/lagkamper');
    D.mf = Object.assign(D.mf || {}, { kamper: j.kamper, lagId: j.lagId, listeHentet: Date.now() }); save();
    return j.kamper;
  }
  const mfSerie = k => k.res && !/trening/i.test(k.turnering || '');
  async function mfFinn() {
    if (MF.busy) return; MF.busy = true; renderMF();
    try {
      const spilte = (await mfKamper()).filter(mfSerie).reverse().slice(0, 3), tropp = new Map();
      for (const k of spilte) {
        const r = await mfGet('/kamprapport?id=' + k.id), side = k.hjemme.id === D.mf.lagId ? r.hjemme : r.borte;
        if (side) [...side.start, ...side.benk].forEach(x => { if (!tropp.has(x.id)) tropp.set(x.id, x); });
      }
      if (!tropp.size) throw new Error('Fant ingen tropp i de siste kampene.');
      D.mf.feil = ''; save();
      const fornavn = (D.profil.navn || '').trim().toLowerCase();
      const liste = [...tropp.values()].sort((a, b) => (b.navn.toLowerCase().startsWith(fornavn) && fornavn ? 1 : 0) - (a.navn.toLowerCase().startsWith(fornavn) && fornavn ? 1 : 0) || (a.nr ?? 99) - (b.nr ?? 99));
      $('mf-tropp').innerHTML = '<p class="small muted">Trykk på deg selv:</p>' + liste.map(x => `<button data-mfmeg="${esc(x.id)}" data-navn="${esc(x.navn)}" class="${fornavn && x.navn.toLowerCase().startsWith(fornavn) ? 'on' : ''}"><b>${x.nr ?? ''}</b> ${esc(x.navn)}</button>`).join('');
      $('mf-tropp').hidden = false;
    } catch (e) { D.mf = Object.assign(D.mf || {}, { feil: e.message }); save(); toast(e.message); } finally { MF.busy = false; renderMF(); }
  }
  async function mfSync(manuell) {
    const pid = D.profil.fiksId; if (!pid || MF.busy) return;
    MF.busy = true; renderMF();
    let nye = 0;
    try {
      // Nye kamper hentes, og kamper som allerede er hentet sjekkes på nytt (fotball.no kan rette rapportene i etterkant).
      // Første gang etter oppdateringen sjekkes alle; deretter kampene fra de siste 21 dagene.
      const full = D.mf.sjekkV !== 3, grense = key(new Date(Date.now() - 21 * 864e5));
      const kamper = (await mfKamper()).filter(k => mfSerie(k) && !D.mfSjekket.includes(k.id)
        && (!D.kamper.some(x => x.fiksKamp === k.id) || full || k.dato >= grense)).slice(-40);
      let rettet = 0;
      for (const k of kamper) {
        const r = await mfGet(`/kamprapport?id=${k.id}&spiller=${pid}`), m = r.meg;
        const harTropp = r.hjemme && r.hjemme.start.length;
        const fins = D.kamper.find(x => x.fiksKamp === k.id);
        if (!m || !m.spilt) {
          if (harTropp) D.mfSjekket.push(k.id);
          // hentet tidligere, men du spilte ikke i følge rapporten: fjern den (med mindre du har lagt den inn selv)
          if (fins && harTropp && !fins.egen) { D.kamper = D.kamper.filter(x => x !== fins); D.okter = D.okter.filter(o => o.kampId !== k.id); rettet++; }
          continue;
        }
        const hjemme = k.hjemme.id === D.mf.lagId, egne = hjemme ? k.res[0] : k.res[1], mot = hjemme ? k.res[1] : k.res[0];
        const offisiell = { min: m.min, mal: m.mal, start: m.start, inn: m.inn, gule: m.gule, rode: m.rode, res: `${egne}-${mot}`, turnering: k.turnering };
        if (fins) {
          // fotball.no bestemmer spilletid, kort og resultat. Mål: det du har rettet selv vinner (f.eks. hvis rapporten mangler et mål).
          const før = JSON.stringify([fins.min, fins.mal, fins.gule, fins.rode, fins.res, fins.start, fins.inn]);
          Object.assign(fins, offisiell, fins.egneMal ? { mal: fins.mal } : {}, { nffMal: m.mal });
          if (JSON.stringify([fins.min, fins.mal, fins.gule, fins.rode, fins.res, fins.start, fins.inn]) !== før) rettet++;
          const o = D.okter.find(x => x.kampId === k.id && x.notat === 'Kamp (fotball.no)'); if (o) o.min = m.min;
          continue;
        }
        const manuellK = D.kamper.find(x => !x.fiksKamp && x.dato === k.dato);
        if (manuellK) {
          // du har lagt inn kampen selv: behold målene og assistene dine, men få offisiell spilletid, kort og resultat
          Object.assign(manuellK, offisiell, { fiksKamp: k.id, egen: true, nffMal: m.mal, mal: manuellK.mal, egneMal: manuellK.mal !== m.mal });
        } else D.kamper.push(Object.assign({ id: Date.now() + nye, dato: k.dato, mot: (hjemme ? k.borte : k.hjemme).navn, hb: hjemme ? 'H' : 'B', ass: 0, kar: null, notat: '', nffMal: m.mal }, offisiell, { fiksKamp: k.id }));
        const okt = D.okter.find(o => o.dato === k.dato && (o.type === 'kamp' || o.type === 'fotball'));
        if (okt) okt.type = 'kamp';
        else D.okter.push({ id: Date.now() + 500 + nye, dato: k.dato, type: 'kamp', min: m.min, rpe: 8, notat: 'Kamp (fotball.no)', kampId: k.id });
        nye++;
      }
      if (full) D.mf.sjekkV = 3;
      try { if (!D.mf.profilStat || D.mf.profilStat.id !== pid || Date.now() - (D.mf.profilStat.hentet || 0) > 6 * 36e5 || manuell) { const ps = await mfGet('/spiller?id=' + pid); if (ps && ps.rader) D.mf.profilStat = { id: pid, rader: ps.rader, hentet: Date.now() }; } } catch { /* sjekken er bare en ekstra kontroll */ }
      if (rettet) toast(`✓ ${rettet} ${rettet === 1 ? 'kamp' : 'kamper'} rettet etter fotball.no`);
      D.mf.hentet = Date.now(); D.mf.feil = ''; save();
      if (nye) { toast(`⚽ ${nye} ${nye === 1 ? 'kamp' : 'kamper'} hentet fra fotball.no`); renderAll(); } else if (manuell) toast('Kampene er oppdatert ✓');
    } catch (e) { D.mf = Object.assign(D.mf || {}, { feil: e.message }); save(); if (manuell) toast(e.message); }
    finally { MF.busy = false; renderMF(); }
  }
  function renderMF() {
    const p = D.profil, koblet = !!p.fiksId, mf = D.mf || {};
    $('mf-hent').hidden = !koblet; $('mf-fra').hidden = !koblet;
    if (koblet && !MF.velger) $('mf-tropp').hidden = true;
    $('mf-finn').textContent = MF.busy && (MF.velger || !koblet) ? 'Henter troppen…' : koblet ? '🔄 Bytt spiller' : '⚽ Finn meg i troppen';
    $('mf-hent').textContent = MF.busy ? 'Henter…' : 'Hent kamper nå';
    $('mf-pill').textContent = koblet ? (mf.feil ? 'Feil' : 'Koblet til') : 'Ikke koblet'; $('mf-pill').className = 'pill' + (koblet && !mf.feil ? '' : ' gold');
    const antall = D.kamper.filter(k => k.fiksKamp).length;
    const fornavn = (p.navn || '').trim().split(/\s+/)[0].toLowerCase();
    const feilSpiller = koblet && fornavn && p.fiksNavn && !p.fiksNavn.toLowerCase().split(/\s+/).includes(fornavn);
    if (feilSpiller && !MF.busy) $('mf-finn').textContent = '🔄 Velg riktig spiller';
    $('mf-status').textContent = feilSpiller ? `⚠️ Appen henter tallene til «${p.fiksNavn}», men navnet ditt er ${p.navn}. Trykk «Velg riktig spiller» og trykk på deg selv.`
      : koblet ? (mf.feil ? '⚠️ ' + mf.feil : `${p.fiksNavn || 'Deg'} · ${antall} kamper hentet. Spilletid, mål og kort fra kamprapportene legges inn i kamploggen automatisk.`)
      : mf.feil ? '⚠️ ' + mf.feil + ' Prøv «Finn meg i troppen» igjen.' : 'Henter kampene dine fra fotball.no (samme data som i MinFotball): spilletid, mål, kort og resultat – rett inn i kamploggen.';
  }
  $('mf-finn').addEventListener('click', () => { MF.velger = true; mfFinn(); });
  $('mf-hent').addEventListener('click', () => mfSync(true));
  $('mf-tropp').addEventListener('click', e => {
    const b = e.target.closest('[data-mfmeg]'); if (!b) return;
    if (D.profil.fiksId && D.profil.fiksId !== b.dataset.mfmeg) {
      // ny spiller valgt: kamper hentet for den forrige spilleren fjernes (det du har lagt inn selv blir liggende)
      const gamle = new Set(D.kamper.filter(k => k.fiksKamp && !k.egen).map(k => k.fiksKamp));
      D.kamper = D.kamper.filter(k => !gamle.has(k.fiksKamp) || k.egen);
      D.okter = D.okter.filter(o => !(o.kampId && gamle.has(o.kampId)));
      D.kamper.forEach(k => { if (k.egen) { delete k.nffMal; } });
    }
    D.profil.fiksId = b.dataset.mfmeg; D.profil.fiksNavn = b.dataset.navn; D.mfSjekket = []; if (D.mf) D.mf.sjekkV = 0; save();
    MF.velger = false; $('mf-tropp').hidden = true; renderMF(); toast(`Koblet til som ${b.dataset.navn} ✓`); mfSync(true);
  });
  $('mf-fra').addEventListener('click', () => {
    if (!confirm('Koble fra fotball.no? Kampene som er hentet blir liggende i kamploggen.')) return;
    delete D.profil.fiksId; delete D.profil.fiksNavn; D.mfSjekket = []; save(); renderMF();
  });

  // ---------- XPS Network: treningskalenderen fra klubben ----------
  const XPS_KAMP = /\b(kamp|match|seriekamp|cupkamp)\b/i;
  const xpsOkter = () => (D.xps && D.xps.data && D.xps.data.okter) || [];
  const XPS = { busy: false };
  async function xpsHent(manuell, ny) {
    if (!D.xps || !D.xps.url || XPS.busy) return;
    if (!WH.url) await whoopConfig();
    if (!WH.url) return;
    XPS.busy = true; renderXps();
    try {
      const r = await fetch(WH.url + '/kalender', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: D.xps.url, ny: !!ny || !(D.xps.data && 'lest' in D.xps.data) }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.feil || 'HTTP ' + r.status);
      D.xps.data = { okter: j.okter, navn: j.navn, totalt: j.totalt, lest: j.lest, faste: j.faste, forste: j.forste, siste: j.siste }; D.xps.hentet = Date.now(); D.xps.feil = ''; save();
      if (manuell) toast(`📅 ${j.okter.filter(e => e.start.slice(0, 10) >= today()).length} kommende økter hentet ✓`);
      renderIdag(); renderKost();
    } catch (e) { D.xps.feil = e.message; save(); if (manuell) toast(e.message); }
    finally { XPS.busy = false; renderXps(); }
  }
  const kortDato = d => d ? new Date(d + 'T12:00').toLocaleDateString('nb-NO', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  function xpsForklar(kom) {
    const d = D.xps && D.xps.data; if (!d || kom || d.totalt == null) return '';
    if (!d.totalt) return ' Kalenderlenken virker, men kalenderen er tom. Kanskje lenken gjelder en annen kalender/lag, eller at treneren ikke har lagt inn økter ennå.';
    if (!d.lest) return ` Kalenderen har ${d.totalt} hendelser, men appen klarte ikke å lese tidspunktene. Si fra, så fikser vi det.`;
    return ` Kalenderen har ${d.totalt} hendelser (${kortDato(d.forste)} – ${kortDato(d.siste)}${d.faste ? `, ${d.faste} faste` : ''}), men ingen de neste 14 dagene${d.siste && d.siste < today() ? ' – den siste er allerede passert. Nye økter dukker opp når treneren legger dem inn' : ''}.`;
  }
  function renderXps() {
    const x = D.xps, koblet = !!(x && x.url);
    $('xps-boks').hidden = koblet; $('xps-hent').hidden = !koblet; $('xps-fra').hidden = !koblet;
    $('xps-pill').textContent = koblet ? (x.feil ? 'Feil' : 'Koblet til') : 'Ikke koblet'; $('xps-pill').className = 'pill' + (koblet && !x.feil ? '' : ' gold');
    $('xps-hent').textContent = XPS.busy ? 'Henter…' : 'Hent nå';
    const kom = xpsOkter().filter(e => e.start.slice(0, 10) >= today() && e.start.slice(0, 10) <= daysAgo(-14)).length;
    $('xps-status').textContent = !koblet ? 'Lim inn kalenderlenken fra XPS, så kommer treningsøktene dine rett inn i dagsplanen.'
      : x.feil ? '⚠️ ' + x.feil : x.hentet ? `${x.data && x.data.navn ? x.data.navn + ' · ' : ''}${kom} økter de neste 14 dagene. Oppdateres automatisk.` + xpsForklar(kom) : 'Henter…';
  }
  function renderXpsKort() {
    const idag = today(), imorgen = daysAgo(-1), n = new Date(), naa = `${idag}T${String(n.getHours()).padStart(2, '0')}:${String(n.getMinutes()).padStart(2, '0')}`;
    let liste = xpsOkter().filter(e => e.start.slice(0, 10) === idag && (e.heldag || (e.slutt || e.start) >= naa));
    let dag = 'I dag';
    if (!liste.length) { liste = xpsOkter().filter(e => e.start.slice(0, 10) === imorgen); dag = 'I morgen'; }
    $('xps-kort').hidden = !liste.length;
    if (!liste.length) return;
    $('xps-dag').textContent = dag;
    $('xps-liste').innerHTML = liste.map(e => `<div class="list-item"><div class="ic">${XPS_KAMP.test(e.tittel) ? '🏟️' : '📅'}</div><div class="grow"><b>${e.heldag ? 'Hele dagen' : e.start.slice(11, 16) + (e.slutt ? '–' + e.slutt.slice(11, 16) : '')}</b> · ${esc(e.tittel)}
      ${e.sted || e.info ? `<p class="small muted">${esc([e.sted, e.info].filter(Boolean).join(' · '))}</p>` : ''}</div></div>`).join('');
  }
  $('xps-koble').addEventListener('click', () => {
    const u = $('xps-url').value.trim();
    if (!/^(https?|webcals?):\/\//i.test(u)) { toast('Lim inn hele lenken (starter med https:// eller webcal://)'); return; }
    D.xps = { url: u }; save(); $('xps-url').value = ''; renderXps(); xpsHent(true, true);
  });
  $('xps-hent').addEventListener('click', () => xpsHent(true, true));
  $('xps-fra').addEventListener('click', () => { if (confirm('Koble fra XPS-kalenderen?')) { D.xps = null; save(); renderXps(); renderIdag(); } });

  async function fotballHent() {
    if (D.xps && D.xps.url && (Date.now() - (D.xps.hentet || 0) > 30 * 6e4 || !(D.xps.data && 'lest' in D.xps.data))) xpsHent(false);
    if (!D.mf || Date.now() - (D.mf.listeHentet || 0) > 6 * 36e5) {
      if (D.profil.fiksId) mfSync(false).then(() => { renderIdag(); renderKost(); });
      else mfKamper().then(() => { renderIdag(); renderKost(); }).catch(() => {});
    }
    if (!WH.url) return;
    if (D.fix && Date.now() - (D.fix.sjekket || 0) < 3 * 36e5) return;
    try {
      const j = await (await fetch(WH.url + '/kamper', { cache: 'no-store' })).json();
      if (j && j.ok && Array.isArray(j.kamper)) { D.fix = { kamper: j.kamper, hentet: j.hentet, sjekket: Date.now() }; save(); renderIdag(); renderKost(); }
    } catch { /* offline – bruker lagret terminliste */ }
  }

  function renderIdag() {
    renderNeste(); renderXpsKort();
    renderDagsplan(); renderProff();
    const k = today(), d = peek(k);
    $('idag-dato').textContent = longDate(k).replace(/^./, c => c.toUpperCase());
    if (d.sjekk) {
      Object.assign(sjekk, d.sjekk); $('i-sovn').value = d.sjekk.sovn;
    } else if (d.sovn) $('i-sovn').value = Math.round(d.sovn.t * 2) / 2;
    else if (wSovn(k)) $('i-sovn').value = Math.round(wSovn(k).timer * 2) / 2;
    $('v-sovn').textContent = nb($('i-sovn').value, $('i-sovn').value % 1 ? 1 : 0) + ' t';
    $('sjekk-ok').hidden = !d.sjekk;
    $('lagre-sjekk').textContent = d.sjekk ? 'Oppdater innsjekk' : 'Lagre innsjekk';
    scales();

    const hero = document.querySelector('.hero'), wr = wRest();
    const sc = wr ? wr.score : score();
    $('score').textContent = sc == null ? '–' : sc + (wr ? '%' : '');
    $('score-lbl').textContent = wr ? 'WHOOP' : 'klar-score';
    $('ring-fg').style.strokeDashoffset = 326.7 * (1 - (sc || 0) / 100);
    // WHOOP: grønn ≥ 67, gul 34–66, rød < 33 · egen score: 75 / 55
    const lvl = sc == null ? '' : wr ? (sc >= 67 ? 'hi' : sc >= 34 ? 'mid' : 'lo') : sc >= 75 ? 'hi' : sc >= 55 ? 'mid' : 'lo';
    $('hero-whoop').hidden = !wr;
    if (wr) $('hero-whoop').innerHTML = [`HRV <b>${wr.hrv} ms</b>`, `hvilepuls <b>${wr.hvilepuls}</b>`, wSovn(today()) ? `søvn <b>${nb(wSovn(today()).timer, 1)} t</b>` : ''].filter(Boolean).join(' · ') + (wr.kalibrerer ? ' · <span class="muted">kalibrerer</span>' : '');
    hero.dataset.lvl = lvl;
    $('anb-tittel').textContent = lvl ? ANB[lvl][0] : `Hei ${D.profil.navn || ''}! Sjekk inn for i dag`;
    if (bursdag()) {
      $('anb-tittel').textContent = `Gratulerer med ${alder()}-årsdagen, ${D.profil.navn || ''}! 🎂`;
      if (!sessionStorage.getItem('mf.bursdag')) { sessionStorage.setItem('mf.bursdag', 1); setTimeout(confetti, 600); }
    }
    $('anb-tekst').textContent = lvl ? ANB[lvl][1] : 'Svar på 5 raske spørsmål, så sier appen hvor hardt du bør trene i dag.';
    if (wr && d.sjekk && d.sjekk.stol <= 2) $('anb-tekst').textContent += ' Du er støl i dag – bruk lengre oppvarming og stopp hvis det gjør vondt.';
    const r = acwr();
    if (lvl && r && r > 1.5) $('anb-tekst').textContent += ' ⚠️ Belastningen har økt mye den siste uka – høyere skaderisiko.';

    const ki = kampInfo();
    $('fase-tittel').textContent = ki.tittel; $('fase-tekst').textContent = sf(ki.tekst); $('fase-pill').textContent = ki.pill;
    // utfordring
    const doy = Math.floor((new Date() - new Date(new Date().getFullYear(), 0, 0)) / 864e5);
    const u = ving() && doy % 2 ? UTF_VING[Math.floor(doy / 2) % UTF_VING.length] : UTF[doy % UTF.length];
    $('utf-tittel').textContent = sf(u[0]).replace(/^./, c => c.toUpperCase()); $('utf-tekst').textContent = sf(u[1]);
    $('utf-ok').textContent = d.utf ? 'Fullført ✓ Bra jobba!' : 'Marker som fullført';
    $('utf-ok').classList.toggle('done', !!d.utf);

    // fliser
    const v = d.vann || 0, p = d.prot || 0;
    $('t-vann').textContent = `${v} / ${VANN_MAL}`; $('b-vann').style.width = clamp(v / VANN_MAL, 0, 1) * 100 + '%';
    $('t-prot').textContent = `${p} / ${protMal()} g`; $('b-prot').style.width = clamp(p / protMal(), 0, 1) * 100 + '%';
    $('t-last').textContent = nb(loadSum(0, 7));
    $('t-acwr').innerHTML = r == null ? '<span class="muted">Belastningsrisiko vises etter 2 uker</span>' : r > 1.5 ? `<span class="dn">⚠️ ${nb(r, 2)} – høy økning</span>` : r < .8 ? `<span class="muted">${nb(r, 2)} – lavere enn vanlig</span>` : `<span class="up">✓ ${nb(r, 2)} – trygg sone</span>`;
    const s7 = sovnSnitt(7);
    $('t-sovn').textContent = s7 ? `${nb(s7, 1)} t` : '–';
    $('t-sovnmal').textContent = `Mål: ${nb(sovnMal(), 1)} t`;
    $('streak').textContent = '🔥 ' + streak();
  }
  $('i-sovn').addEventListener('input', e => { $('v-sovn').textContent = nb(e.target.value, e.target.value % 1 ? 1 : 0) + ' t'; });
  $('lagre-sjekk').addEventListener('click', () => {
    const ny = !peek(today()).sjekk;
    day().sjekk = { sovn: +$('i-sovn').value, kval: sjekk.kval, energi: sjekk.energi, stol: sjekk.stol, humor: sjekk.humor };
    save(); renderIdag();
    toast(ny ? `Innsjekk lagret – klar-score ${score()} ✓` : 'Innsjekk oppdatert ✓');
    if (ny && streak() > 1 && streak() % 7 === 0) { confetti(); toast(`🔥 ${streak()} dager på rad!`); }
  });
  $('utf-ok').addEventListener('click', () => {
    const d = day(); d.utf = !d.utf; save(); renderIdag();
    if (d.utf) { confetti(); toast('Utfordring fullført! ⚽'); }
  });
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-vann]'); if (!b) return;
    const d = day(); d.vann = clamp((d.vann || 0) + +b.dataset.vann, 0, 15); save(); renderIdag(); renderKost();
  });

  // ---------- TRENING ----------
  const ovAlle = () => ving() ? Object.assign({}, OVELSER_VING, OVELSER) : OVELSER;
  let ovKat = null;
  function renderTrening() {
    renderKamplogg();
    renderSisteOkt();

    // belastning 14 dager
    const dager = [...Array(14)].map((_, i) => daysAgo(13 - i));
    const vals = dager.map(k => D.okter.filter(o => o.dato === k).reduce((s, o) => s + load(o), 0));
    const max = Math.max(600, ...vals);
    $('last-chart').innerHTML = dager.map((k, i) => {
      const v = vals[i], cls = v === 0 ? 'none' : v > 900 ? 'bad' : v > 650 ? 'warn' : '';
      return `<div class="c"><em>${v ? nb(v) : ''}</em><i class="${cls}" style="height:${Math.max(3, v / max * 100)}%"></i><span>${i === 13 ? 'i dag' : dayName(k)}</span></div>`;
    }).join('');
    const r = acwr(), uke = loadSum(0, 7), okter7 = D.okter.filter(o => o.dato >= daysAgo(6)).length;
    $('last-txt').innerHTML = `Belastning = minutter × hvor hardt (1–10). Siste 7 dager: <b>${nb(uke)}</b> fordelt på ${okter7} økter. `
      + (r == null ? 'Etter 2 uker med logging ser du om du øker for fort (skaderisiko).'
        : r > 1.5 ? `<span class="dn">Du har økt mye (${nb(r, 2)}× vanlig uke). Ta det litt roligere noen dager for å unngå skade.</span>`
          : r < .8 ? `Lavere enn vanlig (${nb(r, 2)}×) – fint for restitusjon, men ikke for lenge.` : `<span class="up">Trygg økning (${nb(r, 2)}× vanlig uke) ✓</span>`);
    const st7 = (WD().strain || []).filter(x => x.dato >= daysAgo(6) && x.strain != null);
    if (st7.length) {
      const snitt = st7.reduce((a, x) => a + x.strain, 0) / st7.length, topp = st7.reduce((a, x) => x.strain > a.strain ? x : a);
      const iDag = st7.find(x => x.dato === today());
      $('last-txt').innerHTML += `<br><br>⌚ <b>WHOOP-strain</b>${iDag ? ` i dag: <b>${nb(iDag.strain, 1)}</b> ·` : ''} snitt siste 7 d: <b>${nb(snitt, 1)}</b> · høyest ${nb(topp.strain, 1)} (${dayName(topp.dato)}). `
        + (snitt >= 16 ? 'Høy belastning – pass på søvn og mat.' : snitt >= 10 ? 'Godt treningsnivå.' : 'Rolig uke.')
        + ' WHOOP-økter legges inn automatisk, og hardheten (1–10) regnes ut fra strain.';
    }

    // øvelsesbank
    const OV = ovAlle(); if (!OV[ovKat]) ovKat = Object.keys(OV)[0];
    $('ov-kat').innerHTML = Object.keys(OV).map(k => `<button data-kat="${esc(k)}" class="${k === ovKat ? 'on' : ''}">${esc(k)}</button>`).join('');
    $('ov-liste').innerHTML = OV[ovKat].map(o => `<details class="ov"><summary>${esc(sf(o[0]))} <span class="lvl">${esc(o[1])}</span></summary><p>${esc(sf(o[2]))}</p></details>`).join('');

    // rekorder
    $('rekorder').innerHTML = REKORDER.map(r => {
      const v = D.rek[r[0]];
      return `<div class="rek"><span>${r[3]}</span><div class="grow">${esc(sf(r[1]).replace(/^./, c => c.toUpperCase()))}${v ? `<div class="small muted">${esc(v.dato)}</div>` : ''}</div><b>${v ? nb(v.v, r[2] === 'lav' ? 2 : 0) : '–'}</b><button class="btn tiny" data-rek="${r[0]}">Ny</button></div>`;
    }).join('');

    // økter
    const ok = D.okter.slice().sort((a, b) => b.dato.localeCompare(a.dato) || b.id - a.id).slice(0, 15);
    $('okt-liste').innerHTML = ok.length ? ok.map(o => {
      const t = TYPER.find(x => x[0] === o.type) || TYPER[0];
      const w = o.whoopId && (WD().okter || []).find(x => x.id === o.whoopId);
      return `<div class="list-item"><div class="ic">${t[1]}</div><div class="grow"><b>${esc(w ? sportNavn(w.sport) : t[2])}</b>${o.whoopId ? ' <span class="wtag">⌚ WHOOP</span>' : ''} · ${o.min} min · ${o.rpe}/10
        <p class="small muted">${esc(longDate(o.dato))}${w && w.start ? ' kl. ' + hm(w.start) : ''} · belastning ${nb(load(o))}${w && w.strain != null ? ' · strain ' + nb(w.strain, 1) : o.notat ? ' · ' + esc(o.notat) : ''}</p>${w ? soneStripe(w) : ''}</div><button class="x" data-del="${o.id}" aria-label="Slett">×</button></div>`;
    }).join('') : '<p class="muted small">Ingen økter ennå. Øktene kommer automatisk fra WHOOP – koble til under Profil.</p>';
    const borte = (WD().okter || []).filter(w => D.whoopSkip.includes(w.id) && !D.okter.some(o => o.whoopId === w.id));
    $('okt-gjen').hidden = !borte.length; $('okt-gjen').textContent = `↩️ Gjenopprett ${borte.length} slettet${borte.length === 1 ? '' : 'e'} WHOOP-økt${borte.length === 1 ? '' : 'er'}`;
  }
  // ---------- SISTE ØKT (fra WHOOP) ----------
  const SONER = [['Sone 1', 'Rolig', 'z1'], ['Sone 2', 'Lett', 'z2'], ['Sone 3', 'Moderat', 'z3'], ['Sone 4', 'Hard', 'z4'], ['Sone 5', 'Maks', 'z5']];
  const soneStripe = w => w.soner && w.soner.slice(1).some(Boolean) ? `<div class="soner">${w.soner.slice(1).map((m, i) => m ? `<i class="z${i + 1}" style="flex:${m}"></i>` : '').join('')}</div>` : '';
  const varighet = m => m >= 60 ? `${Math.floor(m / 60)} t${m % 60 ? ' ' + (m % 60) + ' min' : ''}` : `${m} min`;
  // Nyeste økt WHOOP har, men ikke har regnet ferdig (nyere enn siste ferdige økt)
  function venterOkt(etter) {
    const v = (WD().venter || []).find(x => !x.min || x.min >= 5);
    if (!v || (etter && String(v.start) <= String(etter))) return '';
    const dd = dagDiff(v.dato), naar = dd === 0 ? 'i dag' : dd === -1 ? 'i går' : longDate(v.dato);
    const hvorfor = v.status === 'PENDING_SCORE' ? 'WHOOP regner fortsatt ut strain. Den kommer hit av seg selv når WHOOP er ferdig.'
      : v.status === 'UNSCORABLE' ? 'WHOOP klarte ikke å regne ut strain for denne økten (for lite pulsdata), så den kan ikke hentes.'
      : `WHOOP har ikke gitt den strain ennå (${esc(v.status)}).`;
    return `<p class="small" style="margin:0 0 10px;padding:8px 10px;border-radius:10px;background:rgba(255,200,0,.12)">⏳ Ny økt ${naar}${v.start ? ' kl. ' + hm(v.start) : ''}${v.min ? ` (${varighet(v.min)})` : ''} finnes hos WHOOP. ${hvorfor}</p>`;
  }
  function renderSisteOkt() {
    const alle = (WD().okter || []).filter(w => w.min >= 5).sort((a, b) => String(b.start).localeCompare(String(a.start)));
    const w = alle[0];
    if (!w) {
      $('so-tid').textContent = '⌚ WHOOP';
      $('so-innhold').innerHTML = venterOkt(null) + `<p class="small muted">${D.whoop && D.whoop.sid ? 'Ingen økter fra WHOOP de siste 4 ukene ennå. Start en aktivitet på WHOOP neste gang du trener.' : 'Koble til WHOOP under Profil, så kommer alle øktene dine hit automatisk – med puls, soner, kalorier og strain.'}</p>`;
      return;
    }
    const s = w.strain ?? 0, pst = clamp(s / 21, 0, 1), C = 2 * Math.PI * 46;
    const niv = s >= 18 ? ['Alt ut 🔥', 'bad'] : s >= 14 ? ['Hard økt 💪', 'warn'] : s >= 10 ? ['Moderat', ''] : ['Lett', 'lett'];
    const dd = dagDiff(w.dato), naar = dd === 0 ? 'I dag' : dd === -1 ? 'I går' : longDate(w.dato).replace(/^./, c => c.toUpperCase());
    const slutt = w.start ? hm(new Date(Date.parse(w.start) + w.min * 6e4).toISOString()) : '';
    const kmaks = WD().kropp && WD().kropp.makspuls, rpe = rpeFra(w.strain), snittS = alle.slice(1, 29).filter(x => x.strain != null);
    const snitt = snittS.length ? snittS.reduce((a, x) => a + x.strain, 0) / snittS.length : null;
    const rest = wRest(daysAgo(dd > 0 ? 0 : -dd - 1));
    $('so-tid').textContent = naar;
    const fliser = [
      ['⏱️', 'Varighet', varighet(w.min)],
      w.snittpuls ? ['❤️', 'Snittpuls', `${w.snittpuls}<small> bpm</small>`] : null,
      w.makspuls ? ['📈', 'Makspuls', `${w.makspuls}<small>${kmaks ? ` · ${Math.round(w.makspuls / kmaks * 100)} %` : ' bpm'}</small>`] : null,
      w.kj ? ['🔥', 'Kalorier', `${nb(Math.round(w.kj / 4.184))}<small> kcal</small>`] : null,
      w.meter ? ['📏', 'Distanse', `${nb(w.meter / 1000, 1)}<small> km</small>`] : null,
      w.hoyde ? ['⛰️', 'Høydemeter', `${nb(w.hoyde)}<small> m</small>`] : null,
      ['🎯', 'Hardhet', `${rpe}<small> / 10</small>`],
      ['📊', 'Belastning', nb(w.min * rpe)],
    ].filter(Boolean);
    const tot = w.soner ? w.soner.slice(1).reduce((a, x) => a + x, 0) : 0;
    $('so-innhold').innerHTML = venterOkt(w.start) + `
      <div class="so-top">
        <svg class="ring" viewBox="0 0 110 110"><circle cx="55" cy="55" r="46" class="bg"/><circle cx="55" cy="55" r="46" class="fg ${niv[1]}" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pst)}" transform="rotate(-90 55 55)"/>
          <text x="55" y="55" class="v">${nb(s, 1)}</text><text x="55" y="74" class="l">strain</text></svg>
        <div class="grow"><div class="so-sport">${esc(sportNavn(w.sport))}</div>
          <div class="small muted">${w.start ? `kl. ${hm(w.start)}–${slutt}` : ''} · ${varighet(w.min)}</div>
          <span class="pill ${niv[1] === 'bad' ? 'gold' : ''}" style="margin-top:8px;display:inline-block">${niv[0]}</span>
          ${snitt != null ? `<div class="small muted" style="margin-top:6px">${s >= snitt ? '▲' : '▼'} ${nb(Math.abs(s - snitt), 1)} vs snittet ditt (${nb(snitt, 1)})</div>` : ''}</div>
      </div>
      <div class="so-tiles">${fliser.map(f => `<div><span>${f[0]} ${f[1]}</span><b>${f[2]}</b></div>`).join('')}</div>
      ${tot ? `<div class="so-soner"><div class="small muted" style="margin-bottom:6px">Pulssoner</div>${SONER.map((z, i) => { const m = w.soner[i + 1] || 0;
        return `<div class="sone-rad"><span>${z[0]} <small>${z[1]}</small></span><div class="sb"><i class="${z[2]}" style="width:${tot ? m / tot * 100 : 0}%"></i></div><b>${m} min</b></div>`; }).join('')}
        <p class="small muted" style="margin:8px 0 0">${(w.soner[4] || 0) + (w.soner[5] || 0) >= 15 ? `💥 ${(w.soner[4] || 0) + (w.soner[5] || 0)} min i sone 4–5 – god høyintensitet for en ving.` : 'Lite tid i sone 4–5. Har du kamp snart er det helt riktig – ellers kan du legge inn mer intensitet.'}</p></div>` : ''}
      ${rest && dd < 0 ? `<p class="small whoop-line" style="margin-top:10px">⌚ Restitusjon morgenen etter: <b>${rest.score} %</b>${rest.hrv ? ` · HRV ${rest.hrv} ms` : ''}</p>` : ''}`;
  }

  // ---------- KAMPLOGG ----------
  const karKl = k => !k ? 'k0' : k >= 8 ? 'k8' : k >= 7 ? 'k7' : k >= 6 ? 'k6' : 'k5';
  const resKl = r => { const m = /^(\d+)\s*[-–]\s*(\d+)$/.exec(r || ''); return !m ? '' : +m[1] > +m[2] ? 'v' : +m[1] < +m[2] ? 't' : 'u'; };
  // Sesongen følger fotball.no: kampene i lagets kampliste (NM-kvalik kan spilles året før), pluss egne kamper fra samme år
  const sesongAar = () => { const ds = ((D.mf && D.mf.kamper) || []).map(k => k.dato).sort(); return ds.length ? +ds[ds.length - 1].slice(0, 4) : new Date().getMonth() < 2 ? new Date().getFullYear() - 1 : new Date().getFullYear(); };
  function sesongKamper() {
    const y = String(sesongAar()), ids = new Set(((D.mf && D.mf.kamper) || []).map(k => k.id));
    return D.kamper.filter(k => k.fiksKamp && ids.size ? ids.has(k.fiksKamp) : k.dato.slice(0, 4) === y);
  }
  const konk = k => /\bNM\b|cup/i.test(k.turnering || '') ? 'nm' : /trening|privat/i.test(k.turnering || '') ? 'privat' : k.fiksKamp ? 'serie' : 'annen';
  const KONK = { serie: 'Serie', nm: 'NM', privat: 'Treningskamp', annen: 'Andre' };
  // assist registreres ikke av fotball.no: du kan legge dem inn per kamp, eller som et tall for hele sesongen
  const assistFor = (ks, kk, y) => Math.max(ks.reduce((a, k) => a + (+k.ass || 0), 0), (((D.assist || {})[y] || {})[kk]) || 0);
  // ---------- KAMPER-fanen: kamplogg, terminliste og resultater ----------
  function renderKamper() {
    renderKamplogg(); renderVideo(); if (VA.jobber == null || VA.jobber.some(vaAktiv)) setTimeout(vaHent, 0);
    const ns = naaMinus3(), kom = fixKamper().filter(k => k.start >= ns).slice(0, 10);
    $('tl-kommende').innerHTML = kom.length ? kom.map(k => { const m = motFra(k.tittel), dd = dagDiff(k.start.slice(0, 10));
      return `<div class="list-item"><div class="ic">${m.hb === 'H' ? '🏠' : '✈️'}</div><div class="grow"><b>${esc(k.tittel)}</b>
        <p class="small muted">${esc(longDate(k.start.slice(0, 10)))}${k.heldag ? '' : ' kl. ' + k.start.slice(11, 16)}${k.sted ? ' · ' + esc(k.sted) : ''}</p></div><span class="pill">${dd === 0 ? 'I dag' : dd === 1 ? 'I morgen' : dd + ' d'}</span></div>`; }).join('')
      : '<p class="small muted">Ingen kommende kamper er lagt ut ennå. Terminlisten for neste sesong dukker opp her automatisk.</p>';
    const lagId = D.mf && D.mf.lagId, spilte = ((D.mf && D.mf.kamper) || []).filter(k => k.res && !/trening/i.test(k.turnering || '')).slice(-8).reverse();
    const vut = k => { const h = k.hjemme.id === lagId, e = h ? k.res[0] : k.res[1], m = h ? k.res[1] : k.res[0]; return e > m ? 'v' : e < m ? 't' : 'u'; };
    $('tl-form').textContent = spilte.length ? 'Form: ' + spilte.slice(0, 5).map(k => ({ v: 'V', u: 'U', t: 'T' })[vut(k)]).join(' ') : '';
    $('tl-res').innerHTML = spilte.length ? spilte.map(k => {
      const meg = D.kamper.find(x => x.fiksKamp === k.id), v = vut(k);
      return `<div class="list-item"><div class="ic"><span class="vut ${v}">${({ v: 'V', u: 'U', t: 'T' })[v]}</span></div><div class="grow"><b>${esc(k.hjemme.navn)} ${k.res[0]}–${k.res[1]} ${esc(k.borte.navn)}</b>
        <p class="small muted">${esc(longDate(k.dato))}${meg ? ` · Du: ${meg.min} min${meg.mal ? ' ⚽'.repeat(Math.min(3, meg.mal)) : ''}` : ''}</p></div></div>`; }).join('')
      : '<p class="small muted">Koble til MinFotball under Profil for å se resultatene her.</p>';
  }
  function renderKamplogg() {
    let ks = sesongKamper(), lbl = 'Sesong ' + sesongAar();
    if (!ks.length && D.kamper.length) { ks = D.kamper; lbl = 'Alle kamper'; }
    const y = String(sesongAar()), grupper = {};
    ks.forEach(k => (grupper[konk(k)] = grupper[konk(k)] || []).push(k));
    const sumF = (l, f) => l.reduce((a, k) => a + (+k[f] || 0), 0);
    const rader = ['serie', 'nm', 'privat', 'annen'].filter(g => grupper[g] || (((D.assist || {})[y] || {})[g])).map(g => { const l = grupper[g] || [];
      return { g, n: l.length, min: sumF(l, 'min'), mal: sumF(l, 'mal'), ass: assistFor(l, g, y), kort: sumF(l, 'gule') + sumF(l, 'rode') }; });
    const sum = f => ks.reduce((a, k) => a + (+k[f] || 0), 0), min = sum('min'), mal = sum('mal'), ass = rader.reduce((a, r) => a + r.ass, 0);
    const kar = ks.filter(k => k.kar), snitt = kar.length ? kar.reduce((a, k) => a + k.kar, 0) / kar.length : null;
    $('kl-pill').textContent = lbl;
    $('kl-stat').innerHTML = [['Kamper', ks.length], ['Min', nb(min)], ['Mål', mal], ['Assist', ass], ['Snitt', snitt ? nb(snitt, 1) : '–']].map(x => `<div><b>${x[1]}</b><span>${x[0]}</span></div>`).join('');
    $('kl-tabell').hidden = !rader.length;
    $('kl-tabell').innerHTML = rader.length ? '<div class="kr"><span></span><span>Kamper</span><span>Min</span><span>Mål</span><span>Assist</span><span>Kort</span></div>'
      + rader.map(r => `<div class="kr"><span>${KONK[r.g]}</span><span>${r.n}</span><span>${nb(r.min)}</span><span>${r.mal}</span><span><button class="ass" data-ass="${r.g}" aria-label="Endre assist i ${KONK[r.g]}">${r.ass}</button></span><span>${r.kort}</span></div>`).join('')
      + (rader.length > 1 ? `<div class="kr tot"><span>Totalt</span><span>${ks.length}</span><span>${nb(min)}</span><span>${mal}</span><span>${ass}</span><span>${sum('gule') + sum('rode')}</span></div>` : '') : '';
    // sjekk mot den offisielle statistikken på fotball.no-profilen
    const pr = D.mf && D.mf.profilStat, rad = pr && (pr.rader || []).find(r => String(r.sesong) === y && r.lagId === D.mf.lagId);
    if (rad) {
      const fk = ks.filter(k => k.fiksKamp), app = { kamper: fk.length, mal: fk.reduce((a, k) => a + (k.nffMal != null ? k.nffMal : +k.mal || 0), 0), gule: sumF(fk, 'gule') };
      const ok = app.kamper === rad.kamper && app.mal === rad.mal && app.gule === rad.gule;
      $('kl-nff').innerHTML = ok ? `<span class="ok">✓ Stemmer med fotball.no-profilen din:</span> <span class="muted">${rad.kamper} kamper · ${rad.mal} mål · ${rad.gule} gule kort (${y}). Assist registreres ikke av fotball.no – de legger du inn selv.</span>`
        : `<span class="av">⚠️ Fotball.no-profilen har ${rad.kamper} kamper, ${rad.mal} mål og ${rad.gule} gule kort, appen har ${app.kamper}, ${app.mal} og ${app.gule}.</span> <span class="muted">Trykk «Hent kamper nå» under Profil.</span>`;
    } else $('kl-nff').innerHTML = '';
    const p90 = min >= 90 ? (mal + ass) / min * 90 : null;
    $('kl-snitt').innerHTML = ks.length ? (p90 == null ? 'Målpoeng per 90 min vises når du har spilt minst 90 minutter.' : `Målpoeng (mål + assist) per 90 min: <b>${nb(p90, 2)}</b>${p90 >= .5 ? ' – veldig bra for en ving 🔥' : p90 >= .3 ? ' – godt nivå' : ' – mål: 0,3+ per 90'}.`) : 'Logg kampene dine etter hver kamp – karakteren finner du i FotMob eller SofaScore.';
    const liste = D.kamper.slice().sort((a, b) => b.dato.localeCompare(a.dato) || b.id - a.id).slice(0, 20);
    $('kl-liste').innerHTML = liste.map(k => `<div class="list-item"><div class="kar ${karKl(k.kar)}">${k.kar ? nb(k.kar, 1) : '–'}</div><div class="grow"><b>${k.hb === 'B' ? '✈️ ' : '🏠 '}${esc(k.mot || 'Kamp')}</b>${k.res ? ` · <span class="res ${resKl(k.res)}">${esc(k.res)}</span>` : ''}
      <p class="small muted">${esc(longDate(k.dato))} · ${k.min} min${k.fiksKamp ? (k.start ? ' (start)' : k.inn != null ? ` (inn ${k.inn}')` : '') : ''}${k.mal ? ` · ⚽ ${k.mal}` : ''}${k.fiksKamp && k.nffMal != null && k.nffMal !== k.mal ? ` <span class="muted">(fotball.no: ${k.nffMal})</span>` : ''}${k.ass ? ` · 🅰️ ${k.ass}` : ''}${k.gule ? ' · 🟨'.repeat(Math.min(2, k.gule)) : ''}${k.rode ? ' · 🟥' : ''}${k.notat ? ' · ' + esc(k.notat) : ''}${k.fiksKamp ? ' · <span class="wtag nff">fotball.no</span>' : ''}</p></div>
      <button class="x" data-kred="${k.id}" aria-label="Rediger mål, assist og karakter">✏️</button><button class="x" data-kdel="${k.id}" aria-label="Slett">×</button></div>`).join('');
  }
  function fyllKampSkjema() {
    if ($('k-dato').value) return;
    $('k-dato').value = today();
    const f = fixKamper().filter(k => k.start.slice(0, 10) <= today()).pop();
    if (f && dagDiff(f.start.slice(0, 10)) >= -3) { const m = motFra(f.tittel); $('k-dato').value = f.start.slice(0, 10); $('k-mot').value = m.mot; $('k-hb').value = m.hb; }
  }
  $('kl-ny').addEventListener('toggle', () => { if ($('kl-ny').open) fyllKampSkjema(); });
  $('k-lagre').addEventListener('click', () => {
    const tall = (id, maks) => { const v = parseFloat(String($(id).value).replace(',', '.')); return isFinite(v) ? clamp(v, 0, maks) : 0; };
    const dato = $('k-dato').value || today();
    if (dato > today()) { toast('Kampen kan ikke være i framtiden'); return; }
    const k = { id: Date.now(), dato, mot: $('k-mot').value.trim().slice(0, 40), hb: $('k-hb').value === 'B' ? 'B' : 'H',
      res: $('k-res').value.trim().replace(/\s/g, '').replace('–', '-').slice(0, 7), min: Math.round(tall('k-min', 130)),
      kar: Math.round(tall('k-kar', 10) * 10) / 10 || null, mal: Math.round(tall('k-mal', 10)), ass: Math.round(tall('k-ass', 10)), notat: $('k-notat').value.trim().slice(0, 140) };
    if (k.kar != null && k.kar < 1) k.kar = null;
    D.kamper.push(k);
    if ($('k-okt').checked && k.min > 0) D.okter.push({ id: k.id + 1, dato, type: 'kamp', min: k.min, rpe: 8, notat: `Kamp${k.mot ? ' mot ' + k.mot : ''}`, kampId: k.id });
    save();
    ['k-dato', 'k-mot', 'k-res', 'k-min', 'k-kar', 'k-notat'].forEach(id => { $(id).value = ''; }); $('k-mal').value = 0; $('k-ass').value = 0; $('kl-ny').open = false;
    renderTrening(); renderIdag(); renderKost();
    if (k.mal || k.ass) confetti();
    toast(k.mal ? `⚽ ${k.mal} mål! Kamp lagret ✓` : k.ass ? `🅰️ Assist! Kamp lagret ✓` : 'Kamp lagret ✓');
  });
  $('kl-tabell').addEventListener('click', e => {
    const b = e.target.closest('[data-ass]'); if (!b) return;
    const g = b.dataset.ass, y = String(sesongAar()), naa = ((D.assist || {})[y] || {})[g] || 0;
    const v = prompt(`Assist i ${KONK[g]} ${y} (hele sesongen):`, String(Math.max(naa, +b.textContent || 0)));
    if (v == null || !v.trim()) return; const n = parseInt(v, 10); if (!isFinite(n) || n < 0 || n > 60) return;
    D.assist = D.assist || {}; D.assist[y] = Object.assign({}, D.assist[y], { [g]: n }); save(); renderKamplogg(); toast(`🅰️ ${n} assist i ${KONK[g]} lagret`);
  });
  $('kl-liste').addEventListener('click', e => {
    const r = e.target.closest('[data-kred]');
    if (r) {
      const k = D.kamper.find(x => String(x.id) === r.dataset.kred); if (!k) return;
      const kar = prompt(`Karakter mot ${k.mot || 'motstander'} (1–10, fra FotMob/SofaScore):`, k.kar != null ? String(k.kar) : '');
      if (kar != null && kar.trim()) { const v = parseFloat(kar.replace(',', '.')); if (isFinite(v) && v >= 1 && v <= 10) k.kar = Math.round(v * 10) / 10; }
      const mal = prompt(`Antall mål${k.fiksKamp && k.nffMal != null ? ` (fotball.no har registrert ${k.nffMal})` : ''}:`, String(k.mal || 0));
      if (mal != null && mal.trim()) { const v = parseInt(mal, 10); if (isFinite(v) && v >= 0 && v <= 10) { k.mal = v; k.egneMal = k.nffMal != null && v !== k.nffMal; } }
      const ass = prompt('Antall assist:', String(k.ass || 0));
      if (ass != null && ass.trim()) { const v = parseInt(ass, 10); if (isFinite(v) && v >= 0 && v <= 10) k.ass = v; }
      if (k.fiksKamp) k.redigert = true;
      save(); renderTrening(); return;
    }
    const b = e.target.closest('[data-kdel]'); if (!b || !confirm('Slette denne kampen?')) return;
    const slettet = D.kamper.find(k => String(k.id) === b.dataset.kdel);
    if (slettet && slettet.fiksKamp && !D.mfSjekket.includes(slettet.fiksKamp)) D.mfSjekket.push(slettet.fiksKamp);
    D.kamper = D.kamper.filter(k => String(k.id) !== b.dataset.kdel);
    D.okter = D.okter.filter(o => String(o.kampId) !== b.dataset.kdel);
    save(); renderTrening(); renderIdag(); renderKost();
  });

  const SPORT = { soccer: 'Fotball', running: 'Løping', 'weightlifting': 'Styrke', 'functional-fitness': 'Funksjonell trening', cycling: 'Sykling', yoga: 'Yoga', walking: 'Gåtur', hiit: 'HIIT', stretching: 'Tøying', activity: 'Aktivitet' };
  const sportNavn = s => SPORT[String(s).toLowerCase()] || String(s).replace(/^./, c => c.toUpperCase());
  const typeFra = s => /soccer|football|fotball/i.test(s) ? 'fotball' : /run|løp|cycl|swim|row/i.test(s) ? 'kondis' : /weight|strength|functional|power|crossfit/i.test(s) ? 'styrke' : /yoga|stretch|walk|recovery|meditat/i.test(s) ? 'restitusjon' : /hiit|sprint/i.test(s) ? 'fart' : 'fotball';
  const rpeFra = st => st == null ? 5 : st < 6 ? 3 : st < 9 ? 4 : st < 11 ? 5 : st < 13 ? 6 : st < 15 ? 7 : st < 17 ? 8 : st < 19 ? 9 : 10;
  $('okt-gjen').addEventListener('click', () => {
    const ids = new Set(D.whoopSkip); D.whoopSkip = [];
    const n = whoopImport(); save(); renderTrening(); renderIdag(); toast(`${n || ids.size} økt${(n || ids.size) === 1 ? '' : 'er'} gjenopprettet ✓`);
  });
  $('ov-kat').addEventListener('click', e => { const b = e.target.closest('[data-kat]'); if (b) { ovKat = b.dataset.kat; renderTrening(); } });
  $('okt-liste').addEventListener('click', e => {
    const b = e.target.closest('[data-del]'); if (!b || !confirm('Slette denne økta?')) return;
    const o = D.okter.find(x => String(x.id) === b.dataset.del);
    if (o && o.whoopId && !D.whoopSkip.includes(o.whoopId)) D.whoopSkip.push(o.whoopId);
    D.okter = D.okter.filter(x => x !== o); save(); renderTrening(); renderIdag();
  });
  $('rekorder').addEventListener('click', e => {
    const b = e.target.closest('[data-rek]'); if (!b) return;
    const r = REKORDER.find(x => x[0] === b.dataset.rek);
    const inn = prompt(`${r[1]} – nytt resultat:`); if (inn == null) return;
    const v = parseFloat(inn.replace(',', '.')); if (!isFinite(v) || v <= 0) { toast('Skriv et tall'); return; }
    const gml = D.rek[r[0]];
    const bedre = !gml || (r[2] === 'lav' ? v < gml.v : v > gml.v);
    if (bedre) { D.rek[r[0]] = { v, dato: longDate(today()) }; save(); renderTrening(); confetti(); toast(gml ? `NY REKORD! 🏆 ${nb(v, r[2] === 'lav' ? 2 : 0)}` : 'Rekord lagret ✓'); }
    else toast(`Rekorden er ${nb(gml.v, r[2] === 'lav' ? 2 : 0)}. Neste gang! 💪`);
  });

  // ---------- SØVN ----------
  function timer(legg, opp) {
    const [a, b] = legg.split(':').map(Number), [c, d] = opp.split(':').map(Number);
    let m = (c * 60 + d) - (a * 60 + b); if (m <= 0) m += 1440;
    return m / 60;
  }
  function sovnSnitt(n) {
    const v = [...Array(n)].map((_, i) => sovnTimer(daysAgo(i))).filter(x => x != null);
    return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
  }
  const hm = iso => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  let sovnRedigert = false;
  const tfmt = h => `${Math.floor(h)} t ${String(Math.round((h % 1) * 60)).padStart(2, '0')} min`;
  function renderSovn() {
    const s = peek(today()).sovn, wn = wSovn(today());
    if (s) { $('i-legg').value = s.legg; $('i-opp').value = s.opp; sjekk.skval = s.kval; }
    else if (wn && wn.start && wn.slutt && !sovnRedigert) {
      // ingen egen logg i dag: bruk nøyaktige tider fra WHOOP
      $('i-legg').value = hm(wn.start); $('i-opp').value = hm(wn.slutt);
      if (wn.ytelse != null) sjekk.skval = wn.ytelse >= 90 ? 5 : wn.ytelse >= 80 ? 4 : wn.ytelse >= 70 ? 3 : wn.ytelse >= 60 ? 2 : 1;
    }
    $('sovn-timer').textContent = tfmt(timer($('i-legg').value, $('i-opp').value));
    const fraW = !s && wn && wn.start && !sovnRedigert;
    $('sovn-kilde').hidden = !fraW && !(s && wn);
    $('sovn-kilde').innerHTML = fraW ? `⌚ Hentet automatisk fra WHOOP: i seng ${hm(wn.start)}–${hm(wn.slutt)}, faktisk søvn <b>${tfmt(wn.timer)}</b>. Du trenger ikke lagre – endre bare hvis noe er feil.`
      : s && wn ? `Du har lagret egne tider. WHOOP målte ${hm(wn.start)}–${hm(wn.slutt)} (søvn ${tfmt(wn.timer)}).` : '';
    $('lagre-sovn').textContent = s ? 'Oppdater natten' : fraW ? 'Lagre med endringer' : 'Lagre natten';
    scales();
    const dager = [...Array(14)].map((_, i) => daysAgo(13 - i)), mal = sovnMal();
    const vals = dager.map(k => sovnTimer(k) || 0);
    $('sovn-chart').innerHTML = dager.map((k, i) => {
      const v = vals[i], cls = !v ? 'none' : v >= mal ? '' : v >= mal - 1 ? 'warn' : 'bad';
      return `<div class="c"><em>${v ? nb(v, v % 1 ? 1 : 0) : ''}</em><i class="${cls}" style="height:${Math.max(3, v / 12 * 100)}%"></i><span>${i === 13 ? 'i natt' : dayName(k)}</span></div>`;
    }).join('');
    const ws = wSovn(today());
    $('sovn-whoop').hidden = !ws;
    if (ws) {
      const lur = (WD().lurer || []).filter(l => l.dato === today()).reduce((a, l) => a + l.min, 0);
      $('sovn-whoop').innerHTML = `<b>WHOOP i natt:</b> ${tfmt(ws.timer)} søvn · dyp ${tfmt(ws.dyp)} · REM ${tfmt(ws.rem)}${ws.lett != null ? ` · lett ${tfmt(ws.lett)}` : ''}`
        + `${ws.ytelse != null ? `<br>Søvnytelse <b>${ws.ytelse} %</b>` : ''}${ws.effektivitet != null ? ` · effektivitet ${ws.effektivitet} %` : ''}${ws.konsistens != null ? ` · regelmessighet ${ws.konsistens} %` : ''}`
        + `${ws.respirasjon != null ? `<br>Pust ${nb(ws.respirasjon, 1)}/min` : ''}${ws.forstyrrelser != null ? ` · ${ws.forstyrrelser} oppvåkninger` : ''}${ws.vaken != null ? ` · våken ${Math.round(ws.vaken * 60)} min` : ''}`
        + `${ws.behov ? `<br>WHOOP mener du trengte <b>${tfmt(ws.behov)}</b> i natt${ws.timer < ws.behov - .25 ? ` – du manglet ${Math.round((ws.behov - ws.timer) * 60)} min. En lur på 20–30 min i dag hjelper.` : ' ✓'}` : ''}`
        + `${lur ? `<br>😴 Lur i dag: ${lur} min` : ''}`;
    }
    const s7 = sovnSnitt(7);
    const nt = (WD().sovn || []).filter(x => x.dato >= daysAgo(6) && x.start && x.slutt);
    let rytme = '';
    if (nt.length >= 3) {
      const min = iso => { const d = new Date(iso); return ((d.getHours() + 12) % 24) * 60 + d.getMinutes(); }; // minutter fra kl. 12
      const fmt = m => { const t = (Math.round(m) + 720) % 1440; return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };
      const snitt = a => a.reduce((x, y) => x + y, 0) / a.length, sd = a => { const m = snitt(a); return Math.sqrt(snitt(a.map(x => (x - m) ** 2))); };
      const l = nt.map(x => min(x.start)), o = nt.map(x => min(x.slutt)), spr = Math.round(Math.max(sd(l), sd(o)));
      rytme = `<br><br>⌚ <b>Døgnrytme</b> (WHOOP, ${nt.length} netter): legger deg i snitt <b>${fmt(snitt(l))}</b>, står opp <b>${fmt(snitt(o))}</b>. `
        + (spr <= 30 ? '<span class="up">Veldig stabilt ✓</span>' : spr <= 60 ? `Varierer ca. ±${spr} min – prøv å holde det innenfor en halvtime.` : `<span class="dn">Varierer ca. ±${spr} min.</span> Faste tider (også i helgene) gir bedre søvnkvalitet og restitusjon.`);
    }
    $('sovn-txt').innerHTML = s7 == null ? `Mål for din alder: <b>${nb(mal, 1)} timer</b> per natt.`
      : `Snitt siste 7 dager: <b>${nb(s7, 1)} t</b> (mål ${nb(mal, 1)} t). ` + (s7 >= mal ? '<span class="up">Supert – dette gir raskere restitusjon og bedre reaksjonstid ✓</span>'
        : `<span class="dn">Du mangler ca. ${nb((mal - s7) * 7, 0)} timer denne uka.</span> Prøv å legge deg 30 min tidligere.`) + rytme;
  }
  ['i-legg', 'i-opp'].forEach(id => $(id).addEventListener('input', () => { sovnRedigert = true; $('sovn-kilde').hidden = true; $('sovn-timer').textContent = tfmt(timer($('i-legg').value, $('i-opp').value)); }));
  $('lagre-sovn').addEventListener('click', () => {
    const t = timer($('i-legg').value, $('i-opp').value);
    day().sovn = { legg: $('i-legg').value, opp: $('i-opp').value, t: Math.round(t * 100) / 100, kval: sjekk.skval };
    save(); renderSovn(); renderIdag(); toast(`Søvn lagret: ${tfmt(t)} ✓`);
  });

  // ---------- TILSKUDD ----------
  // [id, ikon, navn, dose(vekt), når, hvorfor, dokumentasjon]
  const TILSKUDD = [
    ['kreatin', '💪', 'Kreatin (monohydrat)', () => '3–5 g hver dag', 'Når som helst – gjerne med frokost. Også på hviledager.',
      'Et av de best dokumenterte tilskuddene i idrett: mer kraft i korte, eksplosive aksjoner og gjentatte sprinter, og raskere restitusjon mellom dem. Full effekt etter 3–4 uker. Vanlig med 1–2 kg vektøkning (vann i musklene) – drikk godt.', 'Sterk'],
    ['omega3', '🐟', 'Omega-3 (tran / fiskeolje)', () => 'ca. 1–2 g EPA + DHA', 'Til et måltid, f.eks. frokost.',
      'Støtter hjerte, hjerne og restitusjon. Spiser du fet fisk (laks, ørret, makrell) 2–3 ganger i uka får du mye fra maten. Tran gir i tillegg vitamin D.', 'Middels'],
    ['vitd', '☀️', 'Vitamin D', () => '10–20 µg daglig (okt–apr)', 'Til et måltid med litt fett.',
      'I Nord-Norge er det nesten ingen sol om vinteren. Lavt nivå gir svakere muskler, flere skader og dårligere immunforsvar. Ta gjerne en blodprøve hos legen for å finne riktig dose. (Tar du tran, får du ofte nok derfra.)', 'Sterk ved mangel'],
    ['magnesium', '🌙', 'Magnesium', () => '200–250 mg', 'Om kvelden.',
      'Viktig for muskler og nerver, og du mister noe gjennom svette. Kan hjelpe på søvn og kramper hvis du har lavt nivå – ellers liten effekt. Ikke mer enn 250 mg fra tilskudd per dag (kan gi løs mage).', 'Lav–middels'],
    ['koffein', '☕', 'Koffein (bare kampdag)', () => `3 mg per kg ≈ ${Math.round(3 * vekt() / 10) * 10} mg`, '45–60 min før avspark.',
      'Bedre sprint, utholdenhet og fokus. Test det på trening først. Dropp det på kveldskamper hvis det ødelegger søvnen etterpå.', 'Sterk'],
    ['protein', '🥤', 'Proteinpulver (myse)', () => '20–30 g', 'Etter økt når du ikke rekker et måltid.',
      'Praktisk, men ikke bedre enn vanlig mat (melk, skyr, egg, kylling, fisk).', 'Som mat'],
  ];
  function renderTilskudd() {
    const tatt = peek(today()).tilsk || {}, i = TILSKUDD.filter(t => D.tilsk[t[0]]);
    $('tilsk-sum').textContent = i.length ? `${i.filter(t => tatt[t[0]]).length} / ${i.length} i dag` : '';
    $('tilsk-dag').innerHTML = i.length ? i.map(t => `<button data-tatt="${t[0]}" class="${tatt[t[0]] ? 'on' : ''}">${tatt[t[0]] ? '✅' : '⬜'} ${t[1]} ${esc(t[2].split(' (')[0])}<small>${esc(t[3]())}</small></button>`).join('')
      : '<p class="small muted">Velg hvilke tilskudd du bruker under, så kan du krysse av hver dag.</p>';
    $('tilsk-liste').innerHTML = TILSKUDD.map(t => `<details class="ov"><summary>${t[1]} ${esc(t[2])} <span class="lvl">${esc(t[6])}</span></summary>
      <p><b>Dose:</b> ${esc(t[3]())}<br><b>Når:</b> ${esc(t[4])}</p><p>${esc(t[5])}</p>
      <label class="sjekk"><input type="checkbox" data-bruk="${t[0]}"${D.tilsk[t[0]] ? ' checked' : ''}> Jeg bruker dette</label></details>`).join('');
  }
  $('tilsk-dag').addEventListener('click', e => {
    const b = e.target.closest('[data-tatt]'); if (!b) return;
    const d = day(); d.tilsk = d.tilsk || {}; d.tilsk[b.dataset.tatt] = !d.tilsk[b.dataset.tatt]; save(); renderTilskudd();
  });
  $('tilsk-liste').addEventListener('change', e => {
    const c = e.target.closest('[data-bruk]'); if (!c) return;
    D.tilsk[c.dataset.bruk] = c.checked; save(); renderTilskudd(); renderDagsplan();
  });

  // ---------- KOSTHOLD ----------
  function renderKost() {
    renderDrivstoff(); renderTilskudd();
    const d = peek(today()), m = d.mat || {};
    $('maltider').innerHTML = MALTIDER.map(x => `<button data-mat="${x[0]}" class="${m[x[0]] ? 'on' : ''}">${m[x[0]] ? '✅' : '⬜'} ${esc(x[1])}${x[2] ? `<small>${esc(x[2])}</small>` : ''}</button>`).join('');
    $('mat-sum').textContent = `${MALTIDER.filter(x => m[x[0]]).length} / ${MALTIDER.length}`;
    const p = d.prot || 0, pm = protMal(), k = d.karbo || 0, [k1, k2] = karboMal(), kc = d.kcal || 0, km = kcalMal();
    $('prot-sum').textContent = `${p} / ${pm} g`; $('b-prot2').style.width = clamp(p / pm, 0, 1) * 100 + '%';
    $('karbo-sum').textContent = `${k} / ${k1}–${k2} g`; $('b-karbo').style.width = clamp(k / ((k1 + k2) / 2), 0, 1) * 100 + '%';
    $('kcal-sum').textContent = `${nb(kc)} / ${nb(km)}`; $('b-kcal').style.width = clamp(kc / km, 0, 1) * 100 + '%';
    $('b-kcal').classList.toggle('over', kc > km * 1.15);
    const wi = (WD().strain || []).find(x => x.dato === daysAgo(1));
    $('prot-mal').innerHTML = `Mål i dag (${esc(DAG[dagType()][0].toLowerCase())}): protein 1,6 g per kg, karbo etter belastning, ca. ${nb(km)} kcal for en heltidsspiller på ${vekt()} kg.`
      + (wi && wi.kj ? ` ⌚ I går brente du ca. <b>${nb(Math.round(wi.kj / 4.184 / 50) * 50)} kcal</b> ifølge WHOOP.` : '')
      + (kc && kc < km * .7 && new Date().getHours() >= 19 ? ' <span class="dn">Du ligger langt under – spis et ekstra måltid før leggetid.</span>' : '');
    $('mat-kat').innerHTML = [...Object.keys(MAT_KAT), 'Mine'].map(k => `<button data-mkat="${esc(k)}" class="${k === matKat ? 'on' : ''}">${k === 'Mine' ? '⭐ Mine' : esc(k)}</button>`).join('');
    $('mat-knapper').innerHTML = matListe().map((x, i) => `<button data-prot="${i}"><span>${x[2]} ${esc(x[0])}</span><small>${x[1]} g P · ${x[3] || 0} g K · <b>${x[4] || 0} kcal</b></small></button>`).join('')
      + (matKat === 'Mine' ? '<button data-egen="1">➕ Legg til egen matvare</button>' : '');
    const sp = d.spist || [];
    $('spist').innerHTML = sp.length ? '<p class="small muted" style="margin:12px 0 4px">Spist i dag (trykk × for å angre):</p>' + sp.map((x, i) => `<span class="spist">${x[2] || ''} ${esc(x[0])} <b>${x[4] != null ? x[4] + ' kcal' : x[1] + ' g'}</b><button data-uspist="${i}" aria-label="Fjern">×</button></span>`).join('') : '';
    const v = d.vann || 0;
    $('vann-sum').textContent = `${v} glass`;
    $('glass').innerHTML = [...Array(VANN_MAL)].map((_, i) => `<button data-glass="${i + 1}" class="${i < v ? 'on' : ''}">💧</button>`).join('');
  }
  $('maltider').addEventListener('click', e => {
    const b = e.target.closest('[data-mat]'); if (!b) return;
    const d = day(); d.mat = d.mat || {}; d.mat[b.dataset.mat] = !d.mat[b.dataset.mat]; save(); renderKost();
    if (MALTIDER.every(x => d.mat[x[0]])) { confetti(); toast('Alle måltider i dag! 🥗'); }
  });
  $('mat-knapper').addEventListener('click', e => {
    if (e.target.closest('[data-egen]')) {
      const navn = (prompt('Navn på matvaren (f.eks. «Mammas lasagne»):') || '').trim().slice(0, 40); if (!navn) return;
      const tall = (t, maks) => { const v = parseFloat(String(prompt(t) || '').replace(',', '.')); return isFinite(v) && v >= 0 && v <= maks ? Math.round(v) : null; };
      const g = tall(`Gram PROTEIN i én porsjon ${navn}?`, 200); if (g == null) { toast('Skriv et tall'); return; }
      const k = tall(`Gram KARBO i én porsjon ${navn}?`, 400); if (k == null) { toast('Skriv et tall'); return; }
      let kc = tall(`KALORIER (kcal) i én porsjon ${navn}? (La stå tomt for å anslå)`, 3000);
      if (!kc) kc = Math.round((g * 4 + k * 4) / .7 / 10) * 10;
      D.egenMat = D.egenMat || []; D.egenMat.push([navn, g, '⭐', k, kc]); save(); renderKost(); toast(`${navn} lagt til under Mine ✓`); return;
    }
    const b = e.target.closest('[data-prot]'); if (!b) return;
    const f = matListe()[+b.dataset.prot], d = day(), før = d.prot || 0; if (!f) return;
    d.prot = før + f[1]; d.karbo = (d.karbo || 0) + (f[3] || 0); d.kcal = (d.kcal || 0) + (f[4] || 0);
    d.spist = d.spist || []; d.spist.push([f[0], f[1], f[2], f[3] || 0, f[4] || 0]); save(); renderKost(); renderIdag();
    if (før < protMal() && d.prot >= protMal()) { confetti(); toast('Proteinmålet er nådd! 💪'); } else toast(`+${f[1]} g protein · ${f[3] || 0} g karbo · ${f[4] || 0} kcal`);
  });
  $('prot-null').addEventListener('click', () => { if (confirm('Nullstille all mat for i dag?')) { Object.assign(day(), { prot: 0, karbo: 0, kcal: 0, spist: [] }); save(); renderKost(); renderIdag(); } });
  $('mat-kat').addEventListener('click', e => { const b = e.target.closest('[data-mkat]'); if (b) { matKat = b.dataset.mkat; renderKost(); } });
  $('spist').addEventListener('click', e => {
    const b = e.target.closest('[data-uspist]'); if (!b) return;
    const d = day(), x = (d.spist || []).splice(+b.dataset.uspist, 1)[0]; if (!x) return;
    d.prot = Math.max(0, (d.prot || 0) - x[1]); d.karbo = Math.max(0, (d.karbo || 0) - (x[3] || 0)); d.kcal = Math.max(0, (d.kcal || 0) - (x[4] || 0)); save(); renderKost(); renderIdag();
  });
  $('glass').addEventListener('click', e => {
    const b = e.target.closest('[data-glass]'); if (!b) return;
    const d = day(), n = +b.dataset.glass; d.vann = d.vann === n ? n - 1 : n; save(); renderKost(); renderIdag();
    if (d.vann === VANN_MAL) toast('Vannmålet er nådd! 💧');
  });

  // ---------- PROFIL ----------
  function renderProfil() {
    const p = D.profil;
    $('p-navn').value = p.navn || ''; $('p-fodt').value = p.fodt || ''; $('p-vekt').value = p.vekt || ''; $('p-pos').value = p.pos || ''; $('p-mal').value = p.mal || '';
    $('p-klubb').value = p.klubb || ''; $('p-liga').value = p.liga || ''; $('p-fot').value = p.fot || ''; $('p-kamp').value = p.kamp || '';
    const a = alder();
    $('sp-ava').textContent = (p.navn || 'M').trim()[0].toUpperCase();
    $('sp-navn').textContent = p.navn || 'Mario';
    $('sp-sub').textContent = [p.pos, p.klubb, p.liga].filter(Boolean).join(' · ') || 'Fyll inn profilen under';
    $('sp-alder').textContent = a == null ? '–' : a;
    $('sp-mal').hidden = !p.mal; $('sp-mal').textContent = '🎯 ' + (p.mal || '');
    $('pm-sovn').textContent = nb(sovnMal(), 1) + ' t'; $('pm-prot').textContent = protMal() + ' g'; $('pm-vann').textContent = VANN_MAL + ' glass';
    $('p-info').textContent = `Søvnmål: ${nb(sovnMal(), 1)} t${a != null ? ` (alder ${a})` : ''} · Proteinmål: ${protMal()} g · Vann: ${VANN_MAL} glass`;
    $('top-sub').textContent = [p.pos, p.klubb].filter(Boolean).join(' · ') || (p.mal ? '🎯 ' + p.mal : 'Bli den beste versjonen av deg selv');
  }
  $('p-lagre').addEventListener('click', () => {
    const fodt = $('p-fodt').value, aar = fodt ? +fodt.slice(0, 4) : null, vekt = parseFloat(String($('p-vekt').value).replace(',', '.'));
    Object.assign(D.profil, { navn: $('p-navn').value.trim() || 'Mario', fodt: aar > 1940 && aar <= new Date().getFullYear() - 8 ? fodt : '', aar: aar > 1940 && aar <= new Date().getFullYear() - 8 ? aar : null, vekt: vekt > 25 && vekt < 200 ? vekt : null, pos: $('p-pos').value, mal: $('p-mal').value.trim().slice(0, 60),
      klubb: $('p-klubb').value.trim().slice(0, 40), liga: $('p-liga').value.trim().slice(0, 40), fot: $('p-fot').value, kamp: $('p-kamp').value });
    save(); renderAll(); toast('Profil lagret ✓');
  });
  $('eksport').addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(D, null, 1)], { type: 'application/json' }));
    a.download = `mario-fotball-${today()}.json`; a.click();
  });
  $('import').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try { const j = JSON.parse(await f.text()); if (!j.dager || !j.okter) throw 0; D = Object.assign(blank(), j); save(); renderAll(); toast('Kopi hentet ✓'); }
    catch { toast('Fant ingen gyldig kopi i filen'); }
  });
  $('slett').addEventListener('click', () => { if (confirm('Slette ALLE data i appen? Dette kan ikke angres.')) { D = blank(); save(); renderAll(); toast('Alt er slettet'); } });

  // ---------- faner ----------
  // ---------- COACH: AI-trener (Claude) via serveren – nøkkelen ligger bare der ----------
  // Et kort sammendrag av dataene i appen som Coach får se. Sendes bare når noe har endret seg.
  function coachData() {
    const L = [], p = D.profil, w = WD(), f1 = x => x == null ? '–' : nb(x, 1), d0 = today();
    L.push(`I dag: ${longDate(d0)} (${d0}). Dagstype: ${DAG[dagType()][0]}. ${kampInfo().tittel}.`);
    L.push(`Profil: ${p.navn || 'Mario'}, født ${p.fodt || '2007-12-13'}, ${p.pos || 'høyreving'}, ${p.klubb || 'Rana FK'}, ${p.fot || 'Høyre'} fot, vekt ${vekt()} kg${w.kropp && w.kropp.hoyde ? `, høyde ${nb(w.kropp.hoyde * 100)} cm` : ''}${w.kropp && w.kropp.makspuls ? `, makspuls ${w.kropp.makspuls}` : ''}. Søvnmål ${nb(sovnMal(), 1)} t.`);
    const rest = (w.restitusjon || []).slice(0, 14), sovn = w.sovn || [], strain = w.strain || [];
    if (rest.length || sovn.length) {
      L.push('\nWHOOP siste 14 dager (dato: restitusjon, HRV, hvilepuls | søvn timer, ytelse, leggetid–opp | dagsstrain):');
      const datoer = [...new Set([...rest, ...sovn.slice(0, 14)].map(x => x.dato))].sort().reverse().slice(0, 14);
      datoer.forEach(k => { const r = rest.find(x => x.dato === k), sv = sovn.find(x => x.dato === k), st = strain.find(x => x.dato === k);
        L.push(`${k}: ${r ? `${r.score}% · HRV ${r.hrv} · HP ${r.hvilepuls}` : '–'} | ${sv ? `${f1(sv.timer)} t · ${sv.ytelse}% · ${hm(sv.start)}–${hm(sv.slutt)}` : '–'} | ${st ? f1(st.strain) : '–'}`); });
    } else L.push('\nWHOOP: ikke koblet til eller ingen data.');
    const okter = (w.okter || []).slice(0, 14);
    if (okter.length) { L.push('\nWHOOP-økter siste 14 (dato kl: sport, min, strain, snitt/makspuls, kcal, km, minutter i pulssone 1–5):');
      okter.forEach(o => L.push(`${o.dato} ${hm(o.start)}: ${o.sport}, ${o.min} min, strain ${f1(o.strain)}, ${o.snittpuls}/${o.makspuls} bpm, ${nb((o.kj || 0) / 4.184)} kcal${o.meter ? `, ${nb(o.meter / 1000, 1)} km` : ''}${o.soner ? `, soner ${o.soner.slice(1).join('/')}` : ''}`)); }
    const ks = sesongKamper().slice().sort((a, b) => a.dato.localeCompare(b.dato)), y = String(sesongAar());
    if (ks.length) {
      L.push(`\nKamplogg sesong ${y} (${ks.length} kamper). Format: dato, kamp-ID, H/B mot motstander, resultat (Rana–mot), turnering: rolle, minutter, mål, assist, kort, karakter | WHOOP kampdag:`);
      ks.forEach(k => { const o = (w.okter || []).filter(x => x.dato === k.dato).sort((a, b) => b.min - a.min)[0];
        L.push(`${k.dato}, ${k.fiksKamp || 'egen'}, ${k.hb} ${k.mot || '?'}, ${k.res || '?'}, ${KONK[konk(k)]}: ${k.start ? 'start' : k.inn != null ? `inn ${k.inn}'` : '–'}, ${k.min} min, ${k.mal || 0} mål, ${k.ass || 0} ass${k.gule ? `, ${k.gule} gult` : ''}${k.rode ? ', rødt' : ''}${k.kar ? `, kar ${nb(k.kar, 1)}` : ''}${o ? ` | ${o.sport} strain ${f1(o.strain)}, ${o.snittpuls}/${o.makspuls} bpm${o.meter ? `, ${nb(o.meter / 1000, 1)} km` : ''}` : ''}`); });
      const a = (D.assist || {})[y]; if (a) L.push(`Assist oppgitt av Mario for hele sesongen: ${Object.entries(a).map(([g, n]) => `${KONK[g]} ${n}`).join(', ')} (fotball.no registrerer ikke assist).`);
    }
    if (p.fiksId) L.push(`Marios spiller-ID på fotball.no: ${p.fiksId}${p.fiksNavn ? ` (${p.fiksNavn})` : ''}.`);
    const kom = fixKamper().filter(k => k.start >= naaMinus3()).slice(0, 5);
    const vr = Object.entries(D.videoRes || {}).map(([, x]) => x).sort((a, b) => String(b.dato).localeCompare(String(a.dato))).slice(0, 4);
    if (vr.length) {
      L.push('\nVideoanalyser (roboten fulgte ham i kampvideoen, og du (Coach) vurderte stillbilder av situasjonene der han var ved ballen; tid = tid i videoen):');
      vr.forEach(x => L.push(`${x.dato || '?'} mot ${x.mot || '?'} ${x.res || ''} (fulgt ${Math.round((x.fulgt || 0) * 100)} % av videoen): ${x.oppsummering} Bra: ${x.bra.join(' / ')}. Jobbe med: ${x.jobbe.join(' / ')}. Øvelser: ${x.ovelser.join(' / ')}.`
        + (x.oy.length ? ' Situasjoner: ' + x.oy.map(o => `[${o.tid || '?'}] ${o.tittel} (${o.sikkerhet}): ${o.vurdering}`).join(' ') : '')));
    }
    if (kom.length) L.push('\nKommende kamper: ' + kom.map(k => `${k.start.slice(0, 10)} ${k.tittel}`).join('; '));
    const plan = xpsOkter().filter(e => e.start.slice(0, 10) >= d0).slice(0, 10);
    if (plan.length) L.push('Treningsplan (XPS): ' + plan.map(e => `${e.start.slice(0, 16).replace('T', ' ')} ${e.tittel}`).join('; '));
    const eg = (D.okter || []).filter(o => !o.whoopId && dagDiff(o.dato) >= -14).slice(-10);
    if (eg.length) L.push('Andre økter i appen siste 14 dager: ' + eg.map(o => `${o.dato} ${o.type} ${o.min} min RPE ${o.rpe}`).join('; '));
    const d = peek(d0), [ka, kb] = karboMal(), mat = d.mat || {};
    L.push(`\nI dag – mat: protein ${d.prot || 0}/${protMal()} g, karbo ${d.karbo || 0}/${ka}–${kb} g, kalorier ${d.kcal || 0}/${kcalMal()} kcal, vann ${d.vann || 0}/${VANN_MAL} glass. Måltider: ${MALTIDER.map(x => `${x[1]} ${mat[x[0]] ? '✓' : '–'}`).join(', ')}.`);
    if ((d.spist || []).length) L.push('Spist i dag: ' + d.spist.map(x => x[0]).join(', ') + '.');
    const tl = TILSKUDD.filter(t => D.tilsk[t[0]]); if (tl.length) L.push('Tilskudd han bruker: ' + tl.map(t => t[2] + ((d.tilsk || {})[t[0]] ? ' (tatt i dag)' : '')).join(', ') + '.');
    const sj = d.sjekk; if (sj) L.push(`Innsjekk i dag (1–5): søvnkvalitet ${sj.kval}, energi ${sj.energi}, kropp ${sj.stol} (5 = ingen stølhet, 1 = vondt), humør ${sj.humor}.`);
    return L.join('\n').slice(0, 38000);
  }
  const CO_FORSLAG = ['Analyser siste kamp', 'Hvordan har formen min vært denne sesongen?', 'Bør jeg trene hardt i dag?', 'Hva bør jeg spise i dag?', 'Hvordan får jeg mer spilletid?', 'Hvordan sover jeg?'];
  // enkel og trygg visning av svaret: escape alt, så **fet**, punktlister og avsnitt
  function coachHtml(t) {
    const inl = x => esc(x).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>');
    const pkt = /^\s*([-*•]|\d+[.)])\s+/;
    return t.split(/\n{2,}/).map(blokk => {
      // del blokken i vanlige linjer og punktlister
      let html = '', tekst = [], liste = [];
      const tom = () => { if (tekst.length) html += '<p>' + tekst.map(inl).join('<br>') + '</p>'; if (liste.length) html += '<ul>' + liste.map(l => `<li>${inl(l)}</li>`).join('') + '</ul>'; tekst = []; liste = []; };
      blokk.split('\n').map(l => l.replace(/^#{1,6}\s+/, '')).forEach(l => {
        if (pkt.test(l)) { if (tekst.length) { const t2 = liste; liste = []; tom(); liste = t2; } liste.push(l.replace(pkt, '')); }
        else { if (liste.length) tom(); tekst.push(l); }
      });
      tom(); return html;
    }).join('');
  }
  const CO = { busy: false };
  function renderCoach() {
    D.coach = D.coach || { logg: [] };
    const sid = D.whoop && D.whoop.sid, klar = WH.coach && sid;
    const opp = $('co-oppsett');
    opp.hidden = !!klar;
    opp.innerHTML = !sid ? 'Coach bruker WHOOP-innloggingen din som nøkkel, så bare du kan bruke den. <b>Koble til WHOOP under Profil</b> først.'
      : WH.coach === false ? '⚙️ <b>Coach er ikke slått på ennå.</b> API-nøkkelen fra Claude-kontoen din må legges inn på GitHub (secret <code>ANTHROPIC_API_KEY</code>). Når den er lagt inn, slås Coach på automatisk.'
      : 'Sjekker om Coach er klar…';
    $('co-pill').textContent = klar ? 'Klar' : 'Ikke klar'; $('co-pill').className = 'pill' + (klar ? '' : ' gold');
    const logg = D.coach.logg;
    $('co-logg').innerHTML = logg.map(m => `<div class="co-b ${m.r}${m.feil ? ' feil' : ''}">${m.r === 'coach' ? coachHtml(m.t) : esc(m.t).replace(/\n/g, '<br>')}${m.kamper && m.kamper.length ? `<small>🏟️ Så på ${m.kamper.length} ${m.kamper.length === 1 ? 'kamprapport' : 'kamprapporter'} fra fotball.no</small>` : ''}</div>`).join('')
      + (CO.busy ? '<div class="co-b coach"><span class="co-tenker">Coach tenker <i></i><i></i><i></i></span></div>' : '');
    $('co-forslag').hidden = logg.length > 0 || !klar;
    $('co-forslag').innerHTML = CO_FORSLAG.map(f => `<button type="button" data-co="${esc(f)}">${esc(f)}</button>`).join('');
    $('co-send').disabled = CO.busy || !klar; $('co-inn').disabled = !klar;
    $('co-igjen').textContent = D.coach.igjen != null && D.coach.igjenDato === today() ? `${D.coach.igjen} spørsmål igjen i dag` : '';
    $('co-ny').hidden = !logg.length;
  }
  async function coachSend(tekst) {
    tekst = String(tekst || '').trim(); if (!tekst || CO.busy) return;
    if (!WH.url) await whoopConfig();
    const sid = D.whoop && D.whoop.sid; if (!sid || !WH.coach) { renderCoach(); return; }
    D.coach.logg.push({ r: 'du', t: tekst, tid: Date.now() }); CO.busy = true; save(); renderCoach(); coachRull();
    try {
      const j = await whoopKall('/coach', { melding: tekst, data: coachData(), fiksId: D.profil.fiksId || null }, sid);
      D.coach.logg.push({ r: 'coach', t: j.svar, kamper: j.kamper, tid: Date.now() });
      D.coach.igjen = j.igjen; D.coach.igjenDato = today();
    } catch (e) {
      D.coach.logg.push({ r: 'coach', feil: true, t: '⚠️ ' + (e.message === 'Failed to fetch' ? 'Fikk ikke kontakt. Sjekk nettet og prøv igjen.' : e.message), tid: Date.now() });
    } finally {
      D.coach.logg = D.coach.logg.slice(-60); CO.busy = false; save(); renderCoach(); coachRull();
    }
  }
  const coachRull = () => { const l = $('co-logg').lastElementChild; if (l && !$('v-coach').hidden) l.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  $('co-form').addEventListener('submit', e => { e.preventDefault(); const v = $('co-inn').value; $('co-inn').value = ''; $('co-inn').style.height = ''; coachSend(v); });
  $('co-inn').addEventListener('input', () => { const t = $('co-inn'); t.style.height = ''; t.style.height = Math.min(140, t.scrollHeight) + 'px'; });
  $('co-inn').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); $('co-form').requestSubmit(); } });
  $('co-forslag').addEventListener('click', e => { const b = e.target.closest('[data-co]'); if (b) coachSend(b.dataset.co); });
  $('co-ny').addEventListener('click', async () => {
    if (!confirm('Starte en ny samtale? Coach glemmer det dere har snakket om (dataene dine i appen blir liggende).')) return;
    D.coach.logg = []; save(); renderCoach();
    try { await whoopKall('/coach', { nullstill: true }, D.whoop && D.whoop.sid); } catch { /* ny samtale starter uansett ved neste spørsmål */ }
  });

  // ---------- VIDEOANALYSE: roboten som ser kampene dine ----------
  // Lenke, bilder og resultater ligger på serveren din (Cloudflare), aldri i det offentlige repoet.
  const VA = { jobber: null, aapen: null, valg: {}, bilder: {}, timer: 0, laster: false };
  const vaSid = () => D.whoop && D.whoop.sid;
  async function vaGet(path) {
    if (!WH.url) await whoopConfig();
    const r = await fetch(WH.url + path, { cache: 'no-store', headers: { Authorization: 'Bearer ' + vaSid() } });
    const j = await r.json().catch(() => ({ feil: 'HTTP ' + r.status }));
    if (!r.ok) { const e = new Error(j.feil || 'HTTP ' + r.status); e.status = r.status; throw e; }
    return j;
  }
  async function vaBilde(id, navn) {
    const k = id + '/' + navn;
    if (!VA.bilder[k]) VA.bilder[k] = fetch(`${WH.url}/video/bilde?id=${encodeURIComponent(id)}&navn=${encodeURIComponent(navn)}`, { headers: { Authorization: 'Bearer ' + vaSid() } })
      .then(r => { if (!r.ok) throw new Error('bilde'); return r.blob(); }).then(b => URL.createObjectURL(b)).catch(e => { delete VA.bilder[k]; throw e; });
    return VA.bilder[k];
  }
  const vaAktiv = j => ['kø', 'jobber', 'velg'].includes(j.status);
  const vaKampNavn = k => k ? `${k.hb === 'B' ? '✈️' : '🏠'} ${k.mot || 'Kamp'}${k.res ? ' ' + k.res : ''}` : 'Kamp';
  async function vaHent() {
    if (!vaSid() || VA.laster) return;
    VA.laster = true;
    try {
      const j = await vaGet('/video/liste'); VA.jobber = j.jobber || [];
      // ferdige analyser lagres kort i appen, så Coach kan bruke dem
      for (const jb of VA.jobber.filter(x => x.status === 'ferdig' && !((D.videoRes || {})[x.id]))) {
        try { const f = (await vaGet('/video/jobb?id=' + jb.id)).jobb; vaLagreRes(f); } catch { /* prøver igjen senere */ }
      }
    } catch (e) { if (e.status === 401) VA.jobber = []; }
    finally { VA.laster = false; }
    renderVideo(); vaPoll();
  }
  function vaLagreRes(f) {
    const v = f && f.resultat && f.resultat.vurdering; if (!v) return;
    D.videoRes = D.videoRes || {};
    D.videoRes[f.id] = { dato: f.kamp && f.kamp.dato, mot: f.kamp && f.kamp.mot, res: f.kamp && f.kamp.res, oppsummering: v.oppsummering || '', bra: v.bra || [], jobbe: v.jobbe_med || [], ovelser: v.ovelser || [],
      fulgt: f.resultat.tall && f.resultat.tall.andel_fulgt, oy: (v.oyeblikk || []).map(o => ({ tid: ((f.resultat.oyeblikk || []).find(x => x.nr === o.nr) || {}).tid, tittel: o.tittel, vurdering: o.vurdering, sikkerhet: o.sikkerhet })) };
    const ids = Object.keys(D.videoRes); if (ids.length > 12) delete D.videoRes[ids.sort()[0]];
    save();
  }
  function vaPoll() {
    clearTimeout(VA.timer);
    if ((VA.jobber || []).some(j => j.status === 'kø' || j.status === 'jobber') && !document.hidden) VA.timer = setTimeout(async () => {
      await vaHent();
      if (VA.aapen) { const j = (VA.jobber || []).find(x => x.id === VA.aapen); if (j && (j.status === 'velg' || j.status === 'ferdig')) vaApne(j.id); }
    }, 30000);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && vaSid() && VA.jobber && VA.jobber.some(vaAktiv)) vaHent(); });
  function renderVideo() {
    const sid = vaSid();
    $('va-krav').innerHTML = sid ? '' : '<p class="small av">Koble til WHOOP under Profil først – innloggingen din brukes som nøkkel, så bare du ser videoene og analysene dine.</p>';
    $('va-ny').hidden = !sid;
    const ks = D.kamper.filter(k => k.fiksKamp && k.min > 0).sort((a, b) => b.dato.localeCompare(a.dato)).slice(0, 40);
    const valgt = $('va-kamp').value;
    $('va-kamp').innerHTML = ks.map(k => `<option value="${esc(String(k.id))}">${esc(longDate(k.dato))} · ${esc(vaKampNavn(k))} · ${k.min} min</option>`).join('') + '<option value="">Annen kamp (treningskamp e.l.)</option>';
    if (valgt && [...$('va-kamp').options].some(o => o.value === valgt)) $('va-kamp').value = valgt;
    const js = VA.jobber || [];
    $('va-pill').textContent = js.some(j => j.status === 'jobber') ? 'Jobber…' : js.some(j => j.status === 'velg') ? 'Venter på deg' : js.some(j => j.status === 'kø') ? 'I kø' : 'Robot';
    $('va-liste').innerHTML = !sid ? '' : VA.jobber == null ? '<p class="small muted">Henter analysene dine…</p>' : js.map(j => {
      const k = j.kamp, st = { kø: '⏳ I kø', jobber: '⚙️ Jobber', velg: '👆 Din tur', ferdig: '✅ Ferdig', feil: '⚠️ Feil' }[j.status] || j.status;
      return `<div class="va-jobb" data-va="${esc(j.id)}"><div class="grow"><b>${esc(vaKampNavn(k))}</b> <span class="pill ${j.status === 'ferdig' ? '' : 'gold'}">${st}</span>
        <p class="small muted">${k && k.dato ? esc(longDate(k.dato)) + ' · ' : ''}${esc(j.melding || '')}</p>
        ${j.status === 'kø' || j.status === 'jobber' ? `<div class="va-bar"><i style="width:${Math.max(3, Math.min(100, +j.fremdrift || 0))}%"></i></div>` : ''}</div>
        ${j.status === 'velg' ? '<button class="btn tiny primary" data-vaapne="1">Velg deg selv</button>' : j.status === 'ferdig' ? '<button class="btn tiny" data-vaapne="1">Se analysen</button>' : ''}
        <button class="x" data-vaslett="1" aria-label="Slett analysen">×</button></div>`; }).join('')
      + (js.some(j => j.status === 'kø') ? '<p class="small muted">Roboten sjekker køen hvert 10. minutt (noen ganger litt sjeldnere). Du kan lukke appen imens.</p>' : '');
  }
  $('va-start').addEventListener('click', async () => {
    const url = $('va-url').value.trim();
    if (!/^https:\/\/\S+$/.test(url)) { toast('Lim inn lenken til videoen (starter med https://)'); return; }
    const k = D.kamper.find(x => String(x.id) === $('va-kamp').value);
    const kamp = k ? { fiksKamp: k.fiksKamp, dato: k.dato, mot: k.mot, hb: k.hb, res: k.res, min: k.min, start: !!k.start, inn: k.inn, ut: k.ut, mal: k.mal } : null;
    $('va-start').disabled = true;
    try {
      const j = await whoopKall('/video/start', { url, kamp, fiksId: D.profil.fiksId || null }, vaSid());
      $('va-url').value = ''; $('va-ny').open = false;
      VA.jobber = [j.jobb, ...(VA.jobber || [])];
      toast('🎥 Roboten har fått kampen! Den starter om noen minutter.');
      renderVideo(); vaPoll();
    } catch (e) { toast(e.message); }
    finally { $('va-start').disabled = false; }
  });
  $('va-liste').addEventListener('click', async e => {
    const rad = e.target.closest('[data-va]'); if (!rad) return;
    const id = rad.dataset.va;
    if (e.target.closest('[data-vaslett]')) {
      if (!confirm('Slette analysen og bildene?')) return;
      try { await whoopKall('/video/slett', { id }, vaSid()); VA.jobber = VA.jobber.filter(j => j.id !== id); if (D.videoRes) { delete D.videoRes[id]; save(); } renderVideo(); toast('Slettet'); } catch (er) { toast(er.message); }
      return;
    }
    if (e.target.closest('[data-vaapne]')) vaApne(id);
  });
  function vaLukk() { $('va-ark').hidden = true; VA.aapen = null; document.body.style.overflow = ''; }
  $('va-lukk').addEventListener('click', vaLukk);
  async function vaApne(id) {
    VA.aapen = id;
    $('va-ark').hidden = false; document.body.style.overflow = 'hidden';
    $('va-innhold').innerHTML = '<p class="small muted center">Henter…</p>';
    let j;
    try { j = (await vaGet('/video/jobb?id=' + encodeURIComponent(id))).jobb; } catch (e) { $('va-innhold').innerHTML = `<p class="small av">${esc(e.message)}</p>`; return; }
    $('va-tittel').textContent = vaKampNavn(j.kamp);
    if (j.status === 'velg') vaVelgSkjerm(j);
    else if (j.status === 'ferdig') { vaLagreRes(j); vaRapport(j); }
    else $('va-innhold').innerHTML = `<p class="small muted">${esc(j.melding || '')}</p>`;
    const el = $('va-ark'); el.scrollTop = 0;
  }
  // Steg 1: Mario trykker på seg selv i noen bilder fra kampen, så vet roboten hvem den skal følge
  function vaVelgSkjerm(j) {
    VA.valg = {};
    const bilder = j.valgBilder || [];
    $('va-innhold').innerHTML = `<p><b>Hvem er du?</b> Trykk på deg selv i bildene. Dra sidelengs for å se hele banen. Trykk i minst ett bilde – helst 3 eller flere, gjerne fra begge omgangene. Er du ikke med i et bilde, trykk «Ikke med».</p>`
      + bilder.map((b, i) => `<div class="va-velg" data-vb="${esc(b.navn)}"><div class="va-skrl"><div class="va-bilde"><img alt="Bilde ${i + 1} fra kampen">${b.bokser.map((x, n) => `<div class="bx" data-n="${n}" style="left:${x[0] * 100}%;top:${x[1] * 100}%;width:${(x[2] - x[0]) * 100}%;height:${(x[3] - x[1]) * 100}%"></div>`).join('')}</div></div>
        <div class="rad"><span class="small muted">Bilde ${i + 1} av ${bilder.length} · ${esc(fmtTid(b.t))} i videoen</span><button class="btn tiny" data-ikke="1">Ikke med</button></div></div>`).join('')
      + '<button id="va-send" class="btn primary block va-send" disabled>Velg deg selv i minst ett bilde</button>'
      + '<p class="small muted">Tips: Roboten kjenner deg igjen på drakta og hvor du er på banen. Jo flere bilder du trykker i, jo sikrere blir den.</p>';
    bilder.forEach(b => { const el = $('va-innhold').querySelector(`[data-vb="${CSS.escape(b.navn)}"]`);
      vaBilde(j.id, b.navn).then(u => { el.querySelector('img').src = u; const s = el.querySelector('.va-skrl'); requestAnimationFrame(() => { s.scrollLeft = (s.scrollWidth - s.clientWidth) / 2; }); }).catch(() => { el.querySelector('.va-bilde').innerHTML = '<p class="small av" style="padding:12px">Fikk ikke hentet bildet.</p>'; }); });
    const oppd = () => {
      const n = Object.values(VA.valg).filter(v => v != null).length;
      $('va-send').disabled = !n; $('va-send').textContent = n ? `Send til roboten (${n} ${n === 1 ? 'bilde' : 'bilder'})` : 'Velg deg selv i minst ett bilde';
      $('va-innhold').querySelectorAll('.va-velg').forEach(el => { const v = VA.valg[el.dataset.vb];
        el.querySelectorAll('.bx').forEach(bx => bx.classList.toggle('valgt', v != null && +bx.dataset.n === v));
        el.querySelector('[data-ikke]').classList.toggle('on', v === null); });
    };
    $('va-innhold').onclick = async e => {
      const vb = e.target.closest('[data-vb]'); if (!vb) return;
      const b = bilder.find(x => x.navn === vb.dataset.vb);
      if (e.target.closest('[data-ikke]')) { VA.valg[b.navn] = VA.valg[b.navn] === null ? undefined : null; oppd(); return; }
      const bil = e.target.closest('.va-bilde'); if (!bil) return;
      // nærmeste spiller til der du trykket (spillerne er små, så vi tåler litt bom)
      const r = bil.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      let best = -1, bd = Infinity;
      b.bokser.forEach((bx, n) => { const inne = x >= bx[0] && x <= bx[2] && y >= bx[1] && y <= bx[3];
        const d = inne ? 0 : Math.hypot((x - (bx[0] + bx[2]) / 2) * r.width, (y - (bx[1] + bx[3]) / 2) * r.height); if (d < bd) { bd = d; best = n; } });
      if (best < 0 || bd > 40) { toast('Trykk på en spiller med hvit ramme'); return; }
      VA.valg[b.navn] = VA.valg[b.navn] === best ? undefined : best; oppd();
    };
    $('va-send').addEventListener('click', async () => {
      const valg = Object.entries(VA.valg).filter(([, v]) => v !== undefined).map(([bilde, boks]) => ({ bilde, boks }));
      $('va-send').disabled = true;
      try {
        const r = await whoopKall('/video/valg', { id: j.id, valg }, vaSid());
        VA.jobber = (VA.jobber || []).map(x => x.id === j.id ? r.jobb : x);
        vaLukk(); renderVideo(); vaPoll();
        toast('👍 Takk! Roboten ser nå hele kampen – det tar ca. 30–60 minutter.');
      } catch (er) { toast(er.message); $('va-send').disabled = false; }
    });
    oppd();
  }
  const fmtTid = s => { s = Math.max(0, Math.round(s)); return s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  // Steg 2: rapporten
  function vaRapport(j) {
    const r = j.resultat || {}, v = r.vurdering || {}, t = r.tall || {}, oy = r.oyeblikk || [];
    const liste = (tittel, l) => l && l.length ? `<h3>${tittel}</h3><ul>${l.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
    const vo = nr => (v.oyeblikk || []).find(x => x.nr === nr) || {};
    const andel = Math.round((t.andel_fulgt || 0) * 100);
    $('va-innhold').innerHTML = `<div class="va-rap">
      ${j.kamp && j.kamp.dato ? `<p class="small muted">${esc(longDate(j.kamp.dato))}${j.kamp.min != null ? ` · ${j.kamp.min} min` : ''}${j.kamp.mal ? ` · ⚽ ${j.kamp.mal}` : ''}</p>` : ''}
      ${v.feil ? `<p class="small av">⚠️ ${esc(v.feil)}</p>` : `<div class="card"><p>${esc(v.oppsummering || '')}</p>${liste('✅ Bra', v.bra)}${liste('🎯 Jobb med', v.jobbe_med)}${liste('🏋️ Øvelser', v.ovelser)}</div>`}
      <h3>Situasjonene dine (${oy.length})</h3>
      ${oy.length ? oy.map(o => { const w = vo(o.nr); return `<div class="va-oy"><div class="card-head" style="margin:0"><b>${esc(w.tittel || 'Situasjon ' + o.nr)}</b><span class="pill">⏱ ${esc(o.tid || '')}</span></div>
        <div class="imgs">${(o.bilder || []).map(n => `<img alt="" data-vimg="${esc(n)}">`).join('')}</div>
        ${w.vurdering ? `<p class="small">${esc(w.vurdering)}</p>` : ''}${w.sikkerhet ? `<span class="va-sik ${esc(w.sikkerhet)}">Sikkerhet: ${esc(w.sikkerhet)}</span>` : ''}</div>`; }).join('')
        : '<p class="small muted">Roboten fant ingen tydelige situasjoner der du var ved ballen.</p>'}
      <p class="small muted">Roboten fulgte deg ${andel} % av tiden i videoen (${nb(t.minutter_fulgt || 0, 1)} av ${nb(t.minutter_video || 0, 1)} min) og fant ${t.situasjoner_ved_ballen || 0} situasjoner nær ballen. Tidene (⏱) er tid i videoen, så du kan spole dit i Spiideo. Bildene er stillbilder: Coach ser ikke fart og bevegelse, og kan ta feil – stol mest på vurderingene med høy sikkerhet.</p>
      <button class="btn block" id="va-coach">🤖 Snakk med Coach om kampen</button>
    </div>`;
    $('va-innhold').querySelectorAll('[data-vimg]').forEach(img => vaBilde(j.id, img.dataset.vimg).then(u => { img.src = u; }).catch(() => { img.remove(); }));
    $('va-coach').addEventListener('click', () => { vaLukk(); show('coach'); const inn = $('co-inn'); if (inn) { inn.value = `Se på videoanalysen fra kampen mot ${(j.kamp && j.kamp.mot) || 'motstanderen'}. Hva bør jeg fokusere på fremover?`; inn.focus(); } });
  }

  const RENDER = { idag: renderIdag, trening: renderTrening, kamper: renderKamper, coach: renderCoach, sovn: renderSovn, kost: renderKost, profil: renderProfil };
  function show(tab) {
    document.querySelectorAll('.view').forEach(v => { v.hidden = v.id !== 'v-' + tab; });
    document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    RENDER[tab](); window.scrollTo(0, 0);
  }
  document.querySelector('.tabs').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) show(b.dataset.tab); });
  document.addEventListener('click', e => { const b = e.target.closest('[data-goto]'); if (b) show(b.dataset.goto); });
  function renderAll() { renderXps(); renderMF(); renderProfil(); renderIdag(); renderTrening(); renderKamper(); renderSovn(); renderKost(); }

  // Rydd bort alt fra den gamle trading-appen (samme adresse): lagrede data, robot-nøkkel og varsler.
  try { Object.keys(localStorage).filter(k => k.startsWith('mat.')).forEach(k => localStorage.removeItem(k)); } catch { /* ok */ }
  try { sessionStorage.removeItem('mat.quick'); indexedDB.deleteDatabase('mario-robot'); } catch { /* ok */ }
  if ('serviceWorker' in navigator) navigator.serviceWorker.ready.then(r => r.pushManager && r.pushManager.getSubscription()).then(s => s && s.unsubscribe()).catch(() => {});

  $('ver').textContent = VER;
  renderAll();
  show(new URLSearchParams(location.search).get('tab') || 'idag');
  // ny dag mens appen står åpen
  let sist = today();
  document.addEventListener('visibilitychange', () => { if (!document.hidden && D.xps && D.xps.url && Date.now() - (D.xps.hentet || 0) > 30 * 6e4) xpsHent(false); if (!document.hidden && today() !== sist) { sist = today(); renderAll(); } });

  // ---------- WHOOP-kobling ----------
  const WH = { url: '', konfigurert: null, busy: false };
  async function whoopConfig() {
    try { const c = await (await fetch('whoop-config.json?t=' + Date.now(), { cache: 'no-store' })).json(); WH.url = (c && c.url || '').replace(/\/$/, ''); } catch { /* offline */ }
    if (WH.url) { try { const st = await (await fetch(WH.url + '/', { cache: 'no-store' })).json(); WH.konfigurert = !!st.konfigurert; WH.coach = !!st.coach; } catch { WH.konfigurert = null; } }
    if (!$('v-coach').hidden) renderCoach();
    renderWhoop();
  }
  async function whoopKall(path, body, sid) {
    const r = await fetch(WH.url + path, { method: 'POST', cache: 'no-store', headers: Object.assign({ 'Content-Type': 'application/json' }, sid ? { Authorization: 'Bearer ' + sid } : {}), body: JSON.stringify(body || {}) });
    const j = await r.json().catch(() => ({ feil: 'HTTP ' + r.status }));
    if (!r.ok) { const e = new Error(j.feil || 'HTTP ' + r.status); e.status = r.status; throw e; }
    return j;
  }
  async function whoopClaim(k) {
    if (!WH.url) await whoopConfig();
    try {
      const j = await whoopKall('/claim', { kode: k });
      D.whoop = { sid: j.sid, koblet: Date.now(), data: null, hentet: 0 }; save();
      confetti(); toast('WHOOP er koblet til ✓');
      await whoopHent(true);
    } catch (e) { toast(e.message); }
    renderWhoop();
  }
  async function whoopHent(manuell) {
    if (!D.whoop || !D.whoop.sid || WH.busy) return;
    if (!WH.url) await whoopConfig();
    if (!WH.url) return;
    WH.busy = true; renderWhoop();
    try {
      const j = await whoopKall('/data', {}, D.whoop.sid);
      D.whoop.data = { restitusjon: j.restitusjon || [], sovn: j.sovn || [], lurer: j.lurer || [], strain: j.strain || [], okter: j.okter || [], venter: j.venter || [], kropp: j.kropp || null };
      D.whoop.hentet = Date.now(); D.whoop.feil = '';
      const kv = j.kropp && j.kropp.vekt;
      if (kv && kv > 30 && kv < 200 && D.whoop.sistVekt !== kv) { D.profil.vekt = Math.round(kv); D.whoop.sistVekt = kv; }
      const nye = whoopImport();
      save();
      if (nye) toast(`⌚ ${nye} ${nye === 1 ? 'økt' : 'økter'} hentet fra WHOOP ✓`); else if (manuell) toast('WHOOP-data hentet ✓');
      renderAll();
    } catch (e) {
      D.whoop.feil = e.message; save();
      if (manuell) toast(e.message);
    } finally { WH.busy = false; renderWhoop(); }
  }
  // Legger WHOOP-økter automatisk inn i treningsloggen.
  // Har du allerede logget samme økt selv (samme dag og omtrent like lang), kobles den bare til WHOOP-dataene.
  function whoopImport() {
    let nye = 0;
    const wo = (WD().okter || []).slice().sort((a, b) => String(a.start).localeCompare(String(b.start)));
    for (const w of wo) {
      if (w.min < 5 || D.whoopSkip.includes(w.id)) continue;
      const strainTxt = `WHOOP: strain ${nb(w.strain, 1)}${w.snittpuls ? ', snittpuls ' + w.snittpuls : ''}`;
      const fra = D.okter.find(o => o.whoopId === w.id);
      if (fra) { if (fra.auto) Object.assign(fra, { min: w.min, rpe: rpeFra(w.strain), notat: strainTxt }); continue; }
      const t = typeFra(w.sport), fotball = x => x === 'fotball' || x === 'kamp';
      const lik = D.okter.find(o => !o.whoopId && o.dato === w.dato && Math.abs(o.min - w.min) <= 30 && (o.type === t || (fotball(o.type) && fotball(t))));
      if (lik) { lik.whoopId = w.id; continue; }
      D.okter.push({ id: Date.now() + nye, dato: w.dato, type: t, min: w.min, rpe: rpeFra(w.strain), notat: strainTxt, whoopId: w.id, auto: true });
      nye++;
    }
    return nye;
  }

  function renderWhoop() {
    const w = D.whoop, el = $('whoop-status'); if (!el) return;
    const koblet = !!(w && w.sid);
    $('whoop-koble').hidden = koblet; $('whoop-hent').hidden = !koblet; $('whoop-fra').hidden = !koblet;
    $('whoop-kodeboks').hidden = koblet;
    $('whoop-pill').textContent = koblet ? (w.feil ? 'Feil' : 'Koblet til') : WH.konfigurert === false ? 'Ikke klar' : 'Ikke koblet';
    $('whoop-pill').className = 'pill' + (koblet && !w.feil ? '' : ' gold');
    $('whoop-hent').textContent = WH.busy ? 'Henter…' : 'Hent nå';
    el.textContent = koblet
      ? (w.feil ? '⚠️ ' + w.feil : w.hentet ? `Sist hentet ${new Date(w.hentet).toLocaleString('nb-NO', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}.${(() => { const n = [...((w.data && w.data.okter) || []), ...((w.data && w.data.venter) || [])].filter(x => x.start).sort((a, b) => String(b.start).localeCompare(String(a.start)))[0]; return n ? ` Nyeste økt WHOOP har sendt: ${longDate(n.dato)} kl. ${hm(n.start)}${n.status ? ' (ikke ferdig beregnet)' : ''}.` : ''; })()} Restitusjon, søvn, strain og økter hentes automatisk, og øktene legges rett inn i treningsloggen.${w.data && w.data.kropp && w.data.kropp.vekt ? ` Kropp: ${nb(w.data.kropp.vekt, 1)} kg${w.data.kropp.hoyde ? ' · ' + nb(w.data.kropp.hoyde, 2) + ' m' : ''}${w.data.kropp.makspuls ? ' · makspuls ' + w.data.kropp.makspuls : ''}.` : ''}` : 'Henter data…')
      : !WH.url || WH.konfigurert === false ? 'WHOOP-koblingen settes opp nå. Når den er klar, trykker du «Koble til WHOOP».'
        : 'Logg inn med WHOOP-kontoen din. Appen får bare LESE-tilgang til restitusjon, søvn, strain og økter.';
    $('whoop-koble').disabled = !WH.url || WH.konfigurert === false;
  }
  $('whoop-koble').addEventListener('click', () => { if (WH.url) location.href = WH.url + '/login'; });
  $('whoop-hent').addEventListener('click', () => whoopHent(true));
  $('whoop-fra').addEventListener('click', async () => {
    if (!confirm('Koble fra WHOOP? Data som allerede er hentet blir liggende.')) return;
    try { await whoopKall('/logout', {}, D.whoop.sid); } catch { /* slettes lokalt uansett */ }
    D.whoop = null; save(); renderAll(); renderWhoop(); toast('WHOOP er koblet fra');
  });
  $('whoop-kode-ok').addEventListener('click', () => { const k = $('whoop-kode').value.trim(); if (k) whoopClaim(k); });

  // ---------- velkomstskjerm ved åpning ----------
  function velkommen() {
    const el = $('velkommen'); if (!el) return;
    const t = new Date().getHours(), navn = (D.profil.navn || 'Mario').trim().split(/\s+/)[0];
    $('vk-hils').textContent = bursdag() ? 'Gratulerer med dagen 🎂' : t < 5 ? 'God natt' : t < 10 ? 'God morgen' : t < 17 ? 'Velkommen tilbake' : t < 22 ? 'God kveld' : 'God natt';
    $('vk-navn').innerHTML = `<b>${esc(navn)}</b> ${bursdag() ? '🎉' : '⚽'}`;
    const chips = [], wr = wRest();
    if (wr && wr.score != null) chips.push(`<span class="${wr.score >= 67 ? 'hi' : wr.score >= 34 ? 'mid' : 'lo'}">💚 ${wr.score}% restitusjon</span>`);
    const st = streak(); if (st > 0) chips.push(`<span>🔥 ${st} ${st === 1 ? 'dag' : 'dager'} på rad</span>`);
    const { neste } = kampDiff();
    if (neste === 0) chips.push('<span class="hi">⚽ Kampdag!</span>'); else if (neste === 1) chips.push('<span>⚽ Kamp i morgen</span>'); else if (neste != null && neste <= 14) chips.push(`<span>⚽ Kamp om ${neste} dager</span>`);
    $('vk-info').innerHTML = chips.join('');
    const dt = dagType(), tips = { kamp: 'Det er kampdag. Spis godt 3–4 t før avspark og gi alt! 💪', md1: 'Dagen før kamp: lett økt, ekstra karbo og tidlig i seng.', 'md+1': 'Restitusjonsdag – rolig bevegelse, mat og søvn.', hard: 'Hard treningsdag – fyll på med energi og kjør på!', moderat: 'Moderat dag – kvalitet foran kvantitet.', lav: 'Lavsesong – bygg vanene som gjør deg bedre neste år.', trening: 'Bli den beste versjonen av deg selv.' };
    $('vk-tips').textContent = wr && wr.score != null && wr.score < 34 ? 'Kroppen er sliten i dag – prioriter restitusjon. 🧘' : tips[dt] || tips.trening;
    let borte = false;
    const lukk = () => { if (borte) return; borte = true; el.classList.add('ut'); setTimeout(() => { el.hidden = true; }, 520); };
    el.hidden = false; el.classList.remove('ut');
    el.addEventListener('click', lukk, { once: true });
    setTimeout(lukk, 3200);
  }
  // vis ved åpning, men ikke når appen bare laster seg selv på nytt etter en oppdatering
  if (Date.now() - (+sessionStorage.getItem('mf.reload') || 0) < 15000) $('velkommen').hidden = true; else velkommen();
  // og når du kommer tilbake til appen etter mer enn 30 min
  { let skjult = 0; document.addEventListener('visibilitychange', () => { if (document.hidden) skjult = Date.now(); else if (skjult && Date.now() - skjult > 30 * 60000) velkommen(); }); }

  {
    const q = new URLSearchParams(location.search), k = q.get('whoop');
    if (k) { history.replaceState(null, '', location.pathname); show('profil'); whoopClaim(k); }
    whoopConfig().then(() => { fotballHent(); if (D.whoop && D.whoop.sid && Date.now() - (D.whoop.hentet || 0) > 5 * 60000) whoopHent(false); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && D.whoop && D.whoop.sid && Date.now() - (D.whoop.hentet || 0) > 5 * 60000) whoopHent(false); });
  }

  // ---------- offline + oppdateringer (skjer av seg selv) ----------
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // last på nytt én gang når ny versjon tar over (aldri i løkke)
      const sist = +sessionStorage.getItem('mf.reload') || 0;
      if (!reloading && Date.now() - sist > 10000) { reloading = true; sessionStorage.setItem('mf.reload', Date.now()); location.reload(); }
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
      const skip = w => w && w.postMessage('skip');
      skip(reg.waiting);
      reg.addEventListener('updatefound', () => { const w = reg.installing; w && w.addEventListener('statechange', () => { if (w.state === 'installed') skip(w); }); });
      reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
    }).catch(() => {});
  }
  // «Reparer appen»: fjerner lagrede app-filer (ikke dataene dine) og laster på nytt fra nettet.
  $('reparer').addEventListener('click', async () => {
    $('reparer').textContent = 'Reparerer…';
    try { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); } catch { /* ok */ }
    try { for (const k of await caches.keys()) await caches.delete(k); } catch { /* ok */ }
    location.replace('./?r=' + Date.now());
  });
})();
