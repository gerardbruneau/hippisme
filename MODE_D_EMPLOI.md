# Hippisme — mode d'emploi

Application de sélection pour les paris hippiques sur Zeturf. Elle lit les vraies cotes du jour et applique
votre règle automatiquement.

## 1. Ce que fait l'application

Pour chaque course retenue, elle affiche tous les partants classés par cote croissante (cote Zeturf simple
gagnant), met en évidence les chevaux retenus, et rappelle le seuil appliqué. Par défaut : courses françaises de
10 partants déclarés et plus. Ces deux réglages se changent dans la fenêtre **Paramètres** (voir plus bas).

- 10 partants ou moins : 5 chevaux, 10 € de couverture.
- 11 à 14 partants : 6 chevaux, 15 € de couverture.
- 15 partants et plus : 7 chevaux, 21 € de couverture.
- Dans chaque course, les 7 cotes les plus basses sont retenues, puis on joue les 5, 6 ou 7 plus basses parmi
  ces sept.
- La cote qui décide est celle de Zeturf. La cote du PMU est affichée à côté, pour comparaison seulement.
- Le nombre de partants peut changer jusqu'au départ : la sélection est recalculée à chaque relevé, et le
  seuil appliqué est écrit sur chaque course.

## 2. Démarrage

### Depuis le NAS (l'usage normal)

Adresse : **http://100.118.201.101:38501**, à ouvrir depuis un appareil connecté au Tailscale.

L'installation sur le NAS est décrite dans `INSTALLATION_NAS.md` : deux fichiers à déposer, un projet à créer
dans Container Manager, et le conteneur redémarre tout seul. Rien à lancer à la main.

### Sur un ordinateur, pour essayer

Il faut Node.js 18 ou plus (https://nodejs.org). Aucune autre installation.

1. Ouvrir un terminal dans le dossier `hippisme`.
2. Lancer `node server.js`.
3. Ouvrir le navigateur sur http://localhost:8099.

Pour arrêter : Ctrl+C dans le terminal.

Dans les deux cas, le serveur relève les cotes toutes les 45 secondes et la page se rafraîchit toutes les 30
secondes. Le bouton « Rafraîchir maintenant » force un relevé immédiat.

## 3. L'écran

- En haut : l'heure de Paris, l'heure de Mexico et l'heure du dernier relevé.
- Le bouton **Passer en thème sombre** / **Passer en thème clair**, à droite des filtres, change l'affichage. Le
  thème clair est celui par défaut, le choix est mémorisé sur l'appareil. Les deux thèmes ont exactement la même
  mise en page : seules les couleurs changent.
- Les compteurs : nombre de courses du jour, nombre de courses éligibles, nombre de courses dont les cotes
  sont ouvertes, nombre de courses affichées.
- La pastille de couleur de chaque course : elle résume le rapport attendu du couplé gagnant, et le filtre « Pastille » garde
  seulement les couleurs choisies. Voir la section 4.
- Le choix du jour : aujourd'hui par défaut, les jours suivants publiés par le PMU, et les 14 derniers jours.
  Les jours suivants affichent le programme et les partants, sans cotes : elles n'ouvrent que le jour de la
  course. Les jours passés sont regroupés en haut de la liste sous « Jours passés (cotes figées) ».
- Le choix de l'hippodrome : la liste donne tous les hippodromes du jour avec, entre parenthèses, le nombre de
  courses qui respectent la règle des partants, par exemple « CHANTILLY (8) ». Une ligne de contexte rappelle
  ensuite, pour l'hippodrome choisi : le nombre de courses du jour, le nombre avec assez de partants, le nombre
  affiché avec le nom du filtre en cours, et le nombre masqué en précisant combien n'ont pas encore de cotes. Si
  rien ne correspond, l'application l'écrit et propose de voir toutes les courses de cet hippodrome.

Quand une course a des cotes mais pas celles de Zeturf, l'application ne propose aucune sélection : le badge
affiche « pas de sélection », la ligne À jouer l'écrit aussi, et le tableau donne la raison.
- Le filtre : « À venir et cotes ouvertes » par défaut, « Toutes les courses éligibles » pour revoir la
  journée, ou un hippodrome précis.
- Chaque course : hippodrome, numéro, nom du prix, heure de départ à Paris et à Mexico, discipline, distance,
  nombre de partants déclarés, seuil appliqué, compte à rebours et état des cotes.

La liste est dans l'ordre des départs : la course qui part en premier est en haut, en heure de Paris. Cet ordre
ne change pas quand on choisit un hippodrome, quand on affiche toutes les courses, ni après un rafraîchissement.

Les courses sont **repliées** par défaut. Chacune tient sur une seule ligne d'en-tête qui donne tout : numéro de
réunion et de course, hippodrome, nom du prix, heures de Paris et de Mexico, discipline, distance, nombre de
partants, état des cotes, seuil appliqué, compte à rebours, et les chevaux **À jouer** en gros caractères.

Un clic n'importe où sur l'en-tête (ou sur le bouton **Déplier**) ouvre la course et montre le tableau, les
combinaisons et les cotes de couplé du PMU. Un second clic la referme. Une course laissée ouverte le reste après
un rafraîchissement et au lancement suivant.

En haut de chaque course, la ligne **À jouer** donne directement les numéros à jouer, en gros caractères, avec
le nombre de chevaux à côté. Elle reste visible quand la course est repliée. Une fois la course dépliée, elle
donne aussi le nombre de combinaisons et le coût à 1 € la combinaison :

- **Jumelé gagnant** : 15 combinaisons pour 6 chevaux, 21 pour 7, 28 pour 8.
- **Trio** : 20 combinaisons pour 6 chevaux, 35 pour 7, 56 pour 8.

Sous cette ligne, une bande **Repère PMU, couplé gagnant** affiche les cotes de couplé gagnant du PMU pour les
couples de chevaux retenus, quand le PMU les publie (elles arrivent souvent en cours de journée, et parfois
seulement en partie). Zeturf ne publie aucune cote de couplé avant la course : ces cotes viennent du PMU et sont
là pour situer les prix, elles n'entrent pas dans la règle. S'il n'y a rien à afficher, la bande n'apparaît pas.

Dans le tableau :

| Colonne | Sens |
| --- | --- |
| Rang | Classement du cheval par cote croissante (1 = cote la plus basse) |
| N° | Numéro du cheval |
| Cheval | Nom et musique |
| Cote Zeturf SG | La cote qui décide de la sélection |
| Évolution | Mini-courbe et écart depuis le premier relevé de la journée |
| PMU SG | Cote du PMU, pour comparaison |
| ZEcouillon / ZEshow / Placé | Les autres cotes Zeturf, quand elles sont ouvertes |

Les chevaux retenus ont un liseré turquoise et un fond plus clair. Les chevaux classés de 9 à la fin sont en
gris. Un cheval non partant apparaît estompé.

## 4. La pastille de rapport de chaque course

Dans l'en-tête de chaque course, une pastille de couleur donne le profil de la course d'un coup d'œil, même
course repliée. Elle répond à une seule question : si les deux favoris finissaient 1er et 2e, le couplé gagnant
paierait-il assez pour couvrir le coût de sa sélection ?

Le calcul :

- rapport estimé = 0,47 x cote du favori x cote du deuxième favori, avec les cotes PMU du simple gagnant ; les deux
  favoris sont ceux de la règle, c'est-à-dire les deux cotes Zeturf les plus basses (les deux cotes PMU les plus
  basses quand Zeturf est injoignable et que la sélection se fait sur le PMU) ;
