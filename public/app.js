'use strict';

const TZ_PARIS = 'Europe/Paris';
const TZ_MEXICO = 'America/Mexico_City';

let etatCourant = null;
let chargement = false;
let dateAffichee = '';

const el = {
  compteurs: document.getElementById('compteurs'),
  courses: document.getElementById('courses'),
  messages: document.getElementById('messages'),
  filtreEtat: document.getElementById('filtre-etat'),
  filtreHippodrome: document.getElementById('filtre-hippodrome'),
  filtreCouleurs: document.getElementById('filtre-couleurs'),
  filtreDate: document.getElementById('filtre-date'),
  contexte: document.getElementById('contexte-hippodrome'),
  bouton: document.getElementById('bouton-refresh'),
  horlogeParis: document.getElementById('horloge-paris'),
  horlogeMexico: document.getElementById('horloge-mexico'),
  dernierReleve: document.getElementById('dernier-releve'),
  boutonAnalyse: document.getElementById('bouton-analyse'),
  analyse: document.getElementById('analyse'),
  analyseCorps: document.getElementById('analyse-corps'),
  analyseResume: document.getElementById('analyse-resume'),
  analyseOnglets: document.getElementById('analyse-onglets'),
  analyseFermer: document.getElementById('analyse-fermer'),
};

function echappe(valeur) {
  return String(valeur == null ? '' : valeur).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[c]);
}

function heure(ms, tz) {
  if (!ms) return '—';
  return new Intl.DateTimeFormat('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: tz,
  }).format(new Date(ms));
}

function heureLongue(iso) {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone: TZ_MEXICO,
  }).format(new Date(iso));
}

function compteARebours(ms, passe) {
  // Sur une journee passee, le badge d'etat dit deja « Arrivee » : pas de compte a rebours.
  if (passe) return '';
  if (!ms) return '';
  const diff = ms - Date.now();
  if (diff <= 0) return 'partie';
  const min = Math.floor(diff / 60000);
  if (min < 60) return `dans ${min} min`;
  const h = Math.floor(min / 60);
  return `dans ${h} h ${String(min % 60).padStart(2, '0')}`;
}

function formateCote(v) {
  // Une cote a 0 n'existe pas : c'est une absence de cote chez le PMU.
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return null;
  return v >= 10 ? v.toFixed(1) : v.toFixed(2).replace(/0$/, '');
}

