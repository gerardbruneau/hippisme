'use strict';

// Connecteur Zeturf : pages publiques uniquement (aucune session, aucune API privee).
// Le robots.txt de zeturf.fr laisse les pages de courses accessibles et interdit /*/api/ :
// on ne touche donc jamais a l'endpoint temps reel interne.

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const ORIGIN = 'https://www.zeturf.fr';
// Certains reseaux resolvent « www.zeturf.fr » et « zeturf.fr » differemment : l'un peut
// repondre une page vide. On essaie les deux formes, dans cet ordre, et on garde celle
// qui vient de marcher pour les appels suivants. C'est la meme page publique.
const ORIGINES = (process.env.ZETURF_ORIGINES || 'https://www.zeturf.fr,https://zeturf.fr')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

const cache = new Map(); // url -> { exp, data }
let origineActive = ORIGINES[0];

async function lireUne(origine, chemin, timeoutMs) {
  const url = origine + chemin;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' },
    });
    if (!res.ok) throw new Error(`Zeturf ${res.status} sur ${url}`);
    const text = await res.text();
    if (text.length < 5000) throw new Error(`reponse vide (${text.length} octets) sur ${url}`);
    return { text, url };
  } finally {
    clearTimeout(timer);
  }
}

// Lit une page, en essayant la forme d'adresse qui a marche en dernier puis l'autre.
async function getText(chemin, ttlMs, timeoutMs = 15000) {
  const cle = chemin;
  const hit = cache.get(cle);
  const now = Date.now();
  if (hit && hit.exp > now) return hit.data;
  const ordre = [origineActive, ...ORIGINES.filter((o) => o !== origineActive)];
  let derniereErreur = null;
  for (const origine of ordre) {
    try {
      const { text } = await lireUne(origine, chemin, timeoutMs);
      origineActive = origine;
      cache.set(cle, { exp: now + ttlMs, data: text });
      return text;
    } catch (e) {
      derniereErreur = e;
    }
  }
  throw derniereErreur || new Error('Zeturf injoignable');
}

// Programme d'une journee : une seule page liste toutes les courses avec leur heure de depart.
// Aujourd'hui, c'est la page "programmes et pronostics du jour". Pour une journee passee, les pages
// /fr/reunion-du-jour/{date}/R1-... renvoient la meme liste complete (toutes reunions confondues),
// quel que soit le nom d'hippodrome mis dans l'adresse.
function parserProgramme(html, isoDate, url) {
  const reunions = {};
  const reReunion = /\/fr\/reunion-du-jour\/(\d{4}-\d{2}-\d{2})\/R(\d+)-([a-z0-9-]+)/g;
  let m;
  while ((m = reReunion.exec(html))) {
    reunions[Number(m[2])] = { hippodromeSlug: m[3] };
  }

  const courses = [];
  const reCourse =
    /data-depart="(\d+)"[\s\S]{0,800}?href="\/fr\/course-du-jour\/(\d{4}-\d{2}-\d{2})\/R(\d+)C(\d+)-([a-z0-9-]+)"/g;
  while ((m = reCourse.exec(html))) {
    const date = m[2];
    if (date !== isoDate) continue;
    courses.push({
      reunion: Number(m[3]),
      course: Number(m[4]),
      slug: m[5],
      departMs: Number(m[1]) * 1000,
      url: `${ORIGIN}/fr/course-du-jour/${date}/R${m[3]}C${m[4]}-${m[5]}`,
      hippodromeSlug: (reunions[Number(m[3])] || {}).hippodromeSlug || '',
    });
  }
  return { url, reunions, courses };
}

function aujourdhuiParis() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
}

async function programmeDuJour(isoDate) {
  const estAujourdhui = isoDate === aujourdhuiParis();
  const chemin = estAujourdhui
    ? '/fr/programmes-et-pronostics-du-jour'
    : `/fr/reunion-du-jour/${isoDate}/R1-courses`;
  // Une journee passee ne bouge plus : on garde la page en cache longtemps.
  const html = await getText(chemin, estAujourdhui ? 5 * 60 * 1000 : 12 * 60 * 60 * 1000);
  return parserProgramme(html, isoDate, origineActive + chemin);
}

function extractCotesInfos(html) {
  const idx = html.indexOf('cotesInfos:');
  if (idx < 0) return null;
  const start = html.indexOf('{', idx);
  if (start < 0) return null;
  let depth = 0;
  let end = -1;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end < 0) return null;
  try {
    return JSON.parse(html.slice(start, end + 1));
  } catch {
    return null;
  }
}

