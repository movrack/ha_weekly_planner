Français

# Anticipation du chauffage pour être à 19 °C à l’heure

Testée avec la version 0.31.0. <!-- VERSION : numéro à confirmer à la publication -->

**À quoi ça sert :** le bureau doit être à 19 °C à 8 h 45, mais une pièce froide met parfois plus d’une heure à
chauffer. Weekly Planner envoie le réglage **plus tôt**, juste le temps qu’il faut, calculé par l’intégration
*Intelligent Heating Pilot* (IHP). Weekly Planner reste le seul à commander le thermostat.

| Quand ? | Thermostat du bureau |
|---|---|
| Lundi à 8 h 45, pièce déjà chaude | Comfort 19 °C à 8 h 45 |
| Lundi à 8 h 45, pièce froide | Comfort 19 °C dès 7 h 45 au plus tôt |

## Ce qu’il faut

- Un thermostat `climate` (dans l’exemple `climate.thermostat_bureau`) qui a déjà un programme Weekly Planner.
- L’intégration **Intelligent Heating Pilot** (IHP), installée, avec **un appareil par thermostat**. À la création de
  l’appareil, ne choisissez **aucun planificateur** et aucune source de réveil : c’est Weekly Planner qui commande, IHP
  ne fait que calculer.
- Rien d’autre : l’anticipation est **désactivée** tant qu’on ne l’a pas activée, vos horaires ne changent pas.

## Étapes

1. Dans le panneau **Weekly Planner**, ouvrir la **Liste des programmes**, passer à **Aperçu**, puis déplier
   **Anticipation du chauffage**.
2. Activer **Anticiper le chauffage**. Laisser **Anticipation maximale** à **1 h 00** (le réglage n’est jamais envoyé
   plus tôt que cette durée), et vérifier sous **Appareil IHP de chaque thermostat** qu’IHP a trouvé le bon. Si un thermostat est
   rattaché au mauvais appareil, choisir le bon dans sa liste.

<a href="images/guide/recette-anticipation-reglage.png"><img src="images/guide/recette-anticipation-reglage.png" width="320" alt="Le bloc Anticipation du chauffage : la case, l’anticipation maximale et l’appareil IHP de chaque thermostat." /></a>

3. C’est tout pour tous les programmes de thermostat : ils suivent ce réglage général. Pour une pièce en particulier,
   ouvrir le programme, onglet **Général**, champ **Anticipation du chauffage** : **Hérité de Weekly Planner (…)**,
   **Automatique (IHP)**, **Anticipation fixe** (par exemple **0 h 30**, sans calcul) ou **Désactivée**. Un horaire peut
   aussi avoir son propre choix.

<a href="images/guide/recette-anticipation-programme.png"><img src="images/guide/recette-anticipation-programme.png" width="320" alt="L’onglet Général d’un programme avec le choix Anticipation du chauffage et la durée." /></a>

## Résultat

Avant chaque horaire d’un thermostat, Weekly Planner demande à IHP à quelle heure démarrer pour atteindre la
température de l’horaire (Comfort 19 °C ici), puis envoie le réglage à ce moment-là. Sur la carte, la barre du jour
montre un **dégradé** entre le démarrage anticipé et l’heure normale ; une légende dessous le rappelle
(**Dégradé plein : anticipation du chauffage** ; **Dégradé pâle en pointillés : estimation, pas encore confirmée**, tant qu’IHP n’a pas confirmé).

<a href="images/guide/recette-anticipation-points.png"><img src="images/guide/recette-anticipation-points.png" width="320" alt="La vue Comparer : un dégradé avant l’horaire du bureau (plein, puis pâle pour une estimation), un repère sur la ligne du salon et la légende sous les barres." /></a>

Dans l’horaire, **Anticipation aujourd’hui** donne la phrase du jour (« Aujourd’hui, le chauffage démarre à 7 h 45 pour
être prêt à 8 h 45. »), son état (**Prévu** ou **En cours**) et l’heure où le réglage a vraiment démarré.

<a href="images/guide/recette-anticipation-horaire.png"><img src="images/guide/recette-anticipation-horaire.png" width="320" alt="Le formulaire d’un horaire avec Anticipation aujourd’hui : l’heure de démarrage, l’état et la source." /></a>

## À savoir

- Pour un horaire répété sur plusieurs jours, **Anticipation aujourd’hui** peut manquer dans le formulaire : la barre
  du jour et le **Graphique du jour** montrent alors l’anticipation.
- Le **dégradé plein** n’apparaît que dans l’heure qui précède l’horaire (la durée de **Anticipation maximale**), et
  seulement si la pièce est plus froide que la température demandée. Pièce déjà chaude : pas d’avance, donc pas de dégradé, mais un **repère** arrondi au début de l’horaire (légende : **Petit repère arrondi : pas d’avance nécessaire (la pièce est déjà assez chaude)**) ; il est creux, en pointillés, quand c’est une estimation. Le graphique du jour montre le même repère, et le formulaire de l’horaire dit « Aucune avance nécessaire : la pièce est déjà assez chaude pour… ».
- Avant cela, les barres montrent un **dégradé pâle** en pointillés : une estimation d’IHP pour les 24 prochaines heures, recalculée
  toutes les 15 minutes. Elle n’envoie rien au thermostat et devient un dégradé plein à l’approche de l’horaire. Sans
  réponse d’IHP, il n’y a pas d’estimation.
- Au début, IHP ne connaît pas encore la vitesse de chauffe de la pièce : les premières prévisions sont prudentes.
  Elles s’affinent après quelques jours.
- Si IHP ne répond pas, l’**Anticipation de secours** (facultative) sert ; sans elle, le réglage part à l’heure normale.
- Un changement fait à la main (température, arrêt) pendant l’anticipation est respecté jusqu’à l’heure normale de
  l’horaire.
- Le **Graphique du jour** montre l’anticipation par une bande entre le démarrage anticipé et l’heure normale (pleine ;
  en pointillés pour une estimation). Sa ligne **Prévu** suit l’horaire normal ; le démarrage anticipé se voit aussi sur
  la ligne **Demandé à l’appareil**.
- Pour la désactiver partout : désactiver **Anticiper le chauffage**.

---

[← Toutes les recettes](RECETTES.fr.md)