function sparkline(serie) {
  if (!serie || serie.length < 2) return '';
  const valeurs = serie.map((p) => p.v);
  const min = Math.min(...valeurs);
  const max = Math.max(...valeurs);
  const largeur = 74;
  const hauteur = 22;
  const etendue = max - min || 1;
  const points = valeurs
    .map((v, i) => {
      const x = (i / (valeurs.length - 1)) * (largeur - 2) + 1;
      const y = hauteur - 2 - ((v - min) / etendue) * (hauteur - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const baisse = valeurs[valeurs.length - 1] <= valeurs[0];
  return `<svg class="sparkline" viewBox="0 0 ${largeur} ${hauteur}" aria-hidden="true">
    <polyline class="trait ${baisse ? 'baisse' : 'hausse'}" points="${points}" fill="none" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
  </svg>`;
}

function evolution(runner, serie) {
  let points = serie || [];
  // Avant d'avoir deux releves, on montre l'ecart entre la cote de reference Zeturf et la cote du moment.
  if (points.length < 2 && runner.coteReference && runner.coteZeturf) {
    points = [{ t: 0, v: runner.coteReference }, { t: 1, v: runner.coteZeturf }];
  }
  if (points.length < 2) return '<span class="flèche">—</span>';
  const premier = points[0].v;
  const dernier = points[points.length - 1].v;
  const delta = dernier - premier;
  if (Math.abs(delta) < 0.05) return `${sparkline(points)}<span class="flèche">stable</span>`;
  const classe = delta > 0 ? 'hausse' : 'baisse';
  const signe = delta > 0 ? '+' : '−';
  return `${sparkline(points)}<span class="flèche ${classe}">${signe}${Math.abs(delta).toFixed(1)}</span>`;
}

const LIBELLES_ETAT = {
  a_venir: 'Cotes ouvertes',
  imminent: 'Départ imminent',
  partie: 'Course partie',
  cotes_non_ouvertes: 'Cotes pas encore ouvertes',
  zeturf_indisponible: 'Zeturf indisponible',
};

function ligneRunner(runner, series) {
  const classes = [];
  if (runner.retenu) classes.push('retenu');
  else if (runner.dansLes8) classes.push('dans-les-8');
  if (runner.statut !== 'PARTANT') classes.push('non-partant');

  const coteZ = formateCote(runner.coteZeturf);
  const coteP = formateCote(runner.cotePmu);
  const zc = formateCote(runner.zc);
  const zs = formateCote(runner.zs);
  const place =
    runner.spMin || runner.spMax
      ? `${formateCote(runner.spMin) || '—'} – ${formateCote(runner.spMax) || '—'}`
      : '—';

  return `<tr class="${classes.join(' ')}">
    <td class="num">${runner.rang || '·'}</td>
    <td class="num">${runner.num}</td>
    <td>
      <div class="cheval">${echappe(runner.nom)}</div>
      ${runner.musique ? `<div class="musique">${echappe(runner.musique)}</div>` : ''}
    </td>
    <td class="cote zeturf ${coteZ ? '' : 'absente'}">${coteZ || 'non ouverte'}</td>
    <td class="col-large"><div class="evolution">${evolution(runner, series && series.zeturf)}</div></td>
    <td class="cote pmu col-pmu ${coteP ? '' : 'absente'}">${coteP || '—'}</td>
    <td class="cote col-option ${zc ? '' : 'absente'}">${zc || '—'}</td>
    <td class="cote col-option ${zs ? '' : 'absente'}">${zs || '—'}</td>
    <td class="cote col-option ${place === '—' ? 'absente' : ''}">${place}</td>
  </tr>`;
}

const REGLAGES_DEFAUT = { coursesFrancaisesSeulement: true, partantsMinimum: 10 };

function reglages() {
  const r = (etatCourant && etatCourant.resume && etatCourant.resume.reglages) || {};
  return {
    coursesFrancaisesSeulement:
      r.coursesFrancaisesSeulement === undefined
        ? REGLAGES_DEFAUT.coursesFrancaisesSeulement
        : !!r.coursesFrancaisesSeulement,
    partantsMinimum: Number.isFinite(r.partantsMinimum) ? r.partantsMinimum : REGLAGES_DEFAUT.partantsMinimum,
  };
}

function libellePortee(r) {
  return r.coursesFrancaisesSeulement ? 'courses françaises' : 'toutes les courses';
}

function combinaisons(n, k) {
  if (k === 2) return (n * (n - 1)) / 2;
  if (k === 3) return (n * (n - 1) * (n - 2)) / 6;
  return 0;
}

// ---- Pastille de rapport estime -----------------------------------------
// Le calcul vit cote serveur (lib/pastille.js) : la page lit le resultat, pour que
// la pastille affichee et le journal tenu par le serveur disent exactement la meme
// chose. Rappel du principe : on estime ce que paierait le couple gagnant si les
// deux favoris de la regle passaient, a partir de leurs cotes PMU (coefficient
// 0,47 mesure sur 60 jours), et on le compare au cout de la couverture complete.

const PROFILS_MESURES = {
  rouge: { gagnant: 71, rendu: 81, courses: 988 },
  orange: { gagnant: 55, rendu: 82, courses: 322 },
  vert: { gagnant: 62, rendu: 93, courses: 29 },
};

const LIBELLE_RAPPORT = {
  rouge: 'loin du coût',
  orange: 'proche du coût',
  vert: 'au niveau du coût',
};

const SENS_RAPPORT = {
  rouge: 'le rapport attendu reste loin sous le coût de sa sélection',
  orange: 'le rapport attendu approche le coût de sa sélection',
  vert: 'le rapport attendu atteint le coût de sa sélection',
};

function eurosArrondis(valeur) {
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(Math.round(valeur)) + ' €';
}

function profilRapport(course) {
  return course && course.profil ? course.profil : null;
}

// La pastille de l'en-tete : la couleur d'abord, les deux montants ensuite.
function pastilleRapport(course) {
  const p = profilRapport(course);
  if (!p) {
    return `<span class="pastille-rapport inconnue">
        <span class="pastille-libelle">rapport estimé</span>
        <span class="pastille-valeur">cotes pas encore ouvertes</span>
      </span>`;
  }
  return `<span class="pastille-rapport ${p.couleur}" title="Rapport estimé du couplé gagnant si les deux favoris passent : ${eurosArrondis(
    p.rapport
  )} pour ${eurosArrondis(p.cout)} misés.">
        <span class="pastille-libelle">${LIBELLE_RAPPORT[p.couleur]}</span>
        <span class="pastille-valeur">${eurosArrondis(p.rapport)} / ${eurosArrondis(p.cout)}</span>
      </span>`;
}

// Le rapport réel du couplé gagnant, chez Zeturf et au PMU, quand la course est courue :
// c'est ce qui permet de comparer l'estimation aux deux opérateurs.
function reelCouple(course) {
  const a = course.arrivee && course.arrivee.arrivee;
  if (!a || a.length < 2) return null;
  const z = ((course.rapportsZeturf || {}).COUPLE_GAGNANT || [])[0];
  const pmu = ((course.arrivee.rapports || {}).COUPLE_GAGNANT || []).find(
    (l) => !l.rembourse && l.euros != null
  );
  if (!z && !pmu) return null;
  return { paire: `${a[0]}-${a[1]}`, zeturf: z ? z.euros : null, pmu: pmu ? pmu.euros : null };
}

function ligneRapportReel(course, p) {
  const r = reelCouple(course);
  if (!r) return '';
  const morceaux = [];
  if (r.zeturf != null) morceaux.push(`<strong>${euros(r.zeturf)}</strong> chez Zeturf`);
  if (r.pmu != null) morceaux.push(`<strong>${euros(r.pmu)}</strong> au PMU`);
  let sens = '';
  if (r.zeturf != null && r.pmu != null) {
    sens =
      r.zeturf > r.pmu
        ? 'Zeturf a payé plus que le PMU.'
        : r.zeturf < r.pmu
        ? 'Le PMU a payé plus que Zeturf.'
        : 'Les deux ont payé la même chose.';
  }
  const favoris = (p && p.favoris) || [];
  const passes = favoris.length === 2 && favoris.every((f) => r.paire.split('-').includes(String(f.num)));
  return `<p class="bloc-rapport-reel">Couplé gagnant ${r.paire}, rapport réel pour 1 € : ${morceaux.join(
    ' · '
  )}. ${sens} ${passes ? 'Les deux favoris sont passés.' : 'Les deux favoris ne sont pas passés.'}</p>`;
}

// Le detail, sous la pastille : ce que la couleur veut dire, puis les chiffres
// mesures sur 60 jours pour ce profil.
function blocRapport(course) {
  const p = profilRapport(course);
  if (!p) return '';
  const mesure = PROFILS_MESURES[p.couleur];
  return `<div class="bloc-rapport ${p.couleur}">
      <p class="bloc-rapport-titre">Pastille ${p.couleur} : ${SENS_RAPPORT[p.couleur]}.</p>
      <p>Rapport estimé si les deux favoris ${p.source === 'pmu' ? '' : 'Zeturf '}passent (n° ${(p.favoris || [])
        .map((f) => f.num)
        .join(' et ')}, cotes PMU ${formateCote(p.coteFavori)} et ${formateCote(p.coteDeuxieme)}) : <strong>${eurosArrondis(
    p.rapport
  )}</strong> pour <strong>${eurosArrondis(p.cout)}</strong> misés.</p>
      <p>Sur 60 jours, ce profil de course a été gagnant <strong>${mesure.gagnant} fois sur 100</strong> et a rendu <strong>${
    mesure.rendu
  } € pour 100 €</strong> misés (${mesure.courses} courses, 5, 6 ou 7 chevaux, rapports du PMU).</p>
      ${ligneRapportReel(course, p)}
    </div>`;
}

function euros(valeur) {
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(valeur) + ' €';
}

function ligneAJouer(course) {
  if (!course.cotesOuvertes) {
    return `<span class="entete-a-jouer attente"><span class="entete-a-jouer-libelle">À jouer</span>
      <span class="entete-a-jouer-numeros">cotes pas encore ouvertes</span></span>`;
  }
  const n = course.retenus.length;
  if (!n) {
    return `<span class="entete-a-jouer attente"><span class="entete-a-jouer-libelle">À jouer</span>
      <span class="entete-a-jouer-numeros">pas de sélection : cotes Zeturf manquantes</span></span>`;
  }
  return `<span class="entete-a-jouer">
      <span class="entete-a-jouer-libelle">À jouer</span>
      <span class="entete-a-jouer-numeros">${echappe(course.retenus.join(' - '))}</span>
      <span class="entete-a-jouer-detail">${n} chevaux</span>
    </span>`;
}

function blocCombinaisons(course) {
  if (!course.cotesOuvertes) return '';
  const n = course.retenus.length;
  if (n < 2) return '';
  const jumele = combinaisons(n, 2);
  const trio = combinaisons(n, 3);
  return `<div class="combinaisons">
      <span><strong>Les 2 premiers, quel que soit l'ordre</strong> (jumelé gagnant) : ${jumele} combinaison${
        jumele > 1 ? 's' : ''
      } · couverture <strong>${jumele} €</strong> · rentable si le rapport dépasse <strong>${jumele} €</strong></span>
      <span><strong>Les 3 premiers, quel que soit l'ordre</strong> (trio) : ${trio} combinaison${
        trio > 1 ? 's' : ''
      } · couverture <strong>${trio} €</strong> · rentable si le rapport dépasse <strong>${trio} €</strong></span>
      <span class="combinaisons-moyenne">Moyenne sur 14 jours (406 courses) : il faudrait en moyenne 25 € en couplé gagnant et 68 € en trio pour couvrir la mise.</span>
    </div>`;
}

function couplesPmu(course) {
  const retenus = new Set(course.retenus || []);
  const couples = course.couplesPmu || {};
  const lignes = [];
  for (const [cle, rapport] of Object.entries(couples)) {
    const [a, b] = cle.split('-').map(Number);
    if (!retenus.has(a) || !retenus.has(b)) continue;
    lignes.push({ cle: `${a}-${b}`, rapport });
  }
  if (!lignes.length) return '';
  lignes.sort((x, y) => x.rapport - y.rapport);
  const affichees = lignes.slice(0, 12);
  const reste = lignes.length - affichees.length;
  return `<div class="couples-pmu">
    <span class="couples-pmu-titre">Repère PMU, couplé gagnant</span>
    ${affichees
      .map((l) => `<span class="couple">${l.cle} <strong>${formateCote(l.rapport)}</strong></span>`)
      .join('<span class="couple-sep">·</span>')}
    ${reste > 0 ? `<span class="couple">+ ${reste} autre${reste > 1 ? 's' : ''}</span>` : ''}
    <span class="couples-pmu-note">cotes du PMU, pas de Zeturf</span>
  </div>`;
}

// Etat deplie / replie des courses : garde d'un rendu a l'autre et d'un lancement
// a l'autre, pour qu'une course ouverte le reste apres un rafraichissement.
// La legende de la pastille s'ouvre la premiere fois, puis reste dans l'etat ou
// il l'a laissee : fermee, elle tient sur une ligne au-dessus des courses.
const CLE_LEGENDE = 'hippisme-legende-ouverte';
const legendeRapport = document.getElementById('legende-rapport');
if (legendeRapport) {
  try {
    if (localStorage.getItem(CLE_LEGENDE) === 'fermee') legendeRapport.open = false;
  } catch {}
  legendeRapport.addEventListener('toggle', () => {
    try {
      localStorage.setItem(CLE_LEGENDE, legendeRapport.open ? 'ouverte' : 'fermee');
    } catch {}
  });
}

const CLE_OUVERTES = 'hippisme-courses-ouvertes';
let coursesOuvertes = new Set();
try {
  const brut = JSON.parse(localStorage.getItem(CLE_OUVERTES) || '[]');
  if (Array.isArray(brut)) coursesOuvertes = new Set(brut);
} catch {
  coursesOuvertes = new Set();
}

function estOuverte(cle) {
  return coursesOuvertes.has(cle);
}

function basculerCourse(carte) {
  const cle = carte.dataset.cle;
  const ouverte = carte.classList.toggle('ouverte');
  carte.classList.toggle('repliee', !ouverte);
  const bouton = carte.querySelector('.carte-entete');
  if (bouton) bouton.setAttribute('aria-expanded', ouverte ? 'true' : 'false');
  const bascule = carte.querySelector('.bascule');
  if (bascule) bascule.textContent = ouverte ? 'Replier' : 'Déplier';
  if (ouverte) coursesOuvertes.add(cle);
  else coursesOuvertes.delete(cle);
  try {
    localStorage.setItem(CLE_OUVERTES, JSON.stringify([...coursesOuvertes]));
  } catch {}
}

function euros(valeur) {
  return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(valeur) + ' €';
}

const LIBELLES_PARI = {
  SIMPLE_GAGNANT: 'Simple gagnant',
  SIMPLE_PLACE: 'Simple placé',
  COUPLE_GAGNANT: 'Couplé gagnant',
  COUPLE_PLACE: 'Couplé placé',
  TRIO: 'Trio',
};

function blocArrivee(course) {
  const a = course.arrivee;
  if (!a) return '';
  const places = ['1er', '2e', '3e', '4e', '5e'];
  const cinq = (a.arrivee || []).slice(0, 5);
  const gagnantOk = course.retenus.includes(cinq[0]);
  const coupleOk = cinq.length > 1 && course.retenus.includes(cinq[0]) && course.retenus.includes(cinq[1]);
  const trioOk = cinq.length > 2 && coupleOk && course.retenus.includes(cinq[2]);
  const notes = [];
  if (a.nonPartants && a.nonPartants.length) notes.push(`Non-partant${a.nonPartants.length > 1 ? 's' : ''} : ${a.nonPartants.join(' - ')}`);
  if (a.disqualifies && a.disqualifies.length) notes.push(`Disqualifié${a.disqualifies.length > 1 ? 's' : ''} : ${a.disqualifies.join(' - ')}`);

  const rapports = Object.entries(a.rapports || {}).map(([type, lignes]) => {
    const texte = lignes
      .map((l) => {
        if (l.rembourse) {
          return `<span class="rapport-valeur">remboursé${
            l.euros != null ? ' (' + euros(l.euros) + ' pour 1 €)' : ''
          }</span>`;
        }
        const combi = l.combinaison ? `${l.combinaison} : ` : '';
        const montant = l.euros != null ? `<strong>${euros(l.euros)}</strong>` : 'non communiqué';
        const nonPartant = /NP/.test(l.combinaison || '')
          ? ' <span class="rapport-note">(non-partant)</span>'
          : '';
        return `<span class="rapport-valeur">${combi}${montant}${nonPartant}</span>`;
      })
      .join(' · ');
    return `<span class="rapport-ligne"><span class="rapport-type">${LIBELLES_PARI[type] || type}</span> ${texte}</span>`;
  });

  return `<div class="arrivee">
      <span class="arrivee-titre">Arrivée${a.definitive ? ' officielle' : ''}</span>
      <span class="arrivee-chevaux">${cinq
        .map((n, i) => `<span class="arrivee-place">${places[i]} <strong>${n}</strong></span>`)
        .join('')}</span>
      <span class="arrivee-selection">Dans la sélection : gagnant <strong class="${gagnantOk ? 'oui' : 'non'}">${
        gagnantOk ? 'oui' : 'non'
      }</strong> · les 2 premiers <strong class="${coupleOk ? 'oui' : 'non'}">${
        coupleOk ? 'oui' : 'non'
      }</strong> · les 3 premiers <strong class="${trioOk ? 'oui' : 'non'}">${trioOk ? 'oui' : 'non'}</strong></span>
      ${notes.length ? `<span class="arrivee-notes">${echappe(notes.join(' · '))}</span>` : ''}
    </div>
    ${
      rapports.length
        ? `<div class="rapports">
      <span class="rapports-titre">Rapports PMU, pour 1 €</span>
      ${rapports.join('')}
    </div>`
        : `<div class="rapports"><span class="rapports-titre">Rapports PMU</span><span class="rapport-ligne">Rapports pas encore publiés pour cette course.</span></div>`
    }
    ${blocRapportsZeturf(course)}`;
}

// Les rapports Zeturf de la course courue, à côté de ceux du PMU : même base, pour 1 €.
function blocRapportsZeturf(course) {
  const z = course.rapportsZeturf;
  if (!z || !Object.keys(z).length) return '';
  const lignes = Object.entries(z).map(([type, liste]) => {
    const texte = liste
      .map(
        (l) =>
          `<span class="rapport-valeur">${l.combinaison ? l.combinaison + ' : ' : ''}<strong>${euros(
            l.euros
          )}</strong></span>`
      )
      .join(' · ');
    return `<span class="rapport-ligne"><span class="rapport-type">${LIBELLES_PARI[type] || type}</span> ${texte}</span>`;
  });
  return `<div class="rapports rapports-zeturf">
      <span class="rapports-titre">Rapports Zeturf, pour 1 €</span>
      ${lignes.join('')}
    </div>`;
}

// Ligne de diagnostic : d'ou vient la cote Zeturf de cette course, et a quelle heure
// elle a ete relevee. Sert a verifier en un coup d'oeil si l'appariement a marche.
function ligneDiagnosticZeturf(course) {
  if (course.sourceCotes === 'pmu') {
    const releve = course.cotesPmuReleveesA ? heure(Date.parse(course.cotesPmuReleveesA), TZ_PARIS) : null;
    return `<p class="diag-zeturf secours">Zeturf injoignable pour cette course : la sélection est calculée avec les cotes PMU${
      releve ? ', relevées à ' + echappe(releve) : ''
    }.</p>`;
  }
  if (course.zeturf) {
    const releve = course.zeturf.releveA ? heure(Date.parse(course.zeturf.releveA), TZ_PARIS) : null;
    const methode = course.zeturf.methodeRapprochement || 'appariement';
    return `<p class="diag-zeturf">Zeturf : page R${course.zeturf.reunion}C${course.zeturf.course} appariée (${
      echappe(methode)
    })${releve ? ', cotes relevées à ' + echappe(releve) : ''}.</p>`;
  }
  return `<p class="diag-zeturf manque">Zeturf : aucune page appariée pour cette course, donc pas de cote Zeturf. Les cotes du PMU restent affichées pour comparaison.</p>`;
}

function carteCourse(course, passe) {
  const lignes = course.runners
    .map((r) => ligneRunner(r, course.series ? course.series[r.num] : null))
    .join('');

  const retenus = course.retenus.length ? course.retenus.join(' · ') : 'aucun (cotes pas encore ouvertes)';
  const sept = course.sept.length ? course.sept.join(' · ') : '—';
  const lien = course.zeturf
    ? `<a href="${echappe(course.zeturf.url)}" target="_blank" rel="noreferrer">Voir la course sur Zeturf</a>`
    : '<span>Course Zeturf non rapprochée</span>';
  const fraicheur = course.zeturf && course.zeturf.referenceDateTime
    ? `Cotes Zeturf de ${heure(Date.parse(course.zeturf.referenceDateTime), TZ_PARIS)}`
    : '';
  const nbCotes = course.nbCotes
    ? `${course.nbCotes} chevaux cotés sur ${course.partantsDeclares}`
    : (course.raisonSansCotes || 'aucune cote');

  const cle = `${course.date || ''}|R${course.reunion}C${course.course}`;
  const ouvert = estOuverte(cle);
  return `<article class="carte${ouvert ? ' ouverte' : ' repliee'}" data-etat="${course.etatCourse}" data-hippodrome="${echappe(course.hippodrome)}" data-cle="${echappe(cle)}">
    <button class="carte-entete" type="button" aria-expanded="${ouvert ? 'true' : 'false'}">
      <div class="carte-titre">
        <span class="numero-course">R${course.reunion}C${course.course}</span>
        <span class="titre-course">${echappe(course.hippodrome)} · ${echappe(course.libelle)}</span>
        <span class="details-course">
          ${heure(course.heureDepart, TZ_PARIS)} Paris · ${heure(course.heureDepart, TZ_MEXICO)} Mexico ·${
            course.pays && course.pays !== 'FRA' ? ' ' + echappe(course.pays) + ' ·' : ''
          }
          ${echappe(course.discipline)} ${course.distance ? course.distance + ' m' : ''} ·
          ${course.partantsDeclares} partants déclarés
        </span>
      </div>
      <div class="badges">
        ${passe ? '' : pastilleRapport(course)}
        <span class="badge ${course.etatCourse}">${
          passe && course.etatCourse === 'partie' ? 'Arrivée' : LIBELLES_ETAT[course.etatCourse] || course.etatCourse
        }</span>
        <span class="badge seuil${course.retenus.length ? '' : ' sans-selection'}">${
          course.retenus.length ? course.retenus.length + ' chevaux' : 'pas de sélection'
        }</span>
        <span class="compte-a-rebours">${compteARebours(course.heureDepart, passe)}</span>
        ${
          course.arrivee && course.arrivee.arrivee && course.arrivee.arrivee.length
            ? `<span class="badge arrivee-badge">Arrivée ${course.arrivee.arrivee.slice(0, 3).join(' - ')}</span>`
            : ''
        }
      </div>
      ${ligneAJouer(course)}
      <span class="bascule">${ouvert ? 'Replier' : 'Déplier'}</span>
    </button>
    <div class="carte-corps">
    ${passe ? '' : blocRapport(course)}
    ${ligneDiagnosticZeturf(course)}
    ${blocArrivee(course)}
    ${blocCombinaisons(course)}
    ${couplesPmu(course)}
    <div class="tableau">
    <table>
      <thead>
        <tr>
          <th>Rang</th>
          <th>N°</th>
          <th>Cheval</th>
          <th>${course.sourceCotes === 'pmu' ? 'Cote Zeturf SG' : 'Cote Zeturf SG (décide)'}</th>
          <th class="col-large">Évolution</th>
          <th class="col-pmu">${course.sourceCotes === 'pmu' ? 'PMU SG (décide)' : 'PMU SG'}</th>
          <th class="col-option">ZEcouillon</th>
          <th class="col-option">ZEshow</th>
          <th class="col-option">Placé</th>
        </tr>
      </thead>
      <tbody>${lignes}</tbody>
    </table>
    </div>
    <div class="pied-course">
      <span>Seuil appliqué : <strong>${echappe(course.seuil.libelle)}</strong></span>
      ${
        course.cotesOuvertes
          ? `<span>Les 7 plus basses : <strong>${echappe(sept)}</strong></span>
      <span>Retenus (${course.retenus.length}) : <strong>${echappe(retenus)}</strong></span>
      <span>${echappe(nbCotes)}${fraicheur ? ' · ' + echappe(fraicheur) : ''}</span>`
          : course.cotesOuvertes
          ? `<span>Pas de sélection : ${echappe(course.raisonSansCotes || 'cotes Zeturf indisponibles')}. Les cotes du PMU restent affichées à titre indicatif.</span>`
          : `<span>Aucune cote pour l'instant : la sélection se calculera dès l'ouverture des paris</span>`
      }
      ${lien}
    </div>
    </div>
  </article>`;
}

// Meme regle de tri que le serveur : heure de depart croissante, puis hippodrome et
// numero de course. La liste affichee reste chronologique quel que soit le filtre.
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

// Les trois cases de la pastille : vert, orange, rouge. Toutes cochees au depart,
// donc aucun filtrage tant qu'il n'en decoche pas une.
let jourPasseCourant = false;

function casesCouleur() {
  return el.filtreCouleurs ? [...el.filtreCouleurs.querySelectorAll('input[type=checkbox]')] : [];
}

function couleursChoisies() {
  const cases = casesCouleur();
  const cochees = cases.filter((c) => c.checked).map((c) => c.value);
  return { cochees, toutes: cases.length > 0 && cochees.length === cases.length };
}

function couleurDeCourse(course) {
  const p = profilRapport(course);
  return p ? p.couleur : null;
}

function filtreEtatHippodrome(course) {
  const choix = el.filtreEtat.value;
  if (choix === 'a_venir' && (!course.cotesOuvertes || course.etatCourse === 'partie')) return false;
  if (choix === 'cotes' && !course.cotesOuvertes) return false;
  if (choix === 'parties' && course.etatCourse !== 'partie') return false;
  const hippo = el.filtreHippodrome.value;
  if (hippo && course.hippodrome !== hippo) return false;
  return true;
}

function filtre(course) {
  if (!filtreEtatHippodrome(course)) return false;
  // Sur un jour passe il n'y a pas de pastille : le filtre de couleur ne s'applique pas.
  if (jourPasseCourant) return true;
  const { cochees, toutes } = couleursChoisies();
  if (toutes) return true;
  const couleur = couleurDeCourse(course);
  return !!couleur && cochees.includes(couleur);
}

// Le compte affiche dans chaque case : combien de courses de cette couleur avec les
// autres filtres en cours. Il se met a jour a chaque rendu.
function majComptesCouleurs(courses) {
  if (!el.filtreCouleurs) return;
  const comptes = { vert: 0, orange: 0, rouge: 0 };
  for (const c of courses) {
    const couleur = couleurDeCourse(c);
    if (couleur && comptes[couleur] !== undefined) comptes[couleur] += 1;
  }
  for (const [couleur, nombre] of Object.entries(comptes)) {
    const cible = el.filtreCouleurs.querySelector(`[data-compte="${couleur}"]`);
    if (cible) cible.textContent = String(nombre);
  }
}

function libelleFiltreEtat() {
  const option = el.filtreEtat.options[el.filtreEtat.selectedIndex];
  return option ? option.textContent.trim() : '';
}

function infoHippodrome(etat, nom) {
  return ((etat.resume && etat.resume.hippodromes) || []).find((h) => h.nom === nom) || null;
}

function messageVide(etat) {
  const hippo = el.filtreHippodrome.value;
  if (hippo) {
    const info = infoHippodrome(etat, hippo);
    const jouables = info ? info.eligibles : 0;
    if (info && jouables === 0) {
      return `<p class="vide"><strong>${echappe(hippo)}</strong> : ${info.coursesJour} course${
        info.coursesJour > 1 ? 's' : ''
      } aujourd'hui, mais aucune avec ${reglages().partantsMinimum} partants déclarés ou plus. Votre règle ne prévoit rien sur cet hippodrome.</p>`;
    }
    return `<p class="vide"><strong>${echappe(hippo)}</strong> : ${jouables} course${
      jouables > 1 ? 's' : ''
    } avec ${reglages().partantsMinimum} partants ou plus, mais aucune ne correspond au filtre « ${echappe(
      libelleFiltreEtat()
    )} ».<br /><button type="button" id="bouton-tout-voir">Voir toutes les courses de ${echappe(hippo)}</button></p>`;
  }
  const { cochees, toutes } = couleursChoisies();
  if (!toutes && cochees.length === 0) {
    return '<p class="vide">Aucune couleur n\'est cochée dans le filtre <strong>Pastille</strong> : cochez au moins une couleur, ou les trois, pour revoir les courses.</p>';
  }
  const couleurActive = !toutes
    ? ` Seules les courses dont la pastille est ${cochees.map((c) => LIBELLE_RAPPORT[c]).join(' ou ')} sont gardées.`
    : '';
  return `<p class="vide">Aucune course ne correspond au filtre. Essayez « Toutes les courses éligibles », ou attendez l\'ouverture des cotes.${couleurActive}</p>`;
}

let derniereDateRendue = '';

function rendre() {
  if (!etatCourant) return;
  const etat = etatCourant;
  const passe = !!(etat.resume && etat.resume.jourPasse);
  jourPasseCourant = passe;
  // Pas de pastille sur un jour passe : la case de filtre disparait avec elle.
  if (el.filtreCouleurs) el.filtreCouleurs.hidden = passe;
  majComptesCouleurs((etat.courses || []).filter(filtreEtatHippodrome));
  // Sur une journee passee, le filtre « a venir » ne montrerait rien : on bascule une fois sur
  // « toutes les courses » quand on arrive sur ce jour.
  if (passe && etat.date !== derniereDateRendue && el.filtreEtat.value === 'a_venir') {
    el.filtreEtat.value = 'toutes';
  }
  derniereDateRendue = etat.date || '';
  const courses = (etat.courses || []).filter(filtre).sort(comparerParDepart);

  el.compteurs.innerHTML = [
    `<span class="pastille">Courses au programme <strong>${etat.resume?.coursesDuJour ?? 0}</strong></span>`,
    `<span class="pastille">Retenues par les filtres (${reglages().coursesFrancaisesSeulement ? 'France' : 'toutes'}, ${reglages().partantsMinimum}+) <strong>${etat.resume?.coursesEligibles ?? 0}</strong></span>`,
    `<span class="pastille">Cotes ouvertes <strong>${etat.resume?.coursesAvecCotes ?? 0}</strong></span>`,
    `<span class="pastille">Affichées <strong>${courses.length}</strong></span>`,
    `<span class="pastille">Relevé PMU/Zeturf en <strong>${etat.dureeMs ? (etat.dureeMs / 1000).toFixed(1) + ' s' : '—'}</strong></span>`,
  ].join('');

  const dates = (etat.resume && etat.resume.datesDisponibles) || [];
  const datesIso = dates.map((d) => `${d.slice(4)}-${d.slice(2, 4)}-${d.slice(0, 2)}`);
  const joursPasses = (etat.resume && etat.resume.joursPasses) || [];
  const jourCourant = etat.date || '';
  const optionJour = (d) => {
    const libelle = new Intl.DateTimeFormat('fr-FR', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      timeZone: TZ_PARIS,
    }).format(new Date(d + 'T12:00:00'));
    return `<option value="${d}"${d === jourCourant ? ' selected' : ''}>${libelle}</option>`;
  };
  el.filtreDate.innerHTML =
    (joursPasses.length
      ? `<optgroup label="Jours passés (cotes figées)">${joursPasses.map(optionJour).join('')}</optgroup>`
      : '') + `<optgroup label="Aujourd'hui et à venir">${datesIso.map(optionJour).join('')}</optgroup>`;

  const listeHippo = (etat.resume && etat.resume.hippodromes) || [];
  const valeurActuelle = el.filtreHippodrome.value || el.filtreHippodrome.dataset.demande || '';
  if (el.filtreHippodrome.dataset.demande) delete el.filtreHippodrome.dataset.demande;
  el.filtreHippodrome.innerHTML =
    '<option value="">Tous les hippodromes</option>' +
    listeHippo
      .map((h) => {
        const detail = String(h.eligibles);
        return `<option value="${echappe(h.nom)}"${h.nom === valeurActuelle ? ' selected' : ''}>${echappe(h.nom)} (${detail})</option>`;
      })
      .join('');
  if (valeurActuelle) el.filtreHippodrome.value = valeurActuelle;

  const hippoChoisi = el.filtreHippodrome.value;
  const info = hippoChoisi ? infoHippodrome(etat, hippoChoisi) : null;
  if (info) {
    const eligiblesIci = (etat.courses || []).filter((c) => c.hippodrome === info.nom);
    const sansCotes = eligiblesIci.filter((c) => !c.cotesOuvertes).length;
    const masquees = eligiblesIci.length - courses.length;
    const morceaux = [
      `<strong>${echappe(info.nom)}</strong>`,
      `${info.coursesJour} course${info.coursesJour > 1 ? 's' : ''} aujourd'hui`,
      `${info.eligibles} avec ${reglages().partantsMinimum} partants ou plus`,
      `${courses.length} affichée${courses.length > 1 ? 's' : ''} (filtre « ${echappe(libelleFiltreEtat())} »)`,
    ];
    if (masquees > 0) {
      morceaux.push(
        `${masquees} masquée${masquees > 1 ? 's' : ''}${sansCotes ? ` dont ${sansCotes} sans cotes ouvertes` : ''}`
      );
    }
    el.contexte.innerHTML = morceaux.join(' · ');
  } else {
    el.contexte.innerHTML = '';
  }

  const messages = [];
  if (etat.resume && etat.resume.jourPasse) {
    messages.push(
      `<div class="message jour-passe"><strong>Journée passée.</strong> Les cotes affichées sont les cotes finales, figées à l'arrivée : la sélection est celle que la règle donnait au départ. Pas de rafraîchissement automatique sur un jour passé.</div>`
    );
  }
  const source = etat.resume && etat.resume.sourceCotes;
  if (source === 'pmu' || source === 'mixte') {
    const dernier = etat.resume.dernierZeturfOk;
    const quand = dernier
      ? `Dernier relevé Zeturf réussi : ${echappe(heure(Date.parse(dernier), TZ_PARIS))} (heure de Paris).`
      : 'Aucun relevé Zeturf réussi depuis le démarrage.';
    const combien =
      source === 'pmu'
        ? 'Toutes les sélections sont calculées avec les cotes PMU.'
        : `${etat.resume.coursesSourcePmu} course(s) sur ${etat.resume.coursesEligibles} calculée(s) avec les cotes PMU, les autres avec Zeturf.`;
    // Combien de courses Zeturf a vraiment listees : c'est ce qui mesure une page tronquee.
    const listees = etat.resume.zeturfCoursesListees;
    const eligibles = etat.resume.coursesEligibles;
    const apparies = Math.round((etat.resume.tauxApparies || 0) * eligibles);
    const detailListe =
      typeof listees !== 'number'
        ? ''
        : listees === 0
        ? "Zeturf n'a listé aucune course."
        : `Zeturf n'a listé que ${listees} course${listees > 1 ? 's' : ''} sur ${eligibles} éligibles au PMU, et ${apparies} ont pu être rapprochées.`;
    messages.push(
      `<div class="message cotes-pmu"><strong>Cotes PMU — Zeturf injoignable.</strong> ${echappe(
        combien
      )} ${echappe(detailListe)} La règle ne change pas : les 7 cotes les plus basses, puis 6 ou 7 chevaux selon le nombre de partants. ${quand} Le bouton « Tester Zeturf » ci-dessus donne le code de réponse exact.</div>`
    );
  } else if (etat.resume && etat.resume.zeturfOk === false) {
    messages.push(
      `<div class="message zeturf-ko"><strong>Zeturf ne répond pas depuis cet ordinateur.</strong> Aucune cote n'est disponible, ni chez Zeturf ni chez le PMU, pour l'instant.</div>`
    );
  }
  const avertissements = (etat.avertissements || []).filter((a) => {
    // Le badge « Cotes PMU » dit deja, mieux, que Zeturf est injoignable.
    if (source === 'pmu' || source === 'mixte') {
      return !/^(programme Zeturf indisponible|cotes Zeturf indisponibles pour cette journee)/.test(a);
    }
    return true;
  });
  for (const a of avertissements) messages.push(`<div class="message avertissement">${echappe(a)}</div>`);
  for (const e of (etat.erreurs || []).slice(-4)) messages.push(`<div class="message">${echappe(e)}</div>`);
  el.messages.innerHTML = messages.join('');

  el.courses.innerHTML = courses.length ? courses.map((c) => carteCourse(c, passe)).join('') : messageVide(etat);
  const boutonToutVoir = document.getElementById('bouton-tout-voir');
  if (boutonToutVoir) {
    boutonToutVoir.addEventListener('click', () => {
      el.filtreEtat.value = 'toutes';
      rendre();
    });
  }

  const r = reglages();
  const sousTitre = document.getElementById('sous-titre');
  if (sousTitre) {
    sousTitre.textContent = `Sélection selon les cotes Zeturf · ${libellePortee(r)} · ${r.partantsMinimum} partants et plus`;
  }

  el.dernierReleve.textContent = heureLongue(etat.genere);
  if (etat.resume && etat.resume.version) {
    const v = document.getElementById('version');
    if (v) v.textContent = `version ${etat.resume.version}`;
  }
  if (etat.date) {
    const jour = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ_PARIS }).format(new Date(etat.date + 'T12:00:00'));
    document.getElementById('date-jour').textContent = jour;
  }
}

