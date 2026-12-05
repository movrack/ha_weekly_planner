Français

# Les conditions

Testée avec la version 0.31.0. <!-- VERSION : numéro à confirmer à la publication -->

**À quoi ça sert :** un horaire ne part que si une règle est vraie à son début. Exemples : arroser seulement s’il n’a
pas plu, préchauffer la voiture seulement s’il fait froid, chauffer plus fort seulement les jours de télétravail.

## Ce qu’il faut

- Être **administrateur** de Home Assistant : seuls les administrateurs écrivent des conditions. Les autres les voient,
  mais le bouton **Modifier les conditions** est grisé avec la raison **Réservé aux administrateurs.**
- Une entité qui dit la vérité du moment : un capteur, un interrupteur, une entrée, l’heure, le soleil…

## Poser une condition

Une condition se pose sur un **programme** (elle vaut pour tous ses horaires) et/ou sur un **horaire**. Un horaire
part quand les conditions de son programme **et** les siennes sont vraies.

1. Pour tout le programme : dans le panneau **Weekly Planner**, ouvrir le programme, onglet **Général**, rubrique
   **Conditions du programme**. Pour un seul horaire : dans le formulaire de l’horaire, rubrique **Conditions de cet
   horaire**.
2. Toucher **Modifier les conditions**. L’éditeur de conditions de Home Assistant s’ouvre dans une fenêtre : c’est le
   même que celui des automatisations (ses mots peuvent varier un peu selon la version de Home Assistant). Ajouter une
   condition de type **État**, **État numérique**, **Modèle**, **Heure**, **Soleil**, **Zone**, ou un groupe
   **Et** / **Ou** / **Non**. **État** et **État numérique** se trouvent sous **Par type** → **Entité**.
3. Toucher **Appliquer**, puis **Enregistrer** le programme ou l’horaire.

Sous le bouton, **une phrase par condition** dit ce qui est vérifié (par exemple « sensor.pluviometre_24h est
inférieur à 2 »). Sans condition, la mention est **Aucune condition : toujours appliqué.** Une condition d’appareil
s’affiche **Condition d’appareil**, un type sans phrase **Condition personnalisée**.

Une liste compte au plus 10 conditions et 3 niveaux de **Et** / **Ou** / **Non**. Le type « déclencheur » n’est pas
accepté.

## Quand la condition est lue

**Une seule fois, au début réel de l’horaire** : à son heure, ou plus tôt quand l’anticipation du chauffage le fait
partir avant.

- **Vraie** : l’horaire part et va jusqu’à sa fin, même si la condition devient fausse en route.
- **Fausse** : l’horaire est **sauté pour ce jour-là**. Weekly Planner n’envoie ni son début ni sa fin, même si la
  condition devient vraie ensuite. Il est sauté jusqu’à sa fin, même s’il passe minuit.
- Cette décision est gardée : elle ne change pas après un redémarrage, une modification de l’horaire, la fin des
  vacances ou un changement de mode. Un horaire sauté ne repart pas le même jour, même si vous corrigez sa condition.
- Après un redémarrage de Home Assistant, la première lecture attend que les appareils cités soient disponibles et
  que leur durée `for:` soit écoulée, 10 minutes au plus.
- Pendant une pause, des vacances ou quand le programme est éteint, aucune décision n’est prise.

Une condition fausse ne fait rien perdre aux autres : le programme ne commande pas à ce moment-là, et un autre
programme ou **Le reste du temps** peut s’appliquer ([Les priorités](PRIORITES.fr.md)).

## Comme dans Home Assistant

- **Appareil indisponible ou inconnu** : la condition est **fausse**. Exception de Home Assistant : une condition
  « n’est pas » (**Non** autour d’un **État**) est alors vraie.
- **Appareil supprimé** : la liste est **invalide**. L’horaire est sauté (« Condition invalide ») et un avis apparaît
  dans **Réparations** ([Messages et réparations](ANNEXE_MESSAGES.fr.md#réparations)). Pour corriger : ouvrir le
  programme ou l’horaire, puis changer ou supprimer la condition.
- **Durée** : « depuis au moins 10 minutes » s’écrit dans la condition elle-même (l’option de durée d’une condition
  **État**). Weekly Planner n’attend rien de plus et ne garde aucune valeur de condition.
- Un modèle, l’heure et le soleil sont lus au début de l’horaire, comme les autres.

## Le feu sur les barres

Chaque horaire à condition porte un rond avec un signe :

| Feu | Sens |
|---|---|
| ✓ | **Démarrera** (selon l’état actuel ; les conditions d’heure et de soleil sont lues au début) ou **Démarré**. |
| ✗ | **Condition fausse maintenant**, **Sauté aujourd’hui** ou **Condition invalide**. |

Un horaire sauté reste sur la barre, **grisé**. La bulle (et la lecture vocale) dit pourquoi, par exemple « La
condition 1 (état, sensor.pluviometre_24h) est fausse ». Ce n’est pas le saut manuel
([Pause, saut et suspension](GUIDE_PAUSE_SAUT.fr.md)) : la raison et le feu sont différents.

## Limites

- Les appareils cités **dans un modèle**, ou visés par zone, étiquette ou appareil, ne sont pas suivis en direct :
  le feu est rafraîchi chaque minute. La condition elle-même est toujours lue au début de l’horaire.
- Le feu d’un horaire à venir dit ce qui est vrai maintenant ; la décision se prend à son début.

## Conditions converties automatiquement

Les conditions réglées avant l’arrivée du format de Home Assistant sont converties toutes seules, avec une
sauvegarde du fichier de Weekly Planner. Un avis unique dans **Réparations** liste les programmes concernés
([Messages et réparations](ANNEXE_MESSAGES.fr.md#réparations)) :

| Condition réglée | Devient |
|---|---|
| **est** (sans attribut) | **État**, avec la même attente en durée |
| **n’est pas** | **Non** autour d’un **État** : vraie quand l’appareil est indisponible |
| **est inférieur à** / **est supérieur à** | **État numérique**, en dessous / au-dessus |
| avec un attribut | **État** ou **État numérique** sur cet attribut, sans durée |
| impossible à convertir | gardée telle quelle ; son horaire est sauté (« Condition invalide ») tant que vous ne l’avez pas corrigée |

Les réglages de l’intégration n’ont pas d’attente avant d’agir : la durée se règle dans la condition.

[← Guide](GUIDE.fr.md) · [Accueil](ACCUEIL.fr.md)
