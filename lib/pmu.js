'use strict';

// Connecteur PMU : API publique utilisee par le site pmu.fr (TurfInfo).
// Aucune cle, aucun compte. Usage personnel, cadence moderee.

const BASE = 'https://online.turfinfo.api.pmu.fr/rest/client/1/programme';
const UA = 'Hippisme/1.0 (usage personnel)';

const cache = new Map(); // url -> { exp, data }

async function getJson(url, ttlMs, timeoutMs = 12000) {
  const hit = cache.get(url);
  const now = Date.now();
  if (hit && hit.exp > now) return hit.data;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': UA, Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`PMU ${res.status} sur ${url}`);
    const text = await res.text();
    if (!text) return null;
    const data = JSON.parse(text);
    cache.set(url, { exp: now + ttlMs, data });
    return data;
  } finally {
    clearTimeout(timer);
  }
}

// JJMMAAAA attendu par le PMU
function toPmuDate(isoDate) {
  const [y, m, d] = isoDate.split('-');
  return `${d}${m}${y}`;
}

async function programme(isoDate) {
  const data = await getJson(`${BASE}/${toPmuDate(isoDate)}`, 5 * 60 * 1000);
  if (!data || !data.programme) return null;
  const reunions = data.programme.reunions || [];
  const courses = [];
  for (const reu of reunions) {
    for (const c of reu.courses || []) {
      courses.push({
        date: isoDate,
        reunion: reu.numOfficiel,
        course: c.numOrdre,
        hippodrome: reu.hippodrome ? reu.hippodrome.libelleCourt : '',
        hippodromeLong: reu.hippodrome ? reu.hippodrome.libelleLong : '',
        pays: reu.pays ? reu.pays.code : '',
        nature: reu.nature || '',
        heureDepart: c.heureDepart || null,
        libelle: c.libelle || '',
        libelleCourt: c.libelleCourt || '',
        discipline: c.discipline || '',
        specialite: c.specialite || '',
        distance: c.distance || null,
        parcours: c.parcours || '',
        partantsDeclares: c.nombreDeclaresPartants || 0,
        statut: c.statut || '',
        categorieStatut: c.categorieStatut || '',
        paris: (c.paris || []).map((p) => (typeof p === 'string' ? p : p.typePari)),
      });
    }
  }
  return {
    courses,
    datesDisponibles: data.programme.datesProgrammesDisponibles || [],
  };
}

async function participants(isoDate, reunion, course) {
  const url = `${BASE}/${toPmuDate(isoDate)}/R${reunion}/C${course}/participants`;
  const data = await getJson(url, 4 * 60 * 1000);
  const list = (data && data.participants) || [];
  return list.map((p) => ({
    num: p.numPmu,
    nom: p.nom,
    statut: p.statut,
    jockey: p.driver || p.jockey || '',
    entraineur: p.entraineur || '',
    musique: p.musique || '',
  }));
}

async function rapportsSimpleGagnant(isoDate, reunion, course) {
  const url = `${BASE}/${toPmuDate(isoDate)}/R${reunion}/C${course}/rapports/SIMPLE_GAGNANT`;
  const data = await getJson(url, 20 * 1000);
  const out = {};
  const list = (data && data.rapportsParticipant) || [];
  for (const r of list) {
    const num = r.numPmu;
    if (!num) continue;
    out[num] = {
      sg: typeof r.rapportDirect === 'number' ? r.rapportDirect : null,
      reference: typeof r.rapportReference === 'number' ? r.rapportReference : null,
      tendance: typeof r.tendance === 'number' ? r.tendance : null,
      favoris: !!r.favoris,
    };
  }
  return { nbParticipants: (data && data.nbParticipants) || 0, cotes: out };
}

// Cotes de couplé gagnant publiees par le PMU avant la course.
// Liste souvent partielle : on renvoie ce qui existe, sans rien inventer.
async function rapportsCoupleGagnant(isoDate, reunion, course) {
  const url = `${BASE}/${toPmuDate(isoDate)}/R${reunion}/C${course}/rapports/E_COUPLE_GAGNANT`;
  const data = await getJson(url, 45 * 1000);
  const out = {};
  const list = (data && data.rapportsParticipant) || [];
  for (const r of list) {
    const nums = r.numerosParticipant || [];
    if (nums.length !== 2) continue;
    const rapport = typeof r.rapportDirect === 'number' ? r.rapportDirect : null;
    if (!rapport) continue;
    const cle = [...nums].sort((a, b) => a - b).join('-');
    out[cle] = rapport;
  }
  return out;
}

// Arrivee officielle et rapports definitifs d'une course courue.
// Attention a la forme de l'adresse : /R{n}/C{n} avec des barres obliques.
// La forme collee (/R{n}C{n}) repond 420 sur rapports-definitifs.
const PARIS_AFFICHES = ['SIMPLE_GAGNANT', 'SIMPLE_PLACE', 'COUPLE_GAGNANT', 'COUPLE_PLACE', 'TRIO'];

async function arriveeEtRapports(isoDate, reunion, course) {
  const base = `${BASE}/${toPmuDate(isoDate)}/R${reunion}/C${course}`;
  const detail = await getJson(base, 12 * 60 * 60 * 1000);
  if (!detail) return null;

  const incidents = (detail.incidents || []).map((i) => ({
    type: i.type,
    numeros: i.numeroParticipants || [],
  }));
  const nums = (type) =>
    incidents.filter((i) => i.type === type).reduce((t, i) => t.concat(i.numeros), []);

  let rapports = {};
  try {
    const brut = await getJson(`${base}/rapports-definitifs`, 12 * 60 * 60 * 1000);
    for (const pari of brut || []) {
      if (!PARIS_AFFICHES.includes(pari.typePari)) continue;
      const lignes = (pari.rapports || []).map((r) => ({
        libelle: r.libelle || '',
        combinaison: r.combinaison || '',
        euros: typeof r.dividendePourUnEuro === 'number' ? r.dividendePourUnEuro / 100 : null,
        rembourse: /remboursement/i.test(r.libelle || ''),
      }));
      if (lignes.length) rapports[pari.typePari] = lignes;
    }
  } catch (e) {
    rapports = {};
  }

  return {
    arrivee: (detail.ordreArrivee || []).map((x) => (Array.isArray(x) ? x[0] : x)),
    definitive: !!detail.arriveeDefinitive,
    nonPartants: nums('NON_PARTANT'),
    disqualifies: incidents.filter((i) => i.type !== 'NON_PARTANT').reduce((t, i) => t.concat(i.numeros), []),
    incidents,
    rapports,
  };
}

module.exports = { programme, participants, rapportsSimpleGagnant, rapportsCoupleGagnant, arriveeEtRapports, toPmuDate };
