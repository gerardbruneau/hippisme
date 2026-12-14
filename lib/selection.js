'use strict';

// Regle de selection appliquee par l'application (validee le 13 decembre 2026) :
//   - courses francaises, a partir de 10 partants declares (en dessous, on ne joue pas)
//   - 10 a 14 partants -> 6 chevaux ; 15 a 16 -> 7 chevaux ; 17 et plus -> 8 chevaux
//   - on retient les 8 cotes les plus basses du champ, puis on joue les N plus basses
//     parmi ces huit (N = 6, 7 ou 8 selon le nombre de partants)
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

// Le minimum de partants est reglable dans les parametres ; les paliers 6 / 7 / 8
// chevaux, eux, ne changent pas.
function seuilPour(partants, minimum = 10) {
  const min = Number.isFinite(minimum) ? minimum : 10;
  if (!Number.isFinite(partants) || partants < min) {
    return { nb: 0, libelle: `moins de ${min} partants : on ne joue pas` };
  }
  if (partants <= 14) return { nb: 6, libelle: `${partants} partants : 6 chevaux (palier 10 à 14)` };
  if (partants <= 16) return { nb: 7, libelle: `${partants} partants : 7 chevaux (palier 15 à 16)` };
  return { nb: 8, libelle: `${partants} partants : 8 chevaux (palier 17 et plus)` };
}

// Rapprochement PMU / Zeturf : le numero R/C differe souvent entre les deux operateurs.
// On note chaque course Zeturf sur trois indices (nom du prix, hippodrome present dans
// l'adresse de la course, heure de depart a 3 minutes) et on ne retient qu'un accord net.
// Un simple numero de course ne suffit jamais : mieux vaut aucune cote qu'une cote d'une
// autre course.
function rapprocherCourse(pmuCourse, coursesZeturf) {
  const hippo = normalizeName(pmuCourse.hippodrome);
  const nomPmu = normalizeName(pmuCourse.libelle);
  if (!nomPmu && !pmuCourse.heureDepart) return { z: null, methode: null, score: 0 };

  let meilleur = null;
  for (const z of coursesZeturf) {
    const slug = normalizeName(z.slug);
    const nomOk = !!nomPmu && slug.includes(nomPmu);
    const hippoOk = !!hippo && slug.includes(hippo);
    const ecart = pmuCourse.heureDepart ? Math.abs(z.departMs - pmuCourse.heureDepart) : Infinity;
    const tempsOk = ecart <= 180000;
    const score = (nomOk ? 2 : 0) + (hippoOk ? 1 : 0) + (tempsOk ? 2 : 0);
    const methodes = [];
    if (nomOk) methodes.push('nom du prix');
    if (tempsOk) methodes.push('heure de depart');
    if (hippoOk) methodes.push('hippodrome');
    const candidat = { z, score, methode: methodes.join(' + ') || null, ecart };
    if (!meilleur || candidat.score > meilleur.score || (candidat.score === meilleur.score && candidat.ecart < meilleur.ecart)) {
      meilleur = candidat;
    }
  }
  if (meilleur && meilleur.score >= 3) {
    return { z: meilleur.z, methode: meilleur.methode, score: meilleur.score };
  }
  return { z: null, methode: null, score: meilleur ? meilleur.score : 0 };
}

function construireSelection(partantsDeclares, runners, minimum) {
  const seuil = seuilPour(partantsDeclares, minimum);
  const jouables = runners.filter(
    (r) => r.statut === 'PARTANT' && typeof r.coteZeturf === 'number' && r.coteZeturf > 0
  );
  const classement = [...jouables].sort((a, b) => a.coteZeturf - b.coteZeturf);
  const huit = classement.slice(0, 8).map((r) => r.num);
  const retenus = huit.slice(0, seuil.nb);

  const parNum = new Map();
  classement.forEach((r, i) => parNum.set(r.num, i + 1));

  const enrichis = runners.map((r) => ({
    ...r,
    rang: parNum.get(r.num) || null,
    dansLes8: huit.includes(r.num),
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
    huit,
    retenus,
    runners: enrichis,
    cotesOuvertes: jouables.length > 0,
    nbCotes: jouables.length,
  };
}

module.exports = { normalizeName, seuilPour, rapprocherCourse, construireSelection };