let minuterieProgression = null;

function arreterProgression() {
  if (minuterieProgression) clearInterval(minuterieProgression);
  minuterieProgression = null;
  const zone = document.getElementById('progression');
  if (zone) zone.hidden = true;
}

function demarrerProgression() {
  const zone = document.getElementById('progression');
  if (!zone) return;
  const debut = Date.now();
  let visible = false;
  const peindre = (p) => {
    if (!p || !p.actif || !p.total) return;
    // Ne montrer que l'avancement de la journee demandee : au demarrage, le serveur
    // peut encore finir le releve du jour en cours.
    if (dateAffichee && p.date && p.date !== dateAffichee) return;
    if (!visible && Date.now() - debut < 400) return;
    visible = true;
    zone.hidden = false;
    const pct = Math.max(2, Math.round((p.fait / p.total) * 100));
    document.getElementById('progression-texte').textContent = `Chargement des courses : ${p.fait} sur ${p.total}`;
    document.getElementById("progression-barre").style.width = `${pct}%`;
  };
  const boucle = () => {
    fetch('/api/progression', { cache: 'no-store' })
      .then((r) => r.json())
      .then(peindre)
      .catch(() => {});
  };
  boucle();
  arreterProgression();
  minuterieProgression = setInterval(boucle, 500);
}

