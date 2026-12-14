'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const pmu = require('./lib/pmu');
const zeturf = require('./lib/zeturf');
const { rapprocherCourse, construireSelection } = require('./lib/selection');
const pastille = require('./lib/pastille');

// Marque de version, affichee dans la page : permet de verifier d'un coup d'oeil
// quelle version tourne sur la machine, sans ouvrir de fichier.
const VERSION = '2026-12-14 14:05';

const PORT = Number(process.env.PORT || 8099);
const REFRESH_MS = Number(process.env.REFRESH_MS || 45000);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const CONCURRENCE = Number(process.env.CONCURRENCE || 4);

fs.mkdirSync(DATA_DIR, { recursive: true });

// ---- Journal de la pastille -------------------------------------------------
// Une ligne par course et par jour : les deux favoris de la regle, leurs cotes
// Zeturf et PMU, l'estimation, puis l'arrivee et le rapport reel du couple. Il sert
// a remesurer le coefficient dans quelques semaines, et a verifier que la couleur
// colle au rapport reel.
const FICHIER_JOURNAL = path.join(DATA_DIR, 'journal-pastille.json');
let journalPastille = {};
let journalModifie = false;

function chargerJournalPastille() {
  try {
    journalPastille = JSON.parse(fs.readFileSync(FICHIER_JOURNAL, 'utf8')) || {};
  } catch (e) {
    journalPastille = {};
  }
}

function ecrireJournalPastille() {
  if (!journalModifie) return;
  try {
    fs.writeFileSync(FICHIER_JOURNAL, JSON.stringify(journalPastille));
    journalModifie = false;
  } catch (e) {
    // un journal non ecrit ne doit jamais empecher l'affichage
  }
}

// Les lignes de rapports Zeturf qui correspondent a l'arrivee, dans la meme forme que
// celles du PMU : une entree par type de pari affiche dans l'application.
function lignesRapportsZeturf(tables, arrivee) {
  if (!tables || !arrivee || arrivee.length < 2) return null;
  const out = {};
  const prend = (type, combis) => {
    const table = tables[type];
    if (!table) return;
    const lignes = [];
    for (const combi of combis) {
      if (table[combi] != null) lignes.push({ combinaison: combi, euros: table[combi] });
    }
    if (lignes.length) out[type] = lignes;
  };
  const [a, b, c3] = arrivee;
  prend('SIMPLE_GAGNANT', [String(a)]);
  if (c3 != null) prend('SIMPLE_PLACE', [String(a), String(b), String(c3)]);
  prend('COUPLE_GAGNANT', [`${a}-${b}`, `${b}-${a}`]);
  if (c3 != null) prend('TRIO', [`${a}-${b}-${c3}`]);
  return Object.keys(out).length ? out : null;
}

// Les favoris et l'estimation se figent au depart : apres, les cotes ne veulent
// plus dire la meme chose. L'arrivee et le rapport, eux, arrivent apres.
function noterAuJournal(cle, infos) {
  const ancien = journalPastille[cle] || {};
  const rec = { ...ancien, ...infos };
  if (ancien.figes) {
    for (const champ of ['favoris', 'rapportEstime', 'cout', 'couleur', 'source', 'heureDepart', 'hippodrome', 'reunion', 'course', 'date']) {
      if (ancien[champ] !== undefined) rec[champ] = ancien[champ];
    }
  }
  if (infos.etatCourse === 'partie' || infos.arrivee) rec.figes = true;
  journalPastille[cle] = rec;
  journalModifie = true;
}

// Reglages choisis dans la fenetre Parametres, gardes d'un lancement a l'autre.
const CHEMIN_REGLAGES = path.join(DATA_DIR, 'reglages.json');
const REGLAGES_DEFAUT = { coursesFrancaisesSeulement: true, partantsMinimum: 10 };

