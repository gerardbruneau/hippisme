# Installation sur le NAS Synology (Container Manager)

L'application tient dans un seul fichier, `hippisme.js` (la version mono-fichier produite par
`node build-single.js`). Il n'y a rien à compiler.

## Ce qu'il faut avoir

- Le fichier `hippisme.js` : il est à la racine du dossier Drive « Hippisme », et dans `dist/hippisme.js`
  du dépôt GitHub.
- Le `docker-compose.yml` fourni, ou simplement son contenu à coller dans l'éditeur de Container Manager.
- Container Manager installé sur le NAS (c'est déjà le cas).

## Les étapes

1. **Créer le dossier.** Dans File Station, ouvrir le dossier `docker` et créer un dossier `hippisme`.
2. **Déposer le fichier** `hippisme.js` dans `docker/hippisme`, directement dans ce dossier, sans sous-dossier.
   Le glisser-déposer d'un dossier ne fonctionne pas dans File Station : utiliser « Charger ».
3. **Créer le projet.** Ouvrir Container Manager, colonne de gauche **Projet**, puis **Créer**.
   - Nom du projet : `hippisme`
   - Chemin : `/docker/hippisme`
   - Source : **Créer un docker-compose.yml**, puis coller le contenu du fichier `docker-compose.yml`
     (si un projet du même nom a déjà échoué, le supprimer d'abord : cocher la ligne, bouton **Supprimer**)
   - **Suivant**, puis **Terminé**. L'image `node:20-alpine` se télécharge et le conteneur démarre seul.
4. **Vérifier.** Colonne de gauche **Conteneur** : la ligne `hippisme` doit être en état « En cours d'exécution »
   avec le port 38501. Dans **Détails > Journal**, la dernière ligne doit afficher
   `Hippisme en ecoute sur http://localhost:38501`.
5. **Ouvrir l'application.** Depuis un appareil connecté au Tailscale :
   **http://100.118.201.101:38501**

## Ports et réseau

L'application utilise `network_mode: host` : Docker ne crée aucun réseau, et l'application écoute directement
sur le port `38501` du NAS (variable `PORT`). C'est le réglage le plus robuste sur un NAS qui héberge déjà
plusieurs projets, où les pools d'adresses Docker par défaut sont souvent épuisés.

S'il n'y a pas de `ports:` dans le fichier, c'est voulu : avec `network_mode: host`, cette section entre en
conflit.

Le dossier du projet est monté en entier (`./` vers `/app`) plutôt que le fichier seul : monter un fichier sur une
destination absente de l'image fait créer un dossier par Docker, et le démarrage suivant échoue en erreur OCI.
L'historique des cotes s'écrit alors dans `data/`, dans le dossier du projet, visible dans File Station.

Si le journal affiche `EADDRINUSE`, le port est déjà pris : remplacer `PORT=38501` par `PORT=38502`, puis
projet `hippisme`, **Action > Redémarrer**, et ouvrir le port 38502. Ne pas toucher aux autres projets : Mes Tickets utilise 38417, PlexScope 8097 et 18098.

## Mise à jour

Remplacer le fichier `docker/hippisme/hippisme.js` par la nouvelle version, puis dans Container Manager, projet `hippisme`, **Action > Redémarrer**. Le dossier `data` (historique des cotes) n'est jamais à remplacer.

## Désinstallation

Container Manager > Projet `hippisme` > Arrêter, puis Supprimer. Le dossier `docker/hippisme` peut ensuite être effacé.

## Rappel

L'application a besoin d'accéder à internet pour lire les cotes du PMU et de Zeturf. Le NAS doit donc avoir une sortie internet, ce qui est le cas.