async function charger(forcer = false) {
  if (chargement) return;
  chargement = true;
  el.bouton.disabled = true;
  demarrerProgression();
  try {
    const params = new URLSearchParams();
    if (forcer) params.set('refresh', '1');
    if (dateAffichee) params.set('date', dateAffichee);
    const requete = params.toString();
    const reponse = await fetch(`/api/state${requete ? '?' + requete : ''}`, { cache: 'no-store' });
    etatCourant = await reponse.json();
    rendre();
  } catch (e) {
    el.messages.innerHTML = `<div class="message">Connexion au serveur impossible : ${echappe(e.message)}</div>`;
  } finally {
    chargement = false;
    el.bouton.disabled = false;
    arreterProgression();
  }
}

function horloges() {
  const maintenant = new Date();
  const fmt = (tz) =>
    new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: tz }).format(maintenant);
  el.horlogeParis.textContent = fmt(TZ_PARIS);
  el.horlogeMexico.textContent = fmt(TZ_MEXICO);
}

// Fenetre Parametres
const modale = document.getElementById('modale');
const boutonParametres = document.getElementById('bouton-parametres');
const selectPartants = document.getElementById('reglage-partants');
const messageReglage = document.getElementById('reglage-message');

for (let n = 6; n <= 24; n += 1) {
  const option = document.createElement('option');
  option.value = String(n);
  option.textContent = String(n);
  selectPartants.appendChild(option);
}