function normaliserReglages(brut) {
  const r = brut || {};
  const min = Number(r.partantsMinimum);
  return {
    coursesFrancaisesSeulement:
      r.coursesFrancaisesSeulement === undefined
        ? REGLAGES_DEFAUT.coursesFrancaisesSeulement
        : !!r.coursesFrancaisesSeulement,
    partantsMinimum: Number.isFinite(min)
      ? Math.min(24, Math.max(4, Math.round(min)))
      : REGLAGES_DEFAUT.partantsMinimum,
  };
}

function cheminEtatJour(date) {
  return path.join(DATA_DIR, `etat-${date}.json`);
}

function lireEtatJour(date) {
  try {
    const brut = JSON.parse(fs.readFileSync(cheminEtatJour(date), 'utf8'));
    if (brut && brut.ok && brut.date === date) return brut;
  } catch (e) {
    // pas de cache, ou cache illisible : on refera le releve
  }
  return null;
}

function chargerReglages() {
  try {
    return normaliserReglages(JSON.parse(fs.readFileSync(CHEMIN_REGLAGES, 'utf8')));
  } catch {
    return { ...REGLAGES_DEFAUT };
  }
}

function sauverReglages() {
  try {
    fs.writeFileSync(CHEMIN_REGLAGES, JSON.stringify(reglages, null, 2));
  } catch (e) {
    console.error('reglages non sauves :', e.message);
  }
}

let reglages = chargerReglages();
chargerJournalPastille();

function lireCorps(req) {
  return new Promise((resolve) => {
    let brut = '';
    req.on('data', (morceau) => {
      brut += morceau;
      if (brut.length > 20000) req.destroy();
    });
    req.on('end', () => resolve(brut));
    req.on('error', () => resolve(brut));
  });
}

let etat = {
  ok: false,
  date: null,
  genere: null,
  dureeMs: null,
  courses: [],
  resume: {},
  erreurs: [],
  avertissements: [],
};
let historique = {}; // cle -> [{t, v}]
let historiqueDate = null;
let enCours = null;
let dernierRefresh = 0;
let dateVoulue = null;
// Compteur d'appels reseau du dernier releve, pour surveiller la charge envoyee au PMU.
const appels = { pmu: 0, zeturf: 0 };

// Cache par course : on ne redemande au PMU que ce qui a pu changer. Sans cela, un releve
// toutes les 45 s envoyait plus de 150 requetes au PMU, qui finissait par bloquer l'acces.
// Avancement du releve en cours, lu par la page pour afficher une barre de progression.
const progression = { actif: false, date: null, fait: 0, total: 0 };

// Heure du dernier succes Zeturf, pour pouvoir le dire clairement quand ca ne repond plus.
let dernierZeturfOk = null;

const cacheCourses = new Map(); // cle -> { participants, tParticipants, cotes, tCotes, couples, tCouples, zCotes, tZCotes }

// Cadence de relevé selon l'heure du départ : plus la course approche, plus on rafraîchit.
// Une course partie ne bouge plus : plus aucune requête pour elle.
function delaiReleve(heureDepart, maintenant) {
  if (!heureDepart) return 5 * 60 * 1000;
  const avant = heureDepart - maintenant;
  if (avant <= 0) return Infinity;
  if (avant <= 20 * 60 * 1000) return 60 * 1000;
  if (avant <= 90 * 60 * 1000) return 3 * 60 * 1000;
  return 10 * 60 * 1000;
}

function dateParis(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(d);
}

function cheminHistorique(date) {
  return path.join(DATA_DIR, `historique-${date}.json`);
}

function chargerHistorique(date) {
  if (historiqueDate === date) return;
  historiqueDate = date;
  historique = {};
  try {
    const brut = fs.readFileSync(cheminHistorique(date), 'utf8');
    historique = JSON.parse(brut) || {};
  } catch {
    historique = {};
  }
}

function sauverHistorique() {
  if (!historiqueDate) return;
  try {
    fs.writeFileSync(cheminHistorique(historiqueDate), JSON.stringify(historique));
  } catch (e) {
    console.error('historique non sauve:', e.message);
  }
}

