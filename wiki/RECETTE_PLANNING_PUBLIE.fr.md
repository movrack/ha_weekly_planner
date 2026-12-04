Français

# Le thermostat du bureau, lu par Intelligent Heating Pilot

Testée avec la version 0.31.0. <!-- VERSION : numéro à confirmer à la publication -->

**À quoi ça sert :** le bureau est à 21 °C de 8 h à 17 h en semaine. Intelligent Heating Pilot (IHP) calcule à quelle
heure il faut commencer à chauffer pour que la pièce soit à 21 °C à 8 h ; il lit pour cela un planning Home
Assistant. Weekly Planner publie ce planning et reste celui qui commande : il envoie les 21 °C à 8 h, le réglage de
fin à 17 h, et le réglage du reste du temps. IHP ne fait que l’avance.

## Ce qu’il faut

- Le programme **Thermostat bureau** avec son thermostat (`climate.bureau`), un réglage **Confort** (21 °C) de 8:00 à
  17:00 du lundi au vendredi, et un **Le reste du temps** **Éco** (17 °C). Le nom est **à adapter**.
- Intelligent Heating Pilot installé, avec le thermostat du bureau.
- Home Assistant qui charge le dossier `packages` : `packages: !include_dir_named packages` sous `homeassistant:`.
  Sinon, Réparations affiche la ligne à ajouter (Weekly Planner ne modifie jamais `configuration.yaml`).

## Étapes

1. Dans le panneau **Weekly Planner**, ouvrir **Thermostat bureau**, onglet **Appareils**.
2. Sous le thermostat, rubrique **Partage avec d’autres intégrations**, activer **Partager les horaires de cet appareil**. L’entité `schedule.weekly_climate_bureau` apparaît (quelques
   secondes) avec la mention **Publié**.
3. Laisser **Partager aussi le reste du temps** désactivé : l’Éco ne cache pas le Confort, et IHP peut faire de
   l’anticipation pour les 21 °C de 8 h.
4. Dans IHP, choisir `schedule.weekly_climate_bureau` comme planning du thermostat du bureau.

## Résultat

Le matin, IHP commence à chauffer avant 8 h selon l’inertie de la pièce. À 8 h, Weekly Planner envoie quand même
les 21 °C ; à 17 h, il applique la fin de l’horaire et le reste du temps (17 °C). Si vous changez l’horaire dans
Weekly Planner, le planning publié suit et IHP recalcule.

## À savoir

- Home Assistant montre ce planning **en lecture seule** : changez les horaires dans Weekly Planner, pas dans les
  **Entrées** de Home Assistant.
- Si IHP s’arrête, Weekly Planner continue d’appliquer le planning : IHP ne reprend pas la main et Weekly Planner
  n’attend pas IHP.
- Si Weekly Planner s’arrête brusquement (panne), le dernier planning publié reste lu par IHP, qui peut continuer à
  chauffer sans qu’aucune fin ne soit appliquée. Un arrêt normal de l’intégration vide le planning publié.
- Avec **Partager aussi le reste du temps** activé, l’Éco est lu comme prochain horaire : IHP n’anticipe alors le
  Confort qu’une fois l’Éco commencé. À n’activer que pour un lecteur qui veut tous les horaires.
- Désactiver la publication, ou retirer l’appareil du programme, supprime le planning publié.
- Ici, c’est IHP qui chauffe en avance. Ne choisissez donc pas en plus une anticipation dans Weekly Planner pour
  ce thermostat (voir [Chauffer à l’avance](RECETTE_ANTICIPATION_CHAUFFAGE.fr.md)) : un seul des deux doit chauffer
  en avance.

---

[← Toutes les recettes](RECETTES.fr.md)