- coût de sa sélection : 10 € pour 5 chevaux, 15 € pour 6, 21 € pour 7, à 1 € par combinaison de deux
  chevaux (il ne joue jamais 8 chevaux) ;
- la pastille compare les deux : **rouge** quand le rapport attendu reste loin sous le coût (moins de 60 % du
  coût), **orange** quand il s'en approche (de 60 à 100 %), **vert** quand il l'atteint (100 % et plus).

Une fois la course courue, la même zone donne le rapport réel du couplé gagnant : ce que Zeturf a payé, ce que le
PMU a payé, pour 1 €, et si les deux favoris sont passés. Les rapports Zeturf de la course (simple gagnant, simple
placé, jumelé gagnant, trio) s'affichent en plus, dans un bloc « Rapports Zeturf, pour 1 € », à côté de ceux du
PMU. Ils sont lus sur la page publique de la course, sans compte, et jamais par l'API des cotes.

Le coefficient 0,47 n'est pas une formule de manuel : il vient de 60 jours de courses, 1 339 courses du
15 octobre au 13 décembre 2026. Sur les 174 courses où les deux favoris ont fini 1er et 2e, le rapport réel du
couplé gagnant vaut 0,47 fois le produit des deux cotes, avec 12 % d'erreur médiane et 18 % d'erreur moyenne. La
formule théorique, (1 - prélèvement) / (p1 x p2), a été essayée puis écartée : elle annonce le double du rapport réel, parce que les deux cotes de simple gagnant ne se multiplient
pas comme deux probabilités indépendantes.

La course dépliée écrit sous la pastille ce que la couleur veut dire, le rapport estimé en euros, puis ce que ce
profil a réellement donné sur ces 60 jours : le nombre de fois sur 100 où la couverture a été gagnante, et ce
qu'elle a rendu pour 100 € misés. Ces deux chiffres sont mesurés, pas estimés.