function ouvrirParametres() {
  const r = reglages();
  document.getElementById('portee-francaises').checked = r.coursesFrancaisesSeulement;
  document.getElementById('portee-toutes').checked = !r.coursesFrancaisesSeulement;
  selectPartants.value = String(r.partantsMinimum);
  messageReglage.hidden = true;
  messageReglage.textContent = '';
  modale.hidden = false;
  document.getElementById('reglage-enregistrer').focus();
}

function fermerParametres() {
  modale.hidden = true;
}

async function enregistrerReglages() {
  const bouton = document.getElementById('reglage-enregistrer');
  const voulu = {
    coursesFrancaisesSeulement: document.getElementById('portee-francaises').checked,
    partantsMinimum: Number(selectPartants.value),
  };
  bouton.disabled = true;
  messageReglage.hidden = false;
  messageReglage.textContent = 'Enregistrement, nouveau relevé en cours…';
  try {
    const reponse = await fetch('/api/reglages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(voulu),
    });
    const resultat = await reponse.json();
    if (!resultat.ok) throw new Error('refusé par le serveur');
    messageReglage.textContent = 'Réglages enregistrés. Nouveau relevé en cours…';
    const limite = Date.now() + 40000;
    while (Date.now() < limite) {
      await new Promise((res) => setTimeout(res, 2000));
      const etat = await fetch("/api/state", { cache: "no-store" }).then((reponse2) => reponse2.json());
      const r2 = etat.resume && etat.resume.reglages;
      if (r2 && r2.partantsMinimum === voulu.partantsMinimum && r2.coursesFrancaisesSeulement === voulu.coursesFrancaisesSeulement) {
        etatCourant = etat;
        rendre();
        messageReglage.textContent = 'Réglages appliqués.';
        bouton.disabled = false;
        setTimeout(fermerParametres, 700);
        return;
      }
    }
    messageReglage.textContent = 'Réglages enregistrés. Le prochain relevé les appliquera dans un instant.';
  } catch (e) {
    messageReglage.textContent = `Enregistrement impossible : ${e.message}`;
  } finally {
    bouton.disabled = false;
  }
}

