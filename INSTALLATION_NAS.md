# Installation sur le NAS Synology (Container Manager)

L'application tient dans un seul fichier, `dist/hippisme.js`. Il n'y a rien à compiler.

## Ce qu'il faut avoir

- Le fichier `dist/hippisme.js` (dans le dossier `hippisme` livré, ou dans le dépôt GitHub).
- Le fichier `docker-compose.yml`.
- Container Manager installé sur le NAS (c'est déjà le cas).

## Les étapes

1. **Créer le dossier.** Dans File Station, ouvrir le dossier `docker` et créer un dossier `hippisme`.
2. **Déposer les deux fichiers** dans `docker/hippisme` :
   - `dist/hippisme.js`
   - `docker-compose.yml`
   Le glisser-déposer d'un dossier ne fonctionne pas dans File Station : envoyer les fichiers un par un avec « Charger ».
3. **Créer le projet.** Ouvrir Container Manager, onglet **Projet**, puis **Créer**.
   - Nom du projet : `hippisme`
   - Chemin : `/docker/hippisme`
   - Source : **Utiliser un docker-compose.yml existant**
   - Suivant, puis **Terminé**. Le conteneur se construit et démarre seul.
4. **Vérifier.** Dans Container Manager, le conteneur `hippisme` doit être en état « En cours d'exécution ». Les journaux doivent afficher `Hippisme en ecoute sur http://localhost:8099`.
5. **Ouvrir l'application.** Depuis un appareil connecté au Tailscale :
   **http://100.118.201.101:38501**

## Ports

Le port sur le NAS est `38501`. S'il est déjà pris, changer la ligne `ports` du `docker-compose.yml`, par exemple `"38502:8099"`, puis recréer le projet. Ne pas toucher aux autres projets : Mes Tickets utilise 38417, PlexScope 8097 et 18098.

## Mise à jour

Remplacer le fichier `docker/hippisme/dist/hippisme.js` par la nouvelle version, puis dans Container Manager, projet `hippisme`, **Action > Redémarrer**. Le dossier `data` (historique des cotes) n'est jamais à remplacer.

## Désinstallation

Container Manager > Projet `hippisme` > Arrêter, puis Supprimer. Le dossier `docker/hippisme` peut ensuite être effacé.

## Rappel

L'application a besoin d'accéder à internet pour lire les cotes du PMU et de Zeturf. Le NAS doit donc avoir une sortie internet, ce qui est le cas.