function ajouterHistorique(cle, valeur) {
  if (typeof valeur !== 'number' || !Number.isFinite(valeur)) return;
  const serie = historique[cle] || (historique[cle] = []);
  const t = Date.now();
  const dernier = serie[serie.length - 1];
  if (dernier && Math.abs(dernier.v - valeur) < 0.001 && t - dernier.t < 60000) return;
  serie.push({ t, v: valeur });
  if (serie.length > 300) serie.splice(0, serie.length - 300);
}

async function enSeries(items, limite, worker) {
  const resultats = new Array(items.length);
  let index = 0;
  const runners = Array.from({ length: Math.min(limite, items.length) }, async () => {
    while (index < items.length) {
      const i = index++;
      resultats[i] = await worker(items[i], i);
    }
  });
  await Promise.all(runners);
  return resultats;
}

// Ordre garanti de la liste : heure de depart croissante, la course qui part le
// plus tot en haut. L'horodatage est absolu, donc l'ordre est le meme en heure de
// Paris qu'en heure de Mexico. Une course sans heure connue passe a la fin au lieu
// de remonter en tete, et a heure egale on tranche par hippodrome puis par numero
// de course : l'ordre ne bouge plus d'un releve a l'autre.
function comparerParDepart(a, b) {
  const ta = Number.isFinite(a.heureDepart) ? a.heureDepart : Infinity;
  const tb = Number.isFinite(b.heureDepart) ? b.heureDepart : Infinity;
  if (ta !== tb) return ta - tb;
  const ha = String(a.hippodrome || '');
  const hb = String(b.hippodrome || '');
  if (ha !== hb) return ha.localeCompare(hb, 'fr');
  if ((a.reunion || 0) !== (b.reunion || 0)) return (a.reunion || 0) - (b.reunion || 0);
  return (a.course || 0) - (b.course || 0);
}

// Les journees passees proposees dans le selecteur : les 14 jours qui precedent aujourd'hui (Paris).
// La profondeur est une simple constante, pour pouvoir remonter plus loin plus tard.
const JOURS_PASSES_PROPOSES = Number(process.env.JOURS_PASSES || 14);

function joursPasses(isoAujourdhui) {
  const liste = [];
  const base = new Date(`${isoAujourdhui}T12:00:00Z`);
  for (let i = 1; i <= JOURS_PASSES_PROPOSES; i += 1) {
    const d = new Date(base.getTime() - i * 24 * 3600 * 1000);
    liste.push(d.toISOString().slice(0, 10));
  }
  return liste.reverse(); // du plus ancien au plus recent
}

