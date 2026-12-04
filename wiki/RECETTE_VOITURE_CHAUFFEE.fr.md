Français

# Voiture préchauffée le samedi avant le club

Testée avec la version 0.31.0. <!-- VERSION : numéro à confirmer à la publication -->

**À quoi ça sert :** lancer le préchauffage de la voiture le samedi à 10 h 30, une demi-heure avant de partir au club
avec les enfants, seulement s’il fait moins de 10 °C dehors, et l’arrêter à 11 h si on ne prend pas la voiture.

| Quand ? | Voiture |
|---|---|
| Le samedi à 10 h 30, s’il fait moins de 10 °C dehors | Préchauffage lancé |
| Le samedi à 11 h | Préchauffage arrêté |

## Ce qu’il faut

> **Note :** dépend du modèle et de la marque de voiture. Les boutons disponibles et leur nom changent de l’une à
> l’autre.

- Deux boutons de la voiture, des entités `button` : l’un lance le préchauffage (`button.bmw_start_climatization`
  dans l’exemple), l’autre l’arrête (`button.bmw_stop_climatization`), chacun avec son action **Appuyer sur le bouton** cochée
  sous **Actions proposées** ([Premier programme](PREMIER_PROGRAMME.fr.md)). Un programme commande un seul appareil
  de ce type : il y a donc **deux programmes**, un pour lancer, un pour arrêter.
- Chaque bouton **déjà utilisé au moins une fois** : un bouton jamais utilisé reste à l’état « Inconnu », et Weekly
  Planner ne l’actionne pas. Avant le premier samedi, appuyer une fois à la main sur chacun dans Home Assistant.
- Un capteur de température extérieure (`sensor.temperature_exterieure` dans l’exemple, **à adapter**).
- Un réglage **Appuyer** dans chaque programme (l’action qui appuie sur le bouton).

## Étapes

1. Dans le panneau **Weekly Planner**, **Nouveau programme** : « Voiture : lancer », avec le bouton de départ.
   Créer le programme.
2. Sur la carte, **Modifier** à droite du bouton, ouvrir **Réglages**, puis **Nouveau réglage** : **Appuyer**.
3. Ouvrir **Horaires**, **Ajouter un horaire** : sous **Jours**, toucher samedi. **Début** 10:30, **Durée** **À cette
   heure seulement**, **Réglage** **Appuyer**, **Enregistrer**.
4. Dans la **Liste des programmes**, ouvrir « Voiture : lancer », onglet **Général**. Sous **Conditions du
   programme**, toucher **Modifier les conditions**, puis **Ajouter une condition** → **Par type** → **Entité** →
   **État numérique** : `sensor.temperature_exterieure`, **En dessous de** `10`. Toucher **Appliquer**, puis
   **Enregistrer**.
5. Recommencer les étapes 1 à 3 pour « Voiture : arrêter », avec le bouton d’arrêt, à 11:00, **sans condition** :
   l’arrêt est envoyé même s’il fait plus de 10 °C.

## Résultat

Chaque samedi à 10 h 30, s’il fait moins de 10 °C dehors, Weekly Planner appuie sur le bouton de départ et la voiture
préchauffe. À 11 h, il appuie sur le bouton d’arrêt : si vous n’avez pas pris la voiture, elle s’arrête. Un autre
jour, il ne se passe rien.

## À savoir

- La condition est lue **une seule fois**, à 10 h 30 : une fois le préchauffage lancé, un changement de température ne
  l’arrête pas. C’est l’arrêt de 11 h qui le fait.
- Si le capteur de température est indisponible à 10 h 30, la condition est fausse : le préchauffage est sauté ce
  samedi-là ([Les conditions](GUIDE_CONDITIONS.fr.md)).
- Un samedi sans club : le samedi matin, avant 10 h 30, mettre les deux programmes en pause pour 1 jour
  ([Pause, saut et suspension](GUIDE_PAUSE_SAUT.fr.md#mettre-un-programme-en-pause)).
- Pour partir à une autre heure, changer le **Début** des deux horaires.

---

[← Toutes les recettes](RECETTES.fr.md)