boutonParametres.addEventListener('click', ouvrirParametres);
document.getElementById('reglage-annuler').addEventListener('click', fermerParametres);
document.getElementById('reglage-enregistrer').addEventListener('click', enregistrerReglages);
modale.addEventListener('click', (evenement) => {
  if (evenement.target === modale) fermerParametres();
});
document.addEventListener('keydown', (evenement) => {
  if (evenement.key === 'Escape' && !modale.hidden) fermerParametres();
});

// Theme : clair par defaut, sombre si l'utilisateur l'a choisi
const CLE_THEME = 'hippisme-theme';
function appliquerTheme(sombre) {
  document.body.classList.toggle('sombre', sombre);
  document.getElementById('bouton-theme').textContent = sombre ? 'Passer en thème clair' : 'Passer en thème sombre';
}
const themeDemande = new URLSearchParams(location.search).get('theme');
appliquerTheme(themeDemande ? themeDemande === 'sombre' : localStorage.getItem(CLE_THEME) === 'sombre');
document.getElementById('bouton-theme').addEventListener('click', () => {
  const sombre = !document.body.classList.contains('sombre');
  localStorage.setItem(CLE_THEME, sombre ? 'sombre' : 'clair');
  appliquerTheme(sombre);
});

el.courses.addEventListener('click', (evenement) => {
  const bouton = evenement.target.closest('.carte-entete');
  if (!bouton) return;
  const carte = bouton.closest('article.carte');
  if (carte) basculerCourse(carte);
});

