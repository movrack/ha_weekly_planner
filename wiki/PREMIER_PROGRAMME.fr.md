Français

# Premier programme

Testée avec la version 0.31.0. <!-- VERSION : numéro à confirmer à la publication -->

Pour suivre cette page, Weekly Planner est installé, l’entrée **Weekly Planner** est dans la barre latérale et
sa carte est sur un tableau de bord ([Installer et mettre à jour](INSTALLER_METTRE_A_JOUR.fr.md)). Par défaut,
tous les utilisateurs de Home Assistant peuvent créer et modifier des programmes ; si **Seuls les
administrateurs peuvent modifier les programmes** est coché dans les réglages de l’intégration, les autres voient
**Lecture seule**.

L’exemple : le chauffage du salon est à **Confort = 20 °C** tous les jours de 6 h 30 à 8 h 30. Vous pouvez
prendre un autre appareil : volet, lumière, prise…

## 1. Créer le programme dans le panneau

1. Ouvrir **Weekly Planner** dans la barre latérale. Le panneau s’appelle **Programmes**.
2. Sous **Actions**, toucher **Nouveau programme**. La **Fiche du programme** s’ouvre.
3. Saisir le **Nom**, par exemple « Chauffage du salon ».
4. Sous **Appareils**, toucher **Ajouter un appareil** et **Choisir un appareil**. On peut en ajouter d’autres.
5. Pour chaque appareil, cocher les **Actions proposées** utiles : ce sont les commandes que Home Assistant
   lui connaît. Pour un chauffage, cocher celle qui règle la température.
6. Toucher **Créer le programme**. Il est enregistré tout de suite, pour toutes les cartes qui le montrent.

Le panneau revient à la **Liste des programmes** et dit : « Chauffage du salon » enregistré.

<a href="images/guide/s37-create-actions.png"><img src="images/guide/s37-create-actions.png" width="320" alt="La Fiche d’un nouveau programme remplie : nom, thermostat, action de température cochée, bouton Créer le programme." /></a>

<a href="images/guide/prog-panneau-liste.png"><img src="images/guide/prog-panneau-liste.png" width="320" alt="Le panneau après la création : le message d’enregistrement et Chauffage du salon dans la Liste des programmes." /></a>

## 2. Régler les horaires sur la carte

Les horaires se règlent depuis la carte du tableau de bord (ou depuis **Aperçu** dans le panneau, qui montre la
même carte).

1. Sur la carte, sous l’appareil, toucher **Ajouter un horaire**. La fenêtre des horaires s’ouvre sur la section
   **Réglages**, prête à créer un réglage. (Plus tard, le bouton **Modifier**, un calendrier avec un crayon,
   rouvre cette fenêtre.)
2. Sous **Nom**, saisir **Confort**. Choisir une **Couleur du réglage**. Sous **Que doit faire ce réglage ?**,
   choisir de régler la température, saisir **20**, puis toucher **Enregistrer**.
3. Ouvrir la section **Horaires** et toucher **Ajouter un horaire**.
4. Sous **Jours**, choisir **Tous les jours**.
5. Sous **Début**, saisir **06:30**. Sous **Durée**, choisir **Jusqu’à une heure**, puis saisir **08:30** sous
   **Fin**.
6. Sous **Réglage**, choisir **Confort**.
7. Toucher **Enregistrer** sous l’horaire.

La carte montre maintenant une barre colorée de 6 h 30 à 8 h 30. Le bouton **Semaine** montre chaque jour.

<a href="images/guide/prog-carte-ajouter-horaire.png"><img src="images/guide/prog-carte-ajouter-horaire.png" width="320" alt="La carte avec le programme sans horaire et le bouton Ajouter un horaire." /></a>

<a href="images/guide/prog-reglage-nouveau.png"><img src="images/guide/prog-reglage-nouveau.png" width="320" alt="Le formulaire du nouveau réglage Confort rempli avec 20, avant Enregistrer." /></a>

<a href="images/guide/prog-premier-horaire.png"><img src="images/guide/prog-premier-horaire.png" width="320" alt="Le formulaire du premier horaire : tous les jours, de 06:30 à 08:30, réglage Confort." /></a>

<a href="images/guide/s05-week-expanded.png"><img src="images/guide/s05-week-expanded.png" width="320" alt="La carte avec la semaine ouverte : la barre Confort chaque jour." /></a>

## Et ensuite

- Un réglage pour le reste de la journée, d’autres horaires : [Régler le matin et le soir](GUIDE_MATIN_ET_SOIR.fr.md).
  Des copies sur d’autres jours : [Modifier ou copier un horaire](GUIDE_MODIFIER_COPIER.fr.md). Tout le reste :
  [Guide : je veux…](GUIDE.fr.md).
- Un exemple complet à recopier : [Recettes](RECETTES.fr.md).
- Si une liste d’actions est vide, ou si une action manque : voir **Appareils → Actions proposées** dans la
  **Fiche du programme**, ouverte depuis la **Liste des programmes** du panneau.

[Accueil](ACCUEIL.fr.md)
