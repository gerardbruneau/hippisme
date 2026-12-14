'use strict';

// Regle de selection appliquee par l'application (validee le 13 decembre 2026,
// corrigee le 14 decembre 2026 sur sa facon de jouer reelle) :
//   - courses francaises, a partir de 10 partants declares (en dessous, on ne joue pas)
//   - 10 partants ou moins -> 5 chevaux ; 11 a 14 -> 6 chevaux ; 15 et plus -> 7 chevaux
//   - on retient les 7 cotes les plus basses du champ, puis on joue les N plus basses
//     parmi ces sept (N = 5, 6 ou 7 selon le nombre de partants)
//   - le cout de la selection est donc de 10, 15 ou 21 EUR : il ne joue jamais 8 chevaux
//   - la cote qui decide est celle de Zeturf ; celle du PMU s'affiche a cote, pour comparaison

function normalizeName(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
}

// Le minimum de partants est reglable dans les parametres ; les paliers 5 / 6 / 7
// chevaux, eux, ne changent pas. Il n'y a plus de palier a 8 : 10 partants ou moins
// donnent 5 chevaux (10 EUR de couverture), 11 a 14 en donnent 6 (15 EUR), 15 et plus
// en donnent 7 (21 EUR).
function seuilPour(partants, minimum = 10) {
  const min = Number.isFinite(minimum) ? minimum : 10;
  if (!Number.isFinite(partants) || partants < min) {
    return { nb: 0, libelle: `moins de ${min} partants : on ne joue pas` };
  }
  if (partants <= 10) return { nb: 5, libelle: `${partants} partants : 5 chevaux (10 € de couverture)` };
  if (partants <= 14) return { nb: 6, libelle: `${partants} partants : 6 chevaux (15 € de couverture)` };
  return { nb: 7, libelle: `${partants} partants : 7 chevaux (21 € de couverture)` };
}

// Rapprochement PMU / Zeturf : le numero R/C differe souvent entre les deux operateurs.
// On note chaque course Zeturf sur trois indices (nom du prix, hippodrome present dans
// l'adresse de la course, heure de depart a 3 minutes) et on ne retient qu'un accord net.
// Un simple numero de course ne suffit jamais : mieux vaut aucune cote qu'une cote d'une
// autre course.
// Abreviations courantes d'un operateur a l'autre : le PMU ecrit « GR A », Zeturf
// « groupe a » ; le PMU ecrit « PX », Zeturf « prix ».
const SYNONYMES = new Map([
  ['gr', 'groupe'],
  ['px', 'prix'],
  ['st', 'saint'],
  ['ste', 'sainte'],
]);

// Jetons d'un nom, sans les mots trop courts pour etre discriminants.
function jetons(str) {
  return normalizeName(str)
    .split('-')
    .filter((t) => t.length > 1)
    .map((t) => SYNONYMES.get(t) || t);
}

// Part des mots du nom PMU qu'on retrouve dans l'adresse Zeturf. Le PMU abrege parfois
// un mot (« PX » pour « PRIX ») et Zeturf ajoute ou omet les parentheses : on tolere
// donc un mot manquant, mais pas deux.
function partDuNom(nom, slug) {
  const mots = jetons(nom);
  if (!mots.length) return 0;
  const cibles = new Set(jetons(slug));
  let trouves = 0;
  for (const mot of mots) if (cibles.has(mot)) trouves += 1;
  return trouves / mots.length;
}

// Hippodrome : « CAGNES/MER » chez le PMU, « cagnes-sur-mer » chez Zeturf. On compare
// donc les mots, pas la chaine entiere.
function hippodromeDansSlug(hippo, slug) {
  const mots = jetons(hippo);
  if (!mots.length) return false;
  const cibles = new Set(jetons(slug));
  return mots.some((mot) => mot.length >= 4 && cibles.has(mot)) || slug.includes(normalizeName(hippo));
}

function rapprocherCourse(pmuCourse, coursesZeturf) {
  const nomPmu = pmuCourse.libelle;
  if (!nomPmu && !pmuCourse.heureDepart) return { z: null, methode: null, score: 0 };

  let meilleur = null;
  for (const z of coursesZeturf) {
    const slug = normalizeName(z.slug);
    const part = partDuNom(nomPmu, slug);
    const nomOk = part >= 0.8;
    const nomPartiel = !nomOk && part >= 0.5;
    const hippoOk = hippodromeDansSlug(pmuCourse.hippodrome, slug);
    const ecart = pmuCourse.heureDepart ? Math.abs(z.departMs - pmuCourse.heureDepart) : Infinity;
    const tempsOk = ecart <= 180000;
    const score = (nomOk ? 2 : nomPartiel ? 1 : 0) + (hippoOk ? 1 : 0) + (tempsOk ? 2 : 0);
    const methodes = [];
    if (nomOk) methodes.push('nom du prix');
    else if (nomPartiel) methodes.push('nom du prix (partiel)');
    if (tempsOk) methodes.push('heure de départ');
    if (hippoOk) methodes.push('hippodrome');
    const candidat = { z, score, methode: methodes.join(' + ') || null, ecart };
    if (!meilleur || candidat.score > meilleur.score || (candidat.score === meilleur.score && candidat.ecart < meilleur.ecart)) {
      meilleur = candidat;
    }
  }
  // Un accord net seulement : au moins trois points, et jamais sur le seul hippodrome.
  if (meilleur && meilleur.score >= 3 && meilleur.methode && /nom du prix|heure de depart/.test(meilleur.methode)) {
    return { z: meilleur.z, methode: meilleur.methode, score: meilleur.score };
  }
  return { z: null, methode: null, score: meilleur ? meilleur.score : 0 };
}

// source : « zeturf » (par defaut) ou « pmu » quand Zeturf est injoignable. La regle ne
// change pas, seule la source des cotes change.
function construireSelection(partantsDeclares, runners, minimum, source = 'zeturf') {
  const champ = source === 'pmu' ? 'cotePmu' : 'coteZeturf';
  const seuil = seuilPour(partantsDeclares, minimum);
  const jouables = runners.filter(
    (r) => r.statut === 'PARTANT' && typeof r[champ] === 'number' && r[champ] > 0
  );
  const classement = [...jouables].sort((a, b) => a[champ] - b[champ]);
  const sept = classement.slice(0, 7).map((r) => r.num);
  const retenus = sept.slice(0, seuil.nb);

  const parNum = new Map();
  classement.forEach((r, i) => parNum.set(r.num, i + 1));

  const enrichis = runners.map((r) => ({
    ...r,
    rang: parNum.get(r.num) || null,
    dansLes7: sept.includes(r.num),
    retenu: retenus.includes(r.num),
  }));
  enrichis.sort((a, b) => {
    if (a.rang && b.rang) return a.rang - b.rang;
    if (a.rang) return -1;
    if (b.rang) return 1;
    return a.num - b.num;
  });

  return {
    seuil,
    sept,
    retenus,
    runners: enrichis,
    cotesOuvertes: jouables.length > 0,
    nbCotes: jouables.length,
    source,
  };
}

module.exports = { normalizeName, seuilPour, rapprocherCourse, construireSelection };