el.bouton.addEventListener('click', () => charger(true));
el.filtreEtat.addEventListener('change', rendre);

// Cases de la pastille : on garde la classe « cochee » pour l'affichage, et on
// redessine aussitot.
for (const c of casesCouleur()) {
  c.closest('.filtre-couleur').classList.toggle('cochee', c.checked);
  c.addEventListener('change', () => {
    c.closest('.filtre-couleur').classList.toggle('cochee', c.checked);
    rendre();
  });
}
const boutonTestZeturf = document.getElementById('bouton-test-zeturf');
if (boutonTestZeturf) {
  boutonTestZeturf.addEventListener('click', async () => {
    const zone = document.getElementById('resultat-test-zeturf');
    zone.hidden = false;
    zone.textContent = 'Test de Zeturf en cours…';
    try {
      const r = await fetch('/api/zeturf-test', { cache: 'no-store' }).then((x) => x.json());
      const morceaux = (r.resultats || []).map((t) => {
        const forme = t.origine.replace('https://', '');
        return t.statut
          ? `${forme} : ${t.statut} en ${t.ms} ms (${t.octets} octets)`
          : `${forme} : pas de réponse (${t.erreur || 'erreur'})`;
      });
      const fin = r.ok
        ? `Zeturf répond, l'application utilise ${r.origineUtilisee.replace('https://', '')}.`
        : "Aucune des deux formes ne répond : Zeturf est injoignable depuis cet ordinateur.";
      zone.textContent = `${morceaux.join(' · ')} — ${fin} Test fait à ${heure(Date.parse(r.heure), TZ_PARIS)} (heure de Paris).`;
    } catch (e) {
      zone.textContent = `Test impossible : ${e.message}`;
    }
  });
}

el.filtreDate.addEventListener('change', () => {
  dateAffichee = el.filtreDate.value;
  // Pas de refresh force : le serveur sert son cache disque pour une journee passee.
  charger(false);
});
el.filtreHippodrome.addEventListener('change', rendre);

// Filtre choisi dans l'adresse : /?filtre=toutes ou /?filtre=cotes&hippodrome=VINCENNES
const parametres = new URLSearchParams(location.search);
if (parametres.get('filtre')) el.filtreEtat.value = parametres.get('filtre');
if (parametres.get('date')) dateAffichee = parametres.get('date');
const hippoDemande = parametres.get('hippodrome');
if (hippoDemande) el.filtreHippodrome.dataset.demande = hippoDemande;

// Le selecteur de jour est rempli tout de suite, sans attendre le premier releve :
// sinon il s'affiche vide pendant le chargement d'une journee passee.
function remplirJourProvisoire() {
  const aujourdhui = new Intl.DateTimeFormat('fr-CA', {
    timeZone: TZ_PARIS,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const base = new Date(aujourdhui + 'T12:00:00Z');
  const passes = [];
  for (let i = 1; i <= 14; i += 1) {
    passes.push(new Date(base.getTime() - i * 24 * 3600 * 1000).toISOString().slice(0, 10));
  }
  passes.reverse();
  const choisi = dateAffichee || aujourdhui;
  const libelle = (d) =>
    new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: TZ_PARIS }).format(
      new Date(d + 'T12:00:00')
    );
  const option = (d) => `<option value="${d}"${d === choisi ? ' selected' : ''}>${libelle(d)}</option>`;
  el.filtreDate.innerHTML =
    `<optgroup label="Jours passés (cotes figées)">${passes.map(option).join('')}</optgroup>` +
    `<optgroup label="Aujourd'hui et à venir">${option(aujourdhui)}</optgroup>`;
}

horloges();
setInterval(horloges, 1000);
remplirJourProvisoire();
if (parametres.get('parametres') === '1') ouvrirParametres();
setInterval(() => {
  if (etatCourant) {
    rendre();
  }
}, 5000);
charger();
setInterval(() => {
  if (etatCourant && etatCourant.resume && etatCourant.resume.jourPasse) return;
  charger(false);
}, 30000);


// ---- Page Analyse -----------------------------------------------------------
// Deux portees : la journee affichee, et tout ce que le journal contient. Chaque
// ligne porte son nombre de courses. Sous ANALYSE_MIN_COURSES courses, la ligne est
// signalee comme trop mince pour conclure : un hippodrome vu quatre fois ne se
// classe pas comme un hippodrome vu cent fois.
const ANALYSE_MIN_COURSES = 20;

const TRANCHES_PARTANTS = [
  { libelle: '10 partants ou moins', test: (p) => p <= 10 },
  { libelle: '11 à 14 partants', test: (p) => p > 10 && p <= 14 },
  { libelle: '15 à 16 partants', test: (p) => p > 14 && p <= 16 },
  { libelle: '17 partants et plus', test: (p) => p > 16 },
];

const TRANCHES_COTE = [
  { libelle: '2,0 et moins', test: (c) => c <= 2 },
  { libelle: '2,1 à 3,0', test: (c) => c > 2 && c <= 3 },
  { libelle: '3,1 à 4,0', test: (c) => c > 3 && c <= 4 },
  { libelle: '4,1 à 6,0', test: (c) => c > 4 && c <= 6 },
  { libelle: 'plus de 6,0', test: (c) => c > 6 },
];

let journalAnalyse = null;
let porteeAnalyse = 'jour';

function lignesAnalyse() {
  const toutes = (journalAnalyse || []).filter((l) => l.arrivee && l.arrivee.length >= 2);
  if (porteeAnalyse === 'tout') return toutes;
  const date = (etatCourant && etatCourant.date) || '';
  return toutes.filter((l) => !date || l.date === date);
}

function agreger(lignes, cleDe) {
  const groupes = new Map();
  for (const l of lignes) {
    const cle = cleDe(l);
    if (cle == null || cle === '') continue;
    let a = groupes.get(cle);
    if (!a) {
      a = { n: 0, g: 0, cout: 0, gain: 0 };
      groupes.set(cle, a);
    }
    a.n += 1;
    a.cout += Number(l.cout) || 0;
    if (l.couvertureGagnante) {
      a.g += 1;
      a.gain += Number(l.gainCouverture) || 0;
    }
  }
  return groupes;
}

