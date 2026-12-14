# Hippisme

Sélection hippique selon les cotes Zeturf. Courses françaises de 10 partants et plus, cotes relevées
en continu, sélection recalculée à chaque relevé.

## La règle appliquée

- Courses françaises uniquement, à partir de 10 partants déclarés. En dessous, la course n'est pas proposée.
  Ces deux réglages (pays, minimum de partants) se changent dans la fenêtre **Paramètres** de l'application et
  sont enregistrés dans `data/reglages.json`.
- 10 partants ou moins : 5 chevaux (10 € de couverture). 11 à 14 : 6 chevaux (15 €). 15 et plus : 7 chevaux
  (21 €). Jamais 8 chevaux.
- Dans chaque course, on retient les 7 cotes les plus basses du champ, puis on joue les 5, 6 ou 7 plus basses
  parmi ces sept.
- La cote qui décide de la sélection est celle de Zeturf (simple gagnant). La cote du PMU est affichée à côté
  pour comparaison et n'entre pas dans la règle.
- Le nombre de partants peut changer jusqu'au départ : la sélection est recalculée à chaque relevé et le seuil
  appliqué est affiché sur chaque course.
- La liste est triée par heure de départ croissante (la première course à partir en haut), avec un tri explicite
  côté serveur et côté page : heure de départ, puis hippodrome et numéro de course pour départager les égalités.
- Les courses sont repliées par défaut ; un clic sur l'en-tête déplie le tableau. L'état ouvert/fermé est gardé
  dans le navigateur (`localStorage`) et survit au rafraîchissement.
- Les 14 derniers jours sont consultables (`JOURS_PASSES` pour changer la profondeur). Sur un jour passé, les
  cotes sont les cotes finales : la sélection est celle du départ, il n'y a pas de compte à rebours et la journée
  n'est relevée qu'une fois.

## Sources de données

| Donnée | Source | Détail |
| --- | --- | --- |
| Programme, réunions, courses | API publique TurfInfo du PMU | `https://online.turfinfo.api.pmu.fr/rest/client/1/programme/{JJMMAAAA}` |
| Partants, statuts, musique | API PMU | `/R{n}/C{n}/participants` |
| Cotes PMU simple gagnant | API PMU | `/R{n}/C{n}/rapports/SIMPLE_GAGNANT` |
| Cotes PMU couplé gagnant | API PMU | `/R{n}/C{n}/rapports/E_COUPLE_GAGNANT` (liste souvent partielle) |
| Arrivée officielle et incidents | API PMU | `/R{n}/C{n}` (forme avec barres obliques), champs `ordreArrivee` et `incidents` |
| Rapports définitifs (simple, placé, couplé, trio) | API PMU | `/R{n}/C{n}/rapports-definitifs` — la forme collée `/R{n}C{n}` répond 420 |
| Cotes Zeturf (SG, placé, ZEcouillon, ZEshow) | Page publique de la course sur zeturf.fr | bloc `cotesInfos` présent dans la page |
| Programme Zeturf d'un jour passé | Page `https://www.zeturf.fr/fr/reunion-du-jour/{date}/R1-...` | liste les courses du jour, toutes réunions confondues |

Aucun compte, aucune clé, aucune session. On n'utilise que les pages publiques de Zeturf : l'endpoint interne
`/api/cotes` est exclu par le `robots.txt` du site et n'est jamais appelé.

## Installation

Node.js 18 ou plus. Aucune dépendance à installer.

```bash
node server.js
```

Puis ouvrir <http://localhost:8099>.

### Version mono-fichier et Docker

`node build-single.js` produit `dist/hippisme.js` : serveur, modules et interface dans un seul fichier, ce qui
évite toute arborescence sur le NAS. Le `docker-compose.yml` fourni monte ce fichier dans un conteneur
`node:20-alpine`, expose le port 38501 et redémarre automatiquement. Voir `INSTALLATION_NAS.md`.

### Thème

Thème clair par défaut, thème sombre disponible par le bouton de l'en-tête. Le choix est mémorisé dans le
navigateur ; `?theme=sombre` force le thème sombre pour une capture ou un lien.

Variables d'environnement :

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `PORT` | 8099 | Port d'écoute |
| `REFRESH_MS` | 45000 | Intervalle de relevé côté serveur |
| `CONCURRENCE` | 4 | Requêtes simultanées vers les deux sites |

## Sélection à l'écran

Chaque course affiche un bandeau « À jouer » avec les numéros retenus, le nombre de chevaux et le nombre de
partants. Le sélecteur d'hippodrome liste tous les hippodromes français du jour avec leur nombre de courses
jouables, et le serveur renvoie ce résumé dans `resume.hippodromes`.

## Fonctionnement

1. Le serveur lit le programme PMU du jour, garde les courses françaises de 10 partants déclarés et plus.
2. Il lit la liste des courses Zeturf du jour (une seule page) et rapproche chaque course PMU de sa course
   Zeturf. Le numéro R/C diffère souvent entre les deux opérateurs : le rapprochement se fait sur le nom du
   prix, l'hippodrome présent dans l'adresse de la course, et l'heure de départ à trois minutes. Un simple
   numéro de course ne suffit jamais ; sans accord net, la course est marquée « Zeturf indisponible » plutôt
   que d'afficher une cote douteuse.
3. Pour chaque course retenue : partants et cotes PMU, cotes Zeturf, puis calcul de la sélection.
4. L'historique des cotes est conservé dans `data/historique-{date}.json` et alimente les mini-courbes.
5. La page interroge `/api/state` toutes les 30 secondes ; le serveur relève toutes les 45 secondes.

## Points d'entrée

| Route | Contenu |
| --- | --- |
| `/` | Interface |
| `/api/state` | État complet (courses, partants, cotes, sélection, historique) |
| `/api/state?refresh=1` | Relevé immédiat puis état |
| `/api/state?date=AAAA-MM-JJ` | Programme d'un autre jour (cotes Zeturf : jour même seulement) |
| `/api/health` | État de la collecte et âge du dernier relevé |

## Limites connues

- Les cotes Zeturf viennent de la page publique de la course : cache HTTP de 30 secondes, donc une fraîcheur
  de 30 à 60 secondes, pas du tick par tick. Le flux temps réel interne de Zeturf n'est pas utilisé.
- Les cotes Zeturf ne sont disponibles que pour la journée en cours (Zeturf ne publie pas de liste datée).
- Le matin, avant l'ouverture des paris, les cotes n'existent pas encore : la course s'affiche « cotes pas
  encore ouvertes » et aucune sélection n'est proposée.
- ZEshow et ZECouillon n'existent pas au PMU. Ces deux cotes ne peuvent venir que de Zeturf.
- Les cotes de combinaisons (trio, 2 sur 4) ne sont pas toujours publiées avant la course ; l'application
  n'affiche donc que les cotes simples par cheval.
- L'API du PMU n'est pas documentée et peut changer sans préavis. En cas d'échec, l'erreur apparaît en haut de
  la page et le dernier état valide reste affiché.
- Usage personnel. Pas de rediffusion, pas de revente, cadence de relevé volontairement modérée.