Le filtre par couleur. Au-dessus des courses, le groupe **Pastille** propose trois cases : Vert, Orange et Rouge, avec
entre parenthèses le nombre de courses de cette couleur. Toutes cochées, aucune course n'est écartée. Décocher une
couleur retire ses courses de la liste, sans toucher aux autres filtres : décocher Orange et Rouge ne laisse que les
vertes. Les nombres entre parenthèses suivent les autres filtres (jour, état, hippodrome), donc ils disent à chaque
instant combien de courses de chaque couleur restent. Si aucune couleur n'est cochée, l'application l'écrit au lieu
d'afficher une page vide. Sur une journée passée, le groupe disparaît : il n'y a pas de pastille sur une course
courue.

Le journal. L'application note chaque course dans `journal-pastille.json`, dans le dossier `data` créé à côté du
fichier de l'application ; il est aussi lisible à l'adresse `/api/journal-pastille` : les deux favoris de la règle, leurs cotes Zeturf et PMU, le rapport estimé et la couleur,
puis, une fois la course courue, l'arrivée, le rapport réel du couplé gagnant, si les deux favoris sont passés et ce
que la couverture a donné. Les favoris et l'estimation se figent au départ. Ce journal sert à remesurer le
coefficient avec les deux favoris de la règle : les 12 % et 18 % cités plus haut ont été mesurés avec les deux
favoris du PMU, et les deux choix donnent les mêmes chevaux dans un peu plus d'une course sur deux.

Trois choses à savoir :

- **Le vert ne veut pas dire que la course est gagnante.** Il dit seulement que le rapport attendu couvre la
  mise. Sur les 60 jours mesurés, les courses vertes ont été gagnées moins souvent que les rouges, 47 fois sur
  100 contre 71, et aucune des trois couleurs n'a rendu 100 € pour 100 € misés.
- Le rapport se calcule sur les cotes PMU des deux favoris de la règle, parce que c'est sur les cotes PMU et les
  rapports PMU que le coefficient a été mesuré. Le détail de la course écrit les deux numéros retenus et les deux
  cotes utilisées, donc le calcul est vérifiable à l'écran.
- Sur une journée passée, la pastille ne s'affiche pas : la course est finie, un rapport estimé n'y veut plus
  rien dire.

La légende en haut de la page résume les trois couleurs. Elle s'ouvre la première fois, puis reste fermée si
vous la refermez : elle tient alors sur une seule ligne, au-dessus des courses.

## 5. Les journées passées

Le sélecteur JOUR propose les 14 derniers jours en plus d'aujourd'hui. Sur une journée passée :

- un bandeau l'annonce en haut de la page : les cotes affichées sont les cotes finales, figées à l'arrivée, et la
  sélection montrée est celle que la règle donnait au départ ;
