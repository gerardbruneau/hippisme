'use strict';

// Connecteur Zeturf : pages publiques uniquement (aucune session, aucune API privee).
// Le robots.txt de zeturf.fr laisse les pages de courses accessibles et interdit /*/api/ :
// on ne touche donc jamais a l'endpoint temps reel interne.

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const ORIGIN = 'https://www.zeturf.fr';

const cache = new Map(); // url -> { exp, data }

async function getText(url, ttlMs, timeoutMs = 15000) {
  const hit = cache.get(url);
  const now = Date.now();
  if (hit && hit.exp > now) return hit.data;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' },
    });
    if (!res.ok) throw new Error(`Zeturf ${res.status} sur ${url}`);
    const text = await res.text();
    cache.set(url, { exp: now + ttlMs, data: text });
    return text;
  } finally {
    clearTimeout(timer);
  }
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
  const url = estAujourdhui
    ? `${ORIGIN}/fr/programmes-et-pronostics-du-jour`
    : `${ORIGIN}/fr/reunion-du-jour/${isoDate}/R1-courses`;
  // Une journee passee ne bouge plus : on garde la page en cache longtemps.
  const html = await getText(url, estAujourdhui ? 5 * 60 * 1000 : 12 * 60 * 60 * 1000);
  return parserProgramme(html, isoDate, url);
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
  const html = await getText(url, 40 * 1000);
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
async function testerAcces() {
  const url = `${ORIGIN}/fr/programmes-et-pronostics-du-jour`;
  const debut = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' },
    });
    const texte = await res.text();
    return {
      ok: res.ok,
      statut: res.status,
      ms: Date.now() - debut,
      octets: texte.length,
      blocCotes: texte.includes('cotesInfos:'),
      url,
      heure: new Date().toISOString(),
    };
  } catch (e) {
    return { ok: false, statut: null, ms: Date.now() - debut, erreur: e.message, url, heure: new Date().toISOString() };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { programmeDuJour, cotesCourse, testerAcces };