async function construireEtat(date) {
  const debut = Date.now();
  // On fige les reglages du releve : si l'utilisateur les change pendant le releve,
  // le resultat reste coherent avec ce qui est annonce.
  const reglagesReleve = { ...reglages };
  const erreurs = [];
  const avertissements = [];

  appels.pmu = 0;
  appels.zeturf = 0;
  progression.actif = true;
  progression.date = date;
  progression.fait = 0;
  progression.total = 0;
  const prog = await pmu.programme(date);
  appels.pmu += 1;
  if (!prog) throw new Error('programme PMU indisponible');

  const jourPasse = date < dateParis();
  let zet = null;
  try {
    zet = await zeturf.programmeDuJour(date);
    appels.zeturf += 1;
    dernierZeturfOk = new Date().toISOString();
  } catch (e) {
    avertissements.push(`programme Zeturf indisponible : ${e.message}`);
  }
  if (!zet) avertissements.push('cotes Zeturf indisponibles pour cette journee');

  const porteePays = reglagesReleve.coursesFrancaisesSeulement ? 'FRA' : null;
  const eligibles = prog.courses.filter(
    (c) => (!porteePays || c.pays === porteePays) && c.partantsDeclares >= reglagesReleve.partantsMinimum
  );
  const coursesZeturf = zet ? zet.courses : [];

  // On apparie d'abord toutes les courses sans appel reseau : si Zeturf ne renvoie qu'une
  // liste tronquee ou vide, on sait tout de suite qu'il faut passer aux cotes PMU.
  const appariements = new Map();
  for (const c of eligibles) appariements.set(`R${c.reunion}C${c.course}`, rapprocherCourse(c, coursesZeturf));
  const nbApparies = [...appariements.values()].filter((a) => a.z).length;
  const tauxApparies = eligibles.length ? nbApparies / eligibles.length : 0;
  const zeturfInutilisable = !zet || eligibles.length === 0 || tauxApparies < 0.5;

  progression.total = eligibles.length;
  const traitees = await enSeries(eligibles, jourPasse ? Math.min(4, CONCURRENCE) : CONCURRENCE, async (c) => {
    const appariement = appariements.get(`R${c.reunion}C${c.course}`) || { z: null, methode: null, score: 0 };
    const z = appariement.z;

    const cle = `${date}|R${c.reunion}C${c.course}`;
    const cache = cacheCourses.get(cle) || {};
    const maintenant0 = Date.now();
    const delai = delaiReleve(c.heureDepart, maintenant0);

    let partants = cache.participants || [];
    const partantsPerimes = !cache.participants || maintenant0 - (cache.tParticipants || 0) > 10 * 60 * 1000;
    if (partantsPerimes && (delai !== Infinity || !cache.participants)) {
      try {
        partants = await pmu.participants(date, c.reunion, c.course);
        appels.pmu += 1;
        cache.participants = partants;
        cache.tParticipants = maintenant0;
      } catch (e) {
        erreurs.push(`partants PMU R${c.reunion}C${c.course} : ${e.message}`);
      }
    }

    let cotesPmu = cache.cotes || { cotes: {} };
    const cotesPerimees = !cache.cotes || maintenant0 - (cache.tCotes || 0) > delai;
    if (cotesPerimees && (delai !== Infinity || !cache.cotes)) {
      try {
        cotesPmu = await pmu.rapportsSimpleGagnant(date, c.reunion, c.course);
        appels.pmu += 1;
        cache.cotes = cotesPmu;
        cache.tCotes = maintenant0;
      } catch (e) {
        erreurs.push(`cotes PMU R${c.reunion}C${c.course} : ${e.message}`);
      }
    }

    let couplesPmu = cache.couples || {};
    const delaiCouples = Math.max(delai, 5 * 60 * 1000);
    const couplesPerimes = !cache.couples || maintenant0 - (cache.tCouples || 0) > delaiCouples;
    if (couplesPerimes && (delai !== Infinity || !cache.couples)) {
      try {
        couplesPmu = await pmu.rapportsCoupleGagnant(date, c.reunion, c.course);
        appels.pmu += 1;
        cache.couples = couplesPmu;
        cache.tCouples = maintenant0;
      } catch (e) {
        erreurs.push(`couplé PMU R${c.reunion}C${c.course} : ${e.message}`);
      }
    }

    let cotesZ = cache.zCotes || { ok: false, cotes: {} };
    const zPerimees = !cache.zCotes || maintenant0 - (cache.tZCotes || 0) > delai;
    if (z && !zeturfInutilisable && zPerimees && (delai !== Infinity || !cache.zCotes)) {
      try {
        cotesZ = await zeturf.cotesCourse(z.url);
        appels.zeturf += 1;
        cache.zCotes = cotesZ;
        cache.tZCotes = maintenant0;
        if (cotesZ.ok) dernierZeturfOk = new Date().toISOString();
      } catch (e) {
        erreurs.push(`cotes Zeturf R${c.reunion}C${c.course} : ${e.message}`);
      }
    }

    const parNum = new Map();
    for (const p of partants) {
      parNum.set(p.num, {
        num: p.num,
        nom: p.nom,
        statut: p.statut,
        jockey: p.jockey,
        entraineur: p.entraineur,
        musique: p.musique,
        coteZeturf: null,
        coteReference: null,
        zc: null,
        zs: null,
        spMin: null,
        spMax: null,
        progression: null,
        cotePmu: null,
        tendancePmu: null,
      });
    }
    if (cotesZ.ok) {
      for (const [numStr, cz] of Object.entries(cotesZ.cotes)) {
        const num = Number(numStr);
        const runner = parNum.get(num) || {
          num,
          nom: `N°${num}`,
          statut: 'PARTANT',
          jockey: '',
          entraineur: '',
          musique: '',
        };
        runner.coteZeturf = cz.sg;
        runner.coteReference = cz.reference;
        runner.zc = cz.zc;
        runner.zs = cz.zs;
        runner.spMin = cz.spMin;
        runner.spMax = cz.spMax;
        runner.progression = cz.progression;
        parNum.set(num, runner);
      }
    }
    for (const [numStr, cp] of Object.entries(cotesPmu.cotes || {})) {
      const num = Number(numStr);
      const runner = parNum.get(num);
      if (!runner) continue;
      runner.cotePmu = cp.sg;
      runner.tendancePmu = cp.tendance;
    }

    const runners = [...parNum.values()].sort((a, b) => a.num - b.num);
    // Source des cotes pour cette course : Zeturf s'il en donne, PMU sinon. Aucune cote
    // n'est inventee : si le PMU n'en donne pas non plus, la course reste sans selection.
    const aCotesZeturf =
      !zeturfInutilisable &&
      cotesZ.ok &&
      Object.values(cotesZ.cotes || {}).some((x) => typeof x.sg === 'number' && x.sg > 0);
    const sourceCotes = aCotesZeturf ? 'zeturf' : 'pmu';
    const selection = construireSelection(
      c.partantsDeclares,
      runners,
      reglagesReleve.partantsMinimum,
      sourceCotes
    );

    const cleBase = `${date}|R${c.reunion}C${c.course}|${z ? z.slug : 'sans-zeturf'}`;
    for (const r of selection.runners) {
      if (typeof r.coteZeturf === 'number') {
        ajouterHistorique(`${cleBase}|${r.num}|zeturf`, r.coteZeturf);
      }
      if (typeof r.cotePmu === 'number') {
        ajouterHistorique(`${cleBase}|${r.num}|pmu`, r.cotePmu);
      }
    }
    const series = {};
    for (const r of selection.runners) {
      series[r.num] = {
        zeturf: (historique[`${cleBase}|${r.num}|zeturf`] || []).slice(-60),
        pmu: (historique[`${cleBase}|${r.num}|pmu`] || []).slice(-60),
      };
    }

    const maintenant = Date.now();
    const aDesCotesPmu = Object.keys(cotesPmu.cotes || {}).length > 0;
    const cotesDisponibles = selection.cotesOuvertes || aDesCotesPmu;
    let etatCourse = 'a_venir';
    let raisonSansCotes = null;
    if (!cotesDisponibles) {
      etatCourse = 'cotes_non_ouvertes';
      raisonSansCotes = 'les cotes ne sont pas encore ouvertes';
    } else if (!z) {
      etatCourse = 'zeturf_indisponible';
      raisonSansCotes = 'course non rapprochee chez Zeturf';
    } else if (!cotesZ.ok) {
      etatCourse = 'zeturf_indisponible';
      raisonSansCotes = cotesZ.raison || 'cotes Zeturf illisibles';
    } else if (!selection.cotesOuvertes) {
      etatCourse = 'zeturf_indisponible';
      raisonSansCotes = 'cotes Zeturf pas encore publiees';
    }
    if (c.heureDepart && maintenant >= c.heureDepart) etatCourse = 'partie';
    else if (etatCourse === 'a_venir' && c.heureDepart && c.heureDepart - maintenant < 10 * 60 * 1000) {
      etatCourse = 'imminent';
    }

    // Arrivee et rapports officiels : une seule fois, deux minutes apres le depart.
    let arrivee = cache.arrivee || null;
    if (!arrivee && c.heureDepart && maintenant0 > c.heureDepart + 2 * 60 * 1000) {
      try {
        arrivee = await pmu.arriveeEtRapports(date, c.reunion, c.course);
        appels.pmu += 2;
        cache.arrivee = arrivee;
      } catch (e) {
        erreurs.push(`arrivée PMU R${c.reunion}C${c.course} : ${e.message}`);
      }
    }

    // Rapports Zeturf definitifs : la page publique de la course les porte une fois
    // l'arrivee connue. On ne la lit qu'apres le depart, et le cache de lib/zeturf
    // (6 h) evite de la relire a chaque rafraichissement.
    let rapportsZeturf = cache.rapportsZeturf || null;
    if (
      !rapportsZeturf &&
      z &&
      z.url &&
      arrivee &&
      arrivee.arrivee &&
      arrivee.arrivee.length >= 2 &&
      c.heureDepart &&
      maintenant0 > c.heureDepart + 3 * 60 * 1000
    ) {
      try {
        const tables = await zeturf.rapportsCourse(z.url);
        if (tables && Object.keys(tables).length) {
          rapportsZeturf = tables;
          cache.rapportsZeturf = tables;
        }
        appels.zeturf += 1;
      } catch (e) {
        erreurs.push(`rapports Zeturf R${c.reunion}C${c.course} : ${e.message}`);
      }
    }
    const lignesZeturf = lignesRapportsZeturf(rapportsZeturf, arrivee && arrivee.arrivee);

    cacheCourses.set(cle, cache);
    progression.fait += 1;

    // Pastille de rapport estime : meme calcul ici et dans la page (lib/pastille.js).
    const profil = pastille.profilPastille(selection.runners, selection.retenus.length, sourceCotes);

    // Journal : ce qu'il faut pour remesurer le coefficient plus tard.
    const infosJournal = {
      date,
      reunion: c.reunion,
      course: c.course,
      hippodrome: c.hippodrome,
      libelle: c.libelle,
      partants: c.partantsDeclares,
      discipline: c.discipline,
      heureDepart: c.heureDepart,
      etatCourse,
      source: profil ? profil.source : sourceCotes,
      favoris: profil ? profil.favoris : null,
      rapportEstime: profil ? Number(profil.rapport.toFixed(2)) : null,
      cout: profil ? profil.cout : null,
      couleur: profil ? profil.couleur : null,
    };
    if (arrivee && arrivee.arrivee && arrivee.arrivee.length >= 2) {
      const [premier, deuxieme] = arrivee.arrivee;
      const paire = [premier, deuxieme].sort((x, y) => x - y).join('-');
      const lignes = (arrivee.rapports && arrivee.rapports.COUPLE_GAGNANT) || [];
      const ligne =
        lignes.find((l) => !l.rembourse && String(l.combinaison || '').replace(/\s/g, '') === paire) ||
        lignes.find((l) => !l.rembourse) ||
        null;
      const rapportReel = ligne && typeof ligne.euros === 'number' ? ligne.euros : null;
      const numsFavoris = profil && profil.favoris ? profil.favoris.map((f) => f.num) : [];
      const favorisPasses = numsFavoris.length === 2 && numsFavoris.includes(premier) && numsFavoris.includes(deuxieme);
      const couvertureGagnante = selection.retenus.includes(premier) && selection.retenus.includes(deuxieme);
      Object.assign(infosJournal, {
        arrivee: arrivee.arrivee.slice(0, 3),
        coupleGagnant: paire,
        rapportCoupleReel: rapportReel,
        favorisPasses,
        rapportFavoris: favorisPasses ? rapportReel : null,
        couvertureGagnante,
        gainCouverture: couvertureGagnante ? rapportReel : 0,
        rapportCoupleZeturf:
          lignesZeturf && lignesZeturf.COUPLE_GAGNANT ? lignesZeturf.COUPLE_GAGNANT[0].euros : null,
      });
    }
    noterAuJournal(`${date}|R${c.reunion}C${c.course}`, infosJournal);

    return {
      profil,
      ...c,
      heureDepartZeturf: z ? z.departMs : null,
      zeturf: z
        ? {
            url: z.url,
            reunion: z.reunion,
            course: z.course,
            slug: z.slug,
            methodeRapprochement: appariement.methode,
            confiance: appariement.score,
            releveA: cache.tZCotes ? new Date(cache.tZCotes).toISOString() : null,
            referenceDateTime: cotesZ.referenceDateTime || null,
            colonnes: cotesZ.colonnes || null,
          }
        : null,
      raisonSansCotes,
      sourceCotes,
      cotesPmuReleveesA: cache.tCotes ? new Date(cache.tCotes).toISOString() : null,
      couplesPmu,
      arrivee,
      etatCourse,
      seuil: selection.seuil,
      sept: selection.sept,
      rapportsZeturf: lignesZeturf,
      retenus: selection.retenus,
      cotesOuvertes: cotesDisponibles,
      nbCotes: selection.nbCotes,
      runners: selection.runners,
      series,
    };
  });

  const courses = traitees.filter(Boolean).sort(comparerParDepart);
  const parHippodrome = new Map();
  for (const c of prog.courses) {
    if (porteePays && c.pays !== porteePays) continue;
    const entree = parHippodrome.get(c.hippodrome) || {
      nom: c.hippodrome,
      coursesJour: 0,
      eligibles: 0,
    };
    entree.coursesJour += 1;
    if (c.partantsDeclares >= reglagesReleve.partantsMinimum) entree.eligibles += 1;
    parHippodrome.set(c.hippodrome, entree);
  }
  const hippodromes = [...parHippodrome.values()].sort((a, b) => a.nom.localeCompare(b.nom));

  const avecCotes = courses.filter((c) => c.cotesOuvertes).length;
  const retenues = courses.filter((c) => c.cotesOuvertes && c.etatCourse !== 'partie').length;
  const sansRapprochement = courses.filter((c) => !c.zeturf).length;

  return {
    ok: true,
    date,
    genere: new Date().toISOString(),
    dureeMs: Date.now() - debut,
    courses,
    resume: {
      coursesDuJour: prog.courses.length,
      coursesEligibles: eligibles.length,
      coursesAvecCotes: avecCotes,
      coursesARetour: retenues,
      coursesSansRapprochement: sansRapprochement,
      datesDisponibles: prog.datesDisponibles,
      hippodromes,
      zeturfCoursesListees: coursesZeturf.length,
      jourPasse,
      appels: { ...appels },
      version: VERSION,
      zeturfOk: !!zet,
      zeturfInutilisable,
      tauxApparies,
      coursesSourcePmu: traitees.filter((x) => x && x.sourceCotes === 'pmu').length,
      sourceCotes:
        traitees.filter((x) => x && x.sourceCotes === 'pmu').length === 0
          ? 'zeturf'
          : traitees.every((x) => !x || x.sourceCotes === 'pmu')
          ? 'pmu'
          : 'mixte',
      dernierZeturfOk,
      joursPasses: joursPasses(dateParis()),
      reglages: reglagesReleve,
    },
    erreurs,
    avertissements,
  };
}

