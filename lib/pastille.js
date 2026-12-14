'use strict';

// Pastille de rapport estime : le calcul vit ici, pour que le serveur (qui ecrit
// aussi le journal) et la page affichent exactement la meme chose.
//
// Principe : on estime ce que paierait le couple gagnant si les deux favoris de la
// course finissaient 1er et 2e, et on le compare au cout reel de sa selection : 10 EUR
// pour 5 chevaux, 15 EUR pour 6, 21 EUR pour 7 (il ne joue jamais 8 chevaux).
//
// Les deux favoris sont ceux de la regle appliquee par l'application : les deux
// cotes Zeturf les plus basses (ou les deux cotes PMU les plus basses quand Zeturf
// est injoignable et que la selection se fait sur le PMU). Le rapport, lui, se
// calcule sur leurs cotes PMU : c'est sur les cotes PMU et les rapports PMU que le
// coefficient a ete mesure.
//
// Le coefficient 0,47 vient de 60 jours de courses (1 339 courses du 15 octobre au
// 13 decembre 2026, fichier « Analyse 60 jours - couverture complete.csv ») : sur
// les 174 courses ou les deux favoris ont fini 1er et 2e, le rapport reel du couple
// gagnant vaut 0,47 fois le produit des deux cotes, avec 12 % d'erreur mediane et
// 18 % d'erreur moyenne. La formule theorique (1 - prelevement) / (p1 x p2) a ete
// essayee puis ecartee : elle annonce le double du rapport reel.
const COEF_RAPPORT_COUPLE = 0.47;
const SEUIL_ORANGE = 0.6; // part du cout de la selection
const SEUIL_VERT = 1.0;

function coutCouverture(nbChevaux) {
  if (!Number.isFinite(nbChevaux) || nbChevaux < 2) return 0;
  return (nbChevaux * (nbChevaux - 1)) / 2;
}

// runners : les partants avec leurs cotes ; nbChevaux : taille de la selection.
function profilPastille(runners, nbChevaux, sourceCotes) {
  const cout = coutCouverture(nbChevaux);
  if (!cout) return null;
  const champ = sourceCotes === 'pmu' ? 'cotePmu' : 'coteZeturf';
  const jouables = (runners || []).filter(
    (r) =>
      r &&
      r.statut === 'PARTANT' &&
      typeof r[champ] === 'number' &&
      r[champ] > 0 &&
      typeof r.cotePmu === 'number' &&
      r.cotePmu > 0
  );
  if (jouables.length < 2) return null;
  const deux = [...jouables].sort((a, b) => a[champ] - b[champ]).slice(0, 2);
  const rapport = COEF_RAPPORT_COUPLE * deux[0].cotePmu * deux[1].cotePmu;
  const part = rapport / cout;
  const couleur = part >= SEUIL_VERT ? 'vert' : part >= SEUIL_ORANGE ? 'orange' : 'rouge';
  return {
    couleur,
    rapport,
    cout,
    part,
    source: sourceCotes === 'pmu' ? 'pmu' : 'zeturf',
    coteFavori: deux[0].cotePmu,
    coteDeuxieme: deux[1].cotePmu,
    favoris: deux.map((r) => ({
      num: r.num,
      coteZeturf: typeof r.coteZeturf === 'number' ? r.coteZeturf : null,
      cotePmu: r.cotePmu,
    })),
  };
}

module.exports = { profilPastille, coutCouverture, COEF_RAPPORT_COUPLE, SEUIL_ORANGE, SEUIL_VERT };