- il n'y a plus de compte à rebours : le badge de la course écrit « Arrivée » ;
- la journée est chargée une seule fois, sans rafraîchissement automatique (les cotes ne bougent plus, et le PMU
  n'a pas à être sollicité pour rien). Le bouton « Rafraîchir maintenant » reste disponible ;
- l'ordre des départs, les filtres, le choix de l'hippodrome et les réglages fonctionnent comme aujourd'hui ;
- si la page d'une course n'existe plus chez Zeturf, la course s'affiche avec la mention correspondante et sans
  sélection, plutôt qu'avec une sélection inventée.

Une fois la course courue, l'en-tête affiche aussi le début de l'arrivée (par exemple « Arrivée 1 - 14 - 6 »), et
la course dépliée montre :

- l'**arrivée officielle** des cinq premiers en gros caractères, avec les non-partants et les disqualifiés écrits
  en rouge juste en dessous ;
- si le gagnant et le couplé gagnant étaient dans la sélection ;
- les **rapports PMU pour 1 €** : simple gagnant, simple placé, couplé gagnant, couplé placé et trio. Les
  remboursements sont écrits « remboursé », et un non-partant dans un couple est signalé. Si le PMU ne donne pas
  un rapport, c'est écrit « non communiqué » : rien n'est inventé.

Les rapports viennent du PMU, pas de Zeturf : Zeturf ne publie pas les gains des courses passées dans ses pages
publiques.

La profondeur d'archive est une constante du serveur (`JOURS_PASSES`, 14 par défaut) : la mettre à 30 ou 60
suffit à remonter plus loin.

## 6. Les états possibles d'une course

- **Cotes ouvertes** : les cotes sont disponibles, la sélection est calculée.
- **Départ imminent** : moins de 10 minutes avant le départ.
- **Course partie** : le départ est passé, les cotes affichées sont les dernières connues.
- **Cotes pas encore ouvertes** : les cotes ne sont pas encore publiées (c'est le cas le matin, et pour les
  jours à venir). Aucune sélection n'est proposée, pour ne rien inventer.
- **Zeturf indisponible** : la course n'a pas pu être rapprochée de sa course Zeturf, ou la page n'a pas pu
  être lue. Les cotes PMU restent affichées, la sélection Zeturf n'est pas proposée.

## 7. Ce qu'il faut savoir avant de jouer

- Les cotes bougent jusqu'au départ. Un relevé a 30 à 60 secondes de retard sur Zeturf : vérifiez la cote
  affichée sur Zeturf avant de valider un pari.
- Le matin, tant que les cotes ne sont pas ouvertes, l'application ne propose rien. C'est normal.
- PMU et Zeturf ont des masses séparées : les cotes diffèrent souvent. Seule la cote Zeturf entre dans la
  règle.
- ZEshow (gagnant sur le 2e) et ZECouillon (gagnant sur le 4e) n'existent pas au PMU : ces cotes ne peuvent
  venir que de Zeturf.
- Une cote basse n'est pas une prédiction. L'application applique votre règle, elle ne garantit aucun gain.

## 8. La fenêtre Paramètres

Le bouton **Paramètres**, à côté de « Rafraîchir maintenant », ouvre une fenêtre avec deux réglages :

- **Quelles courses prendre** : « Courses françaises seulement » (par défaut) ou « Toutes les courses, étrangères
  comprises ».
- **Nombre minimum de partants** : de 6 à 24, 10 par défaut. En dessous de ce nombre, la course n'est pas
  retenue.

Le bouton **Enregistrer** applique les deux réglages tout de suite : les compteurs, la liste des hippodromes et
les courses affichées sont refaits avec les nouveaux réglages. Ils sont écrits dans `data/reglages.json`, à côté
du programme, donc ils restent en place au lancement suivant. **Annuler** ou la touche Échap referme sans rien
changer.

La fenêtre rappelle la règle des chevaux, qui ne change pas avec ces réglages : 10 partants ou moins donnent 5
chevaux, 11 à 14 en donnent 6, 15 et plus en donnent 7. Le minimum de partants décide seulement si la course est
retenue.

## 9. Réglages d'affichage et d'exécution

Les deux thèmes sont aussi lisibles l'un que l'autre : fond clair avec texte presque noir, ou fond sombre avec
texte presque blanc, et des couleurs franches pour les cotes et les évolutions. La page déclare au navigateur
qu'elle gère elle-même les couleurs (`color-scheme: only light`), ce qui évite que Chrome ou Brave appliquent
leur mode sombre forcé et transforment le thème clair en gris foncé.

Dans le dossier, `server.js` accepte trois variables d'environnement :

- `PORT` : le port (8099 par défaut).
- `REFRESH_MS` : l'intervalle de relevé en millisecondes (45000 par défaut). Ne pas descendre sous 30000 :
  les pages Zeturf sont mises en cache 30 secondes, et une cadence trop rapide ne sert à rien.
- `CONCURRENCE` : le nombre de requêtes simultanées (4 par défaut, ramené à 3 sur une journée passée).
- `JOURS_PASSES` : le nombre de jours passés proposés dans le sélecteur (14 par défaut).

Exemple : `PORT=8100 REFRESH_MS=60000 node server.js`.

## 10. En cas de problème

- **Page blanche** : vérifier que le terminal affiche « Hippisme en ecoute sur http://localhost:8099 ».
- **« Zeturf indisponible » sur toutes les courses** : la page Zeturf a peut-être changé de structure, ou le
  réseau bloque l'accès. Les cotes PMU continuent de fonctionner.
- **Aucune course affichée** : essayez le filtre « Toutes les courses éligibles ». En fin de journée, ou le
  matin avant l'ouverture des cotes, il peut n'y avoir aucune course à proposer. Vérifiez aussi les Paramètres :
  un minimum de partants trop haut écarte presque tout.
- Le détail technique et les sources sont dans `README.md`.

## 10. La page Analyse du journal

Le bouton **Analyse**, dans la barre des filtres, ouvre un panneau qui résume ce que le journal a mesuré. Deux
portées : **La journée** affichée, et **Tout le journal**, c'est-à-dire tout ce que l'application a enregistré
depuis qu'elle tourne.

Quatre classements, plus une liste :

- les hippodromes, classés par rendement ;
- le nombre de partants, par tranche (10 ou moins, 11 à 14, 15 à 16, 17 et plus) ;
- la tranche de cote du favori ;
- la couleur de la pastille : combien de fois le couple est passé et ce que ça a rendu ;
- les courses qui ont payé plus que leur mise.

Chaque ligne donne son nombre de courses. En dessous de 20 courses, la ligne porte la mention « peu de courses »
et passe en gris : elle ne prouve rien. Un hippodrome vu huit fois ne se compare pas à un hippodrome vu cent fois.

Le rendement s'entend toujours pour 100 € misés sur la sélection, avec les rapports réels du PMU. Le journal ne
contient que les jours où l'application a tourné : le classement s'affine avec le temps.
