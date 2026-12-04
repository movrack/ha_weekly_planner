Français

# Modifier en YAML

Testée avec la version 0.31.0. <!-- VERSION : numéro à confirmer à la publication -->

**À quoi ça sert :** voir ou changer en texte un réglage, un horaire, un jour, un mode ou tout un programme, comme on
le fait pour une automatisation de Home Assistant. Pratique pour copier un programme, le relire d’un coup d’œil ou
faire un grand changement en une fois. Le formulaire reste le moyen le plus simple : le texte est facultatif.

## Ce qu’il faut

- Pour **lire et copier** le texte : rien de plus. Une personne qui n’est pas gestionnaire voit le texte, sans pouvoir
  l’enregistrer ; le bouton **Enregistrer** reste grisé avec la raison « Réservé aux gestionnaires ».
- Pour **enregistrer** : être gestionnaire (administrateur, ou tout le monde si l’option « réservé aux administrateurs »
  est éteinte). Seul un administrateur peut ajouter ou modifier des conditions.

## Où le trouver

Le bouton **⋮** (trois points) ouvre un petit menu avec **Modifier en YAML**. Sous ces mots, le menu dit de quoi il
s’agit (un jour, un horaire, un réglage, un programme).

| Je veux le texte… | Où |
|---|---|
| d’un programme entier (tous les appareils, tous les modes) | panneau **Programmes**, ouvrez le programme, **⋮** en haut de la fiche |
| d’un mode (toute la semaine et le jour férié) | fenêtre des horaires, **⋮** à côté de **Horaires** |
| d’un jour | fenêtre des horaires, choisissez un jour, **⋮** à côté du nom du jour |
| d’un horaire | ouvrez l’horaire, **⋮** à côté de son titre |
| d’un horaire du jour férié | section **Jour férié**, ouvrez l’horaire, **⋮** à côté de son titre |
| d’un réglage | partie **Réglages**, choisissez le réglage, **⋮** sur sa fiche |

**Modifier dans l’éditeur visuel**, dans le même menu, revient au formulaire avec ce que vous avez écrit (rien n’est
encore enregistré).

## Pas à pas

1. Ouvrez le menu **⋮**, puis **Modifier en YAML**.
2. Changez le texte. Si quelque chose ne va pas, un message dit quoi et où (« Emplacement : Lundi, horaire de 8 h,
   label »), une fois la frappe arrêtée.
3. Appuyez sur **Enregistrer**. Si le texte retire des horaires, un appareil ou un jour férié, la carte demande
   d’abord, avec les nombres.

Au clavier : **Échap** puis **Tab** pour sortir du texte. **Copier dans le presse-papiers** copie tout le texte.

## Bon à savoir

- Les horaires d’un jour ou d’un mode montrent leur `id:`. Gardez-le : il dit que c’est le même horaire. Sans `id:`,
  c’est un nouvel horaire.
- Mettez les heures entre guillemets : `time: "07:00"`. De même pour une couleur (`"#ff0000"`) et les mots `on`/`off`.
- Dans la vue d’**un** appareil, un nouvel horaire écrit sans ligne `entities` est pour cet appareil seulement. Un
  horaire déjà là, montré sans `entities`, vaut pour **tous** les appareils : retirer cette ligne d’un horaire qui en
  avait une le donne à tous.
- Toujours dans la vue d’un appareil, la carte refuse de retirer le jour férié, ou de faire suivre un autre mode, si
  d’autres appareils ont des horaires qui seraient perdus. Faites-le dans le texte du programme entier (panneau
  **Programmes**), qui montre tous les appareils.
- Si quelqu’un a changé la même chose entre-temps, rien n’est enregistré : votre texte reste à l’écran, avec un
  message. Annulez, puis rouvrez pour voir la nouvelle version. Les formulaires font de même : ils ne remplacent
  jamais ce que vous avez saisi.
- Un texte long : la raison exacte d’un refus est aussi écrite dans la barre d’**Enregistrer**, en bas.
- Quitter avec un texte changé (Annuler, un autre horaire, Fermer, Retour) demande d’abord si vous voulez abandonner
  vos changements.
- Texte inchangé : **Enregistrer** n’envoie rien.

## Si ça ne marche pas

| Ce que je vois | Ce que je fais |
|---|---|
| « L’éditeur YAML n’est pas disponible. » | Rechargez la page ; l’éditeur vient de Home Assistant. |
| **Enregistrer** grisé, « Corrigez d’abord le texte. » | Lisez le message rouge au-dessus et corrigez la ligne citée. |
| « Réservé aux gestionnaires » | Demandez à un gestionnaire ; vous pouvez copier le texte. |
| « Seul un administrateur peut ajouter ou modifier des conditions. » | Laissez les conditions comme elles étaient, ou demandez à un administrateur. |

Voir aussi : [Modifier ou copier un horaire](GUIDE_MODIFIER_COPIER.fr.md), [Les jours fériés](GUIDE_JOUR_FERIE.fr.md),
[Configuration](CONFIGURATION.fr.md) (le fichier YAML de tous les programmes).

[Accueil](ACCUEIL.fr.md) · [Guide : je veux…](GUIDE.fr.md)