async function rafraichir(force = false) {
  if (enCours) return enCours;
  if (!force && Date.now() - dernierRefresh < 15000) return etat;
  // Une journee passee ne bouge plus : on ne relance pas de releve automatique.
  const dateDemandee = dateVoulue || dateParis();
  if (!force && dateDemandee < dateParis() && etat.ok && etat.date === dateDemandee) return etat;
  enCours = (async () => {
    const date = dateVoulue || dateParis();
    chargerHistorique(date);
    try {
      const nouveau = await construireEtat(date);
      etat = nouveau;
      dernierRefresh = Date.now();
      sauverHistorique();
      ecrireJournalPastille();
      // Une journee passee ne bouge plus : on garde le releve sur disque pour que la
      // deuxieme visite soit instantanee, sans aucun appel a PMU ni a Zeturf.
      if (date < dateParis() && nouveau.ok) {
        try {
          fs.writeFileSync(cheminEtatJour(date), JSON.stringify(nouveau));
        } catch (e) {
          // un cache non ecrit ne doit jamais empecher l'affichage
        }
      }
    } catch (e) {
      etat = {
        ...etat,
        ok: false,
        genere: new Date().toISOString(),
        erreurs: [...(etat.erreurs || []).slice(-4), `${new Date().toISOString()} : ${e.message}`],
      };
      dernierRefresh = Date.now();
    } finally {
      progression.actif = false;
      enCours = null;
    }
    return etat;
  })();
  return enCours;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

// En version mono-fichier, les pages sont embarquées dans le script (global.__ASSETS__).
const ASSETS = global.__ASSETS__ || null;

function servirStatique(req, res) {
  const url = new URL(req.url, 'http://localhost');
  let chemin = decodeURIComponent(url.pathname);
  if (chemin === '/') chemin = '/index.html';
  if (ASSETS) {
    const contenu = ASSETS[chemin];
    if (contenu === undefined) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('introuvable');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(chemin)] || 'text/plain; charset=utf-8',
      'Cache-Control': 'no-cache',
    });
    res.end(contenu);
    return;
  }
  const fichier = path.join(PUBLIC_DIR, path.normalize(chemin).replace(/^(\.\.[/\\])+/, ''));
  if (!fichier.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end('interdit');
    return;
  }
  fs.readFile(fichier, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('introuvable');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(fichier)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

const serveur = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/api/state') {
      const demandee = url.searchParams.get('date');
      if (!demandee && dateVoulue) {
        // Sans date dans l'adresse, on revient a la journee en cours.
        dateVoulue = null;
        dernierRefresh = 0;
        if (enCours) await enCours.catch(() => {});
        await rafraichir(true);
      }
      if (demandee && /^\d{4}-\d{2}-\d{2}$/.test(demandee) && demandee !== dateVoulue) {
        dateVoulue = demandee;
        dernierRefresh = 0;
        const garde = demandee < dateParis() && url.searchParams.get('refresh') !== '1' ? lireEtatJour(demandee) : null;
        if (garde) {
          if (enCours) await enCours.catch(() => {});
          etat = garde;
          dernierRefresh = Date.now();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ ...etat, ageMs: 0 }));
          return;
        }
        // Si un relevé tourne encore sur l'ancienne date (au demarrage par exemple), on le laisse
        // finir puis on relance : sinon la reponse melangerait deux journees.
        if (enCours) await enCours.catch(() => {});
        await rafraichir(true);
      }
      if (url.searchParams.get('refresh') === '1') await rafraichir(true);
      const corps = JSON.stringify({ ...etat, ageMs: Date.now() - dernierRefresh });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(corps);
      return;
    }
    if (url.pathname === '/api/reglages') {
      if (req.method === 'POST') {
        const brut = await lireCorps(req);
        let recu = {};
        try {
          recu = JSON.parse(brut || '{}');
        } catch {
          recu = {};
        }
        reglages = normaliserReglages({ ...reglages, ...recu });
        sauverReglages();
        dernierRefresh = 0;
        const relancer = () => rafraichir(true).catch(() => {});
        // Si un releve tourne deja avec les anciens reglages, on en enchaine un second.
        if (enCours) enCours.then(relancer, relancer);
        else relancer();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, reglages, genere: etat.genere }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, reglages }));
      return;
    }
    if (url.pathname === '/api/zeturf-test') {
      const resultat = await zeturf.testerAcces();
      if (resultat.ok) dernierZeturfOk = resultat.heure;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(resultat));
      return;
    }
    if (url.pathname === '/api/progression') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(progression));
      return;
    }
    if (url.pathname === '/api/journal-pastille') {
      const lignes = Object.entries(journalPastille)
        .map(([cle, rec]) => ({ cle, ...rec }))
        .sort((a, b) => String(a.cle).localeCompare(String(b.cle)));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, fichier: FICHIER_JOURNAL, courses: lignes.length, journal: lignes }));
      return;
    }
    if (url.pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: etat.ok, genere: etat.genere, ageMs: Date.now() - dernierRefresh }));
      return;
    }
    servirStatique(req, res);
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, erreur: e.message }));
  }
});

serveur.listen(PORT, () => {
  console.log(`Hippisme en ecoute sur http://localhost:${PORT}`);
  rafraichir(true);
  setInterval(() => rafraichir(false).catch(() => {}), REFRESH_MS);
});