// Cotes d'une course : SG, SP (min/max), ZC = Zecouillon, ZS = Zeshow.
async function cotesCourse(url) {
  const chemin = (() => {
    try {
      const u = new URL(url);
      return u.pathname + u.search;
    } catch (e) {
      return url;
    }
  })();
  const html = await getText(chemin, 40 * 1000);
  const blob = extractCotesInfos(html);
  if (!blob) return { ok: false, raison: 'bloc cotes introuvable dans la page', url };

  const cols = blob.displayedColumns || {};
  const cotes = {};
  for (const key of Object.keys(blob)) {
    if (!/^\d+$/.test(key)) continue;
    const entry = blob[key] || {};
    const o = entry.odds || {};
    const num = (v) => (typeof v === 'number' && v > 0 ? v : null);
    cotes[Number(key)] = {
      sg: num(o.SG),
      spMin: num(o.SPMin),
      spMax: num(o.SPMax),
      zc: num(o.ZC),
      zs: num(o.ZS),
      reference: num(o.reference),
      progression: entry.oddsprogress_single || null,
    };
  }
  return {
    ok: true,
    url,
    referenceDateTime: blob.referenceDateTime || null,
    colonnes: { sg: !!cols.hasSG, sp: !!cols.hasSP, zc: !!cols.hasZC, zs: !!cols.hasZS },
    meilleureCoteSG: blob.meilleureCoteSG || null,
    cotes,
  };
}

// Test d'acces brut : sert a savoir si Zeturf repond depuis cette machine, et avec quel
// code. C'est ce qui distingue un blocage d'adresse IP d'un probleme d'application.
// Teste les deux formes d'adresse et dit laquelle repond.
async function testerAcces() {
  const chemin = '/fr/programmes-et-pronostics-du-jour';
  const resultats = [];
  for (const origine of ORIGINES) {
    const debut = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const res = await fetch(origine + chemin, {
        signal: ctrl.signal,
        headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' },
      });
      const texte = await res.text();
      resultats.push({
        origine,
        ok: res.ok && texte.length > 5000,
        statut: res.status,
        ms: Date.now() - debut,
        octets: texte.length,
      });
    } catch (e) {
      resultats.push({ origine, ok: false, statut: null, ms: Date.now() - debut, erreur: e.message });
    } finally {
      clearTimeout(timer);
    }
  }
  const bon = resultats.find((r) => r.ok);
  if (bon) origineActive = bon.origine;
  return {
    ok: !!bon,
    origineOk: bon ? bon.origine : null,
    origineUtilisee: origineActive,
    resultats,
    heure: new Date().toISOString(),
  };
}

// ---- Rapports definitifs ----------------------------------------------------
// La page publique d'une course courue porte les rapports definitifs : des tableaux
// « rapports-table--NN », une colonne par type de pari, une ligne par combinaison, un
// montant pour 1 EUR. Le robots.txt de zeturf.fr laisse ces pages ouvertes (seuls
// /*/api/, /*/state, /*/dermins, /*/ia/*, /api et les pages de compte sont interdits) :
// on les lit comme un visiteur, sans session et sans toucher a l'API des cotes.
const PARIS_RAPPORTS = {
  'Simple gagnant': 'SIMPLE_GAGNANT',
  'Simple placé': 'SIMPLE_PLACE',
  'Jumelé gagnant': 'COUPLE_GAGNANT',
  'Jumelé placé': 'COUPLE_PLACE',
  Trio: 'TRIO',
  Triordre: 'TRIO_ORDRE',
};

// Chaque ligne d'un tableau est faite de cellules ; une cellule vide n'a pas de
// montant. C'est la position de la cellule qui donne le type de pari : un montant lu
// dans l'ordre de la ligne se tromperait de colonne des qu'une case est vide.
function parserRapports(html) {
  const tables = {};
  for (const bloc of String(html).split('data-turbo-stream-id="rapports-table--').slice(1)) {
    const labels = [...bloc.matchAll(/<span class="categoryGroupLabel">([^<]+)<\/span>/g)].map((m) =>
      m[1].trim()
    );
    if (!labels.length) continue;
    for (const morceau of bloc.split('<div class="table-row">').slice(1)) {
      const cellules = morceau.split('<div class="table-cell">').slice(1);
      if (cellules.length < 2) continue;
      const combinaison = (cellules[0].match(/<strong>([^<]+)<\/strong>/) || [])[1];
      if (!combinaison) continue;
      cellules.slice(1).forEach((cellule, i) => {
        const type = PARIS_RAPPORTS[labels[i]];
        if (!type) return;
        const m = cellule.match(/<b class="montant">\s*([0-9]+),([0-9]{2})\s*€/);
        if (!m) return;
        const euros = Number(`${m[1]}.${m[2]}`);
        if (!tables[type]) tables[type] = {};
        const cle = combinaison.trim();
        if (!(cle in tables[type])) tables[type][cle] = euros;
      });
    }
  }
  return tables;
}

// Rapports d'une course, lus sur son adresse publique. Le cache de getText (6 h par
// defaut) evite de relire la page a chaque rafraichissement : les rapports definitifs
// ne changent plus une fois publies.
async function rapportsCourse(url, ttlMs = 6 * 60 * 60 * 1000) {
  const chemin = String(url || '').replace(/^https?:\/\/[^/]+/, '');
  if (!chemin) throw new Error('adresse de course manquante');
  return parserRapports(await getText(chemin, ttlMs));
}

module.exports = { programmeDuJour, cotesCourse, testerAcces, parserRapports, rapportsCourse };