function renduDe(a) {
  return a.cout > 0 ? (100 * a.gain) / a.cout : null;
}

function tableauAnalyse(groupes, titre, titreColonne) {
  const lignes = [...groupes.entries()].map(([libelle, a]) => ({ libelle, a }));
  if (!lignes.length) return `<h3>${echappe(titre)}</h3><p class="analyse-vide">Rien à mesurer pour l'instant.</p>`;
  lignes.sort((x, y) => (renduDe(y.a) || 0) - (renduDe(x.a) || 0) || y.a.n - x.a.n);
  const corps = lignes
    .map(({ libelle, a }) => {
      const mince = a.n < ANALYSE_MIN_COURSES;
      const r = renduDe(a);
      return `<tr class="${mince ? 'mince' : ''}">
      <td>${echappe(libelle)}${mince ? ' <span class="badge-mince">peu de courses</span>' : ''}</td>
      <td class="nombre">${a.n}</td>
      <td class="nombre">${Math.round((100 * a.g) / a.n)} %</td>
      <td class="nombre">${r == null ? '—' : Math.round(r) + ' €'}</td>
    </tr>`;
    })
    .join('');
  return `<h3>${echappe(titre)}</h3>
    <table class="tableau-analyse">
      <thead><tr><th>${echappe(titreColonne || titre)}</th><th>Courses</th><th>Couple trouvé</th><th>Rendu pour 100 €</th></tr></thead>
      <tbody>${corps}</tbody>
    </table>`;
}

function blocCoursesPayees(lignes) {
  const payees = lignes
    .filter((l) => l.couvertureGagnante && Number(l.gainCouverture) > Number(l.cout))
    .sort((a, b) => (Number(b.gainCouverture) || 0) - (Number(a.gainCouverture) || 0))
    .slice(0, 8);
  if (!payees.length) {
    return `<h3>Les courses qui ont payé</h3><p class="analyse-vide">Aucune course n'a payé plus que sa mise sur cette portée.</p>`;
  }
  const corps = payees
    .map(
      (l) => `<tr>
      <td>R${l.reunion}C${l.course} · ${echappe(l.hippodrome || '')}</td>
      <td>${(l.arrivee || []).slice(0, 3).join(' - ')}</td>
      <td class="nombre">${l.cout} €</td>
      <td class="nombre">${(Number(l.gainCouverture) || 0).toFixed(2).replace('.', ',')} €</td>
      <td class="nombre">+${Math.round((Number(l.gainCouverture) || 0) - Number(l.cout))} €</td>
    </tr>`
    )
    .join('');
  return `<h3>Les courses qui ont payé</h3>
    <table class="tableau-analyse">
      <thead><tr><th>Course</th><th>Arrivée</th><th>Mise</th><th>Rapport du couple</th><th>Bénéfice</th></tr></thead>
      <tbody>${corps}</tbody>
    </table>`;
}

function rendreAnalyse() {
  if (!el.analyse || !el.analyseCorps) return;
  const lignes = lignesAnalyse();
  let cout = 0;
  let gain = 0;
  let gagne = 0;
  for (const l of lignes) {
    cout += Number(l.cout) || 0;
    if (l.couvertureGagnante) {
      gagne += 1;
      gain += Number(l.gainCouverture) || 0;
    }
  }
  const rendu = cout ? Math.round((100 * gain) / cout) : null;
  const mince = lignes.length < ANALYSE_MIN_COURSES;
  el.analyseResume.innerHTML = lignes.length
    ? `<strong>${lignes.length} course${lignes.length > 1 ? 's' : ''}</strong> avec arrivée · couple trouvé <strong>${gagne}</strong> fois (${Math.round(
        (100 * gagne) / lignes.length
      )} %) · <strong>${cout.toFixed(0)} €</strong> misés · <strong>${rendu} € pour 100 €</strong>${
        mince ? ' · <span class="badge-mince">trop peu de courses pour conclure</span>' : ''
      }`
    : `Aucune course avec arrivée dans le journal pour cette portée.`;

  const passes = lignes.filter((l) => l.favorisPasses && l.rapportEstime && l.rapportCoupleReel);
  let noteErreur = '';
  if (passes.length) {
    const erreurs = passes
      .map((l) => Math.abs(l.rapportEstime - l.rapportCoupleReel) / l.rapportCoupleReel)
      .sort((a, b) => a - b);
    const mediane = erreurs[Math.floor(erreurs.length / 2)];
    noteErreur = `<p class="analyse-note">Sur les ${passes.length} course${passes.length > 1 ? 's' : ''} où les deux favoris sont passés, l'estimation s'est trompée de <strong>${Math.round(
      mediane * 100
    )} %</strong> en médiane${passes.length < ANALYSE_MIN_COURSES ? ", mais c'est trop peu pour en tirer une règle" : ''}.</p>`;
  }

  el.analyseCorps.innerHTML = [
    tableauAnalyse(agreger(lignes, (l) => l.hippodrome), 'Hippodrome'),
    tableauAnalyse(
      agreger(lignes, (l) => {
        const p = Number(l.partants);
        if (!p) return null;
        const t = TRANCHES_PARTANTS.find((x) => x.test(p));
        return t ? t.libelle : null;
      }),
      'Nombre de partants'
    ),
    tableauAnalyse(
      agreger(lignes, (l) => {
        const f = (l.favoris || [])[0];
        const c = f && Number(f.cotePmu);
        if (!c) return null;
        const t = TRANCHES_COTE.find((x) => x.test(c));
        return t ? `Favori à ${t.libelle}` : null;
      }),
      'Tranche de cote du favori'
    ),
    tableauAnalyse(agreger(lignes, (l) => (l.couleur ? `Pastille ${l.couleur}` : null)), 'La pastille avait-elle raison ?', 'Pastille'),
    noteErreur,
    blocCoursesPayees(lignes),
  ].join('');
}

async function chargerJournalAnalyse() {
  try {
    const reponse = await fetch('/api/journal-pastille', { cache: 'no-store' });
    const donnees = await reponse.json();
    journalAnalyse = (donnees.journal || []).map((entree) => (Array.isArray(entree) ? entree[1] : entree));
  } catch (e) {
    journalAnalyse = [];
  }
  rendreAnalyse();
}

function ouvrirAnalyse(ouvrir) {
  if (!el.analyse) return;
  const dejaOuverte = !el.analyse.hidden;
  const doitOuvrir = ouvrir == null ? !dejaOuverte : ouvrir;
  el.analyse.hidden = !doitOuvrir;
  if (doitOuvrir) {
    el.analyse.scrollIntoView({ block: 'start' });
    if (!journalAnalyse) chargerJournalAnalyse();
    else rendreAnalyse();
  }
}

if (el.boutonAnalyse) el.boutonAnalyse.addEventListener('click', () => ouvrirAnalyse());
if (el.analyseFermer) el.analyseFermer.addEventListener('click', () => ouvrirAnalyse(false));
if (el.analyseOnglets) {
  el.analyseOnglets.addEventListener('click', (evenement) => {
    const bouton = evenement.target.closest('button[data-portee]');
    if (!bouton) return;
    porteeAnalyse = bouton.dataset.portee === 'tout' ? 'tout' : 'jour';
    for (const b of el.analyseOnglets.querySelectorAll('button[data-portee]')) {
      b.classList.toggle('actif', b === bouton);
    }
    if (journalAnalyse) rendreAnalyse();
    else chargerJournalAnalyse();
  });
}
