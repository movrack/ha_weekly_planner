# Weekly Planner

[English](https://github.com/movrack/ha_weekly_planner/blob/main/README.md) | Français

[![HACS Custom](https://img.shields.io/badge/HACS-Custom-orange.svg)](https://hacs.xyz)
[![Version](https://img.shields.io/github/v/release/movrack/ha_weekly_planner?label=version)](https://github.com/movrack/ha_weekly_planner/releases/latest)
[![Validation](https://github.com/movrack/ha_weekly_planner/actions/workflows/validate.yml/badge.svg?branch=main)](https://github.com/movrack/ha_weekly_planner/actions/workflows/validate.yml)
[![Licence : MIT](https://img.shields.io/badge/Licence-MIT-yellow.svg)](https://github.com/movrack/ha_weekly_planner/blob/main/LICENSE)

Un planificateur hebdomadaire pour Home Assistant, avec sa propre carte de tableau de bord. Donnez à
chaque appareil une semaine d’horaires (volets, chauffage, lumières, ou tout ce qu’une action ou une
scène Home Assistant peut commander) et voyez sur une seule carte ce qui est prévu et ce qui s’est passé.

![Vue d’ensemble de Weekly Planner](https://raw.githubusercontent.com/movrack/ha_weekly_planner/main/wiki/images/guide/s01-overview.png)
![Cadran de 24 heures d’un programme](https://raw.githubusercontent.com/movrack/ha_weekly_planner/main/wiki/images/guide/s03-radial.png)

Ce projet a été réalisé avec l’aide d’agents d’intelligence artificielle.

## Ce que ça fait

- **Une semaine par appareil** : des horaires avec un début, une fin facultative et les jours concernés.
- **Des réglages partagés** : un réglage se nomme une fois (« Confort », « Fermé ») avec son action ou sa
  scène Home Assistant, et sert dans tous les programmes.
- **Des conditions comme dans Home Assistant** : un programme et chaque horaire peuvent porter les mêmes conditions
  qu’une automatisation (état, nombre, modèle, heure, soleil…), lues une seule fois au début de l’horaire ; une
  condition fausse saute cet horaire pour la journée. Seuls les administrateurs les écrivent.
- **Le reste du temps** : un réglage par défaut facultatif pour chaque appareil, en dehors de ses horaires.
- **Soleil et délai aléatoire** : début ou fin au lever ou au coucher du soleil, avec un décalage, une
  heure au plus tôt et au plus tard, et un délai aléatoire facultatif.
- **Modes** : une semaine d’horaires par mode de la maison (Maison, Absent, Vacances…), lu sur une
  entité sélecteur que vous choisissez.
- **Jour férié** : une autre journée d’horaires un jour férié ou de congé, lu sur une entité que vous choisissez.
- **Une carte, six affichages** : barres, liste compacte (groupée par type, deux lignes par appareil), cadran 24 h,
  cadrans 12 h, horaires du jour ou comparateur de tous les appareils, un jour à la fois,
  avec un graphique du jour qui compare ce qui est prévu et l’historique enregistré.
- **Commandes de tous les jours** : sauter le prochain changement, mettre un programme en pause pour des
  heures ou des jours, suspendre tous les programmes, resynchroniser les appareils après une panne.
- **Configuration en texte** : un fichier YAML reflète les programmes et peut être modifié à la main.
- **Modifier en YAML** : chaque réglage, horaire, jour, mode et programme a un menu ⋮ avec l’éditeur YAML de Home
  Assistant, comme pour une automatisation ; une personne qui ne peut pas gérer lit et copie le texte.

## Cas d’usage

- **Volets** : ouvrir au lever du soleil mais pas avant 7 h, fermer au coucher du soleil.
- **Chauffage** : une température de confort le matin et le soir, plus basse le reste du temps, et une
  autre semaine quand la maison est en mode Absent.
- **Tout le reste** : lumières, interrupteurs, scènes, ou activer et désactiver une automatisation.

## Appareils compatibles

Il n’y a pas de catalogue de marques ou d’appareils. Weekly Planner fonctionne avec les entités Home
Assistant existantes : il lit dans Home Assistant les actions que chaque entité accepte, leurs champs
et les attributs de l’entité, et vous choisissez les actions qu’un programme peut utiliser. Les scènes
sont prises en charge aussi.

### Anticipation du chauffage (facultatif)

Weekly Planner peut envoyer un réglage de thermostat **plus tôt**, pour que la pièce soit à la bonne température à
l’heure prévue. Il fonctionne avec :

- **[Versatile Thermostat](https://github.com/jmcollin78/versatile_thermostat)** (testé avec la 10.6.6) : ses
  préréglages (Éco, Confort…) et leurs températures (`preset_temperatures`) servent à connaître la température visée.
- **[Intelligent Heating Pilot](https://github.com/RastaChaum/Intelligent-Heating-Pilot)** (IHP, testé avec la 0.8.0) :
  il **calcule** seulement l’heure de départ (il apprend la vitesse de chauffe de chaque pièce) ; Weekly Planner reste
  le seul à envoyer le réglage. Créez un appareil IHP par Versatile Thermostat, **sans planificateur qui commande le thermostat ni source de
  réveil** (un planning natif Home Assistant `schedule.*` convient si **Drive Native Schedules** reste désactivé : IHP
  ne fait alors que calculer et renseigner ses propres capteurs).

Sans IHP, une **anticipation fixe** (par exemple 30 minutes) marche avec n’importe quel thermostat `climate`. La
fonction est désactivée tant qu’on ne l’active pas dans le panneau (**Anticipation du chauffage**). Voir la recette
[Anticipation du chauffage](https://github.com/movrack/ha_weekly_planner/wiki/Recette-anticipation-chauffage).

## Prérequis

- Home Assistant **2026.10.0 ou ultérieur**.
- [HACS](https://hacs.xyz), ou un accès au dossier de configuration de Home Assistant pour une installation à la main.
- L’historique de Home Assistant (Recorder) pour la partie enregistrée du graphique. La planification fonctionne sans lui.

## Installation

### Avec HACS

[![Ouvrir votre Home Assistant et ce dépôt dans HACS.](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=movrack&repository=ha_weekly_planner&category=integration)

1. Utiliser le bouton ci-dessus, ou ajouter `https://github.com/movrack/ha_weekly_planner` dans HACS
   comme dépôt personnalisé de catégorie **Intégration**.
2. Installer **Weekly Planner**.
3. Redémarrer Home Assistant pour charger son code Python.

### À la main

1. Télécharger `weekly_planner.zip` depuis la [dernière version](https://github.com/movrack/ha_weekly_planner/releases/latest).
2. Le décompresser dans un nouveau dossier `custom_components/weekly_planner` de votre configuration
   Home Assistant (`manifest.json` directement dans ce dossier).
3. Redémarrer Home Assistant.

### Ajouter l’intégration

[![Ouvrir votre Home Assistant et commencer la configuration de Weekly Planner.](https://my.home-assistant.io/badges/config_flow_start.svg)](https://my.home-assistant.io/redirect/config_flow_start/?domain=weekly_planner)

Utiliser le bouton ci-dessus, ou ouvrir **Paramètres → Appareils et services → Ajouter une intégration →
Weekly Planner**. Rien n’est demandé à cette étape. Une seule entrée de l’intégration par installation de
Home Assistant ; elle contient tous les programmes. Ne pas en ajouter une autre pour créer un autre programme.

### Ajouter la carte

Ajouter une carte **Weekly Planner** à un tableau de bord. Aucun second dépôt de carte n’est
nécessaire : en mode Lovelace storage, l’intégration enregistre et met à jour son module JavaScript
toute seule ; en mode YAML, elle le charge par le mécanisme des modules JavaScript supplémentaires de
Home Assistant.

## Premier programme

1. Ouvrir **Weekly Planner** dans la barre latérale.
2. Choisir **Nouveau programme**.
3. Nommer le programme, ajouter ses appareils et choisir les actions proposées pour chaque appareil.
4. **Créer le programme** enregistre tout de suite, pour toutes les cartes qui montrent ce programme.
5. **Définir les horaires** ouvre les horaires du programme. Ajouter un horaire : les jours, les heures
   de début et de fin, puis le réglage.

Le [guide illustré](https://github.com/movrack/ha_weekly_planner/wiki/Guide-utilisateur) montre chaque
étape avec des captures d’écran.

## Configuration

### Options de l’intégration

**Paramètres → Appareils et services → Weekly Planner → Configurer** :

| Option | Défaut | Effet |
|---|---|---|
| Seuls les administrateurs peuvent modifier les programmes | non | Réserve aux administrateurs les modifications des programmes et des réglages. |
| Renvoyer le réglage en cours après un redémarrage ou un changement | oui | Valeur de départ de la case **Renvoyer le réglage en cours après un redémarrage ou un changement** pour chaque nouveau programme. |
| Afficher le lien Weekly Planner dans la barre latérale | oui | Éteint, le lien de la barre latérale disparaît ; le panneau reste ouvert depuis le menu des options. |
| Alerte si un appareil est indisponible depuis | 30 min | Délai avant la notification, de 1 à 1440 minutes. |
| Sélecteur de mode (facultatif) | aucun | Une entité `input_select` ou `select` dont l’état est le mode de la maison ; un mode par défaut est demandé ensuite. |
| Jour férié ou congé (facultatif) | aucun | Une entité `binary_sensor`, `input_boolean`, `switch` ou `calendar` qui dit si aujourd’hui est un jour férié. |
| Cette entité est allumée les jours travaillés, pas les jours fériés | non | À cocher seulement pour une entité allumée les jours travaillés, comme un capteur Workday. |

Le mode a priorité sur le jour férié, qui ne s’applique qu’au mode en cours. Les options proposent
aussi **Renvoyer l’état aux appareils** (administrateurs seulement) : la liste de ce qui serait envoyé
s’affiche, et rien n’est envoyé avant votre confirmation.
Détails : [permissions et options](https://github.com/movrack/ha_weekly_planner/blob/main/wiki/REFERENCE.fr.md#permissions-et-options),
[modes](https://github.com/movrack/ha_weekly_planner/blob/main/wiki/REFERENCE.fr.md#modes-et-sélecteur-de-mode),
[jour férié](https://github.com/movrack/ha_weekly_planner/blob/main/wiki/REFERENCE.fr.md#jour-férié).

### Options de la carte

Chaque option se règle dans l’éditeur visuel ou en YAML. Les principales :

| Option | Effet |
|---|---|
| `program` | Affiche un seul programme (son identifiant ou son nom). |
| `filter` | Sans `program` : garde les programmes selon `types`, `area` ou `programs`. Sans filtre, tous les programmes sont affichés. |
| `schedule_view` | `bars` (par défaut), `list`, `radial`, `radial_12h`, `times` ou `compare` (tous les appareils, un jour à la fois avec une rangée de puces de jours). |
| `sort`, `order` | Ordre de la liste : par `type` (par défaut), `area`, `name`, ou votre propre ordre. |
| `show_chart`, `chart_collapsed` | Bouton du graphique sous chaque appareil, et graphique fermé ou ouvert au départ. |
| `show_week_button` | Bouton Semaine sous chaque appareil (actif par défaut). |
| `show_group_labels` | Vue Comparaison triée par type ou par pièce : le nom du type au-dessus de chaque groupe (actif par défaut). |
| `show_schedule_list` | Liste des horaires d’aujourd’hui sous les barres ou les cadrans (désactivée par défaut). |
| `title` | Titre de la carte. |

Tableau complet et types YAML : [options de la carte](https://github.com/movrack/ha_weekly_planner/blob/main/wiki/REFERENCE.fr.md#configuration-de-la-carte).

### Vues de la carte

Choisissez l’apparence avec `schedule_view` :

| | |
|---|---|
| **Barres**<br>`bars`<br>![Barres](https://raw.githubusercontent.com/movrack/ha_weekly_planner/main/wiki/images/guide/s01-overview.png) | **Cadran 24 h**<br>`radial`<br>![Cadran 24 h](https://raw.githubusercontent.com/movrack/ha_weekly_planner/main/wiki/images/guide/s03-radial.png) |
| **Cadran 12 h**<br>`radial_12h`<br>![Cadran 12 h](https://raw.githubusercontent.com/movrack/ha_weekly_planner/main/wiki/images/guide/s03-radial-12h.png) | **Liste compacte**<br>`list`<br>![Liste compacte](https://raw.githubusercontent.com/movrack/ha_weekly_planner/main/wiki/images/guide/s04-compact-list.png) |
| **Horaires du jour**<br>`times`<br>![Horaires du jour](https://raw.githubusercontent.com/movrack/ha_weekly_planner/main/wiki/images/guide/s50-times.png) | **Comparateur**<br>`compare`<br>![Comparateur](https://raw.githubusercontent.com/movrack/ha_weekly_planner/main/wiki/images/guide/s52-compare.png) |

## Entités et actions

L’intégration crée un interrupteur global de suspension, et un interrupteur
par programme. Il n’y a pas de `select` de mode : le mode vient de votre sélecteur. Inspecter le registre réel : ne pas supposer
un identifiant anglais généré sur une autre installation.

| Entité | Comportement |
|---|---|
| Interrupteur de programme | Met le programme en marche ou en pause. Attributs : `program_id`, `no_schedule_for_mode`, `current_slots`, `next_change`, `skip_next`, `skip_next_targets`, `next_actions` et, selon le cas, `paused_until`, `verification` et `holiday` (le jour férié remplace le jour de la semaine : `{copy: 0..6}` ou `{own: true}`). Il n’y a pas d’attribut du mode actif : le mode se lit sur l’entité sélecteur. |
| Interrupteur global | Suspend tous les programmes et applique une fois le réglage « Le reste du temps » de chaque appareil. |

| Action | Champs | Qui peut l’appeler |
|---|---|---|
| `weekly_planner.apply_now` | `program_id` (obligatoire) ; renvoie `sent` et `skipped` (avec la raison) ; envoie aussi de nouveau le dernier horaire « À cette heure seulement » de moins de 24 h, sauf intervention d’une personne sur l’appareil depuis | Tout le monde ; administrateurs seulement si `admin_only` est actif |
| `weekly_planner.skip_next` | `program_id` (obligatoire), `cancel` (facultatif, `false` par défaut) | Comme `apply_now` |
| `weekly_planner.pause` | `program_id` (obligatoire), `days` et/ou `hours` (entiers, au moins un ; de 1 heure à 365 jours au total) | Comme `apply_now` |
| `weekly_planner.resume` | `program_id` (obligatoire) ; annule seulement une pause temporisée (un programme arrêté avec son interrupteur reste arrêté) | Comme `apply_now` |
| `weekly_planner.reload` | aucun | Administrateurs |

`program_id` est l’attribut `program_id` de l’interrupteur du programme.

```yaml
# Réappliquer l’action voulue maintenant
action: weekly_planner.apply_now
data:
  program_id: YOUR_PROGRAM_ID
```

```yaml
# Sauter le prochain changement une fois ; cancel: true annule le saut
action: weekly_planner.skip_next
data:
  program_id: YOUR_PROGRAM_ID
```

```yaml
# Mettre un programme en pause de 1 heure à 365 jours (`days`, `hours` ou les deux) ; il reprend tout seul (même après un redémarrage)
action: weekly_planner.pause
data:
  program_id: YOUR_PROGRAM_ID
  days: 7
```

```yaml
# Reprendre tout de suite un programme en pause
action: weekly_planner.resume
data:
  program_id: YOUR_PROGRAM_ID
```

```yaml
# Recharger l’intégration et enregistrer le bundle courant
action: weekly_planner.reload
```

Les interrupteurs de programme et l’interrupteur global utilisent `switch.turn_on` et `switch.turn_off`. Planifier
`automation.turn_on` active les déclencheurs d’une automatisation ; ce n’est pas
`automation.trigger`.

## Exemples

Un programme avec un cadran de 24 heures :

```yaml
type: custom:weekly-planner-card
program: YOUR_PROGRAM_ID
title: Salon
schedule_view: radial
```

La journée d’aujourd’hui en liste d’horaires :

```yaml
type: custom:weekly-planner-card
program: YOUR_PROGRAM_ID
schedule_view: times
```

Plusieurs programmes en liste compacte :

```yaml
type: custom:weekly-planner-card
title: Horaires
schedule_view: list
filter:
  types:
    - climate
    - cover
```

Passer la maison en mode Absent (utiliser votre sélecteur et le nom exact d’une option) :

```yaml
action: input_select.select_option
target:
  entity_id: input_select.house_mode
data:
  option: Absent
```

D’autres exemples : [recettes](https://github.com/movrack/ha_weekly_planner/wiki/Recettes)
et [actions des réglages](https://github.com/movrack/ha_weekly_planner/wiki/Actions-generiques).

## Partager les horaires avec d’autres intégrations

Pour un appareil, activez **Partager les horaires de cet appareil** (**Fiche du programme → Appareils**). Weekly Planner
tient alors à jour une entité `schedule.weekly_<appareil>` en lecture seule, par exemple
`schedule.weekly_climate_bureau`, que d’autres intégrations comme Intelligent Heating Pilot peuvent lire. Weekly Planner
reste celui qui commande : il continue d’envoyer les commandes et reste le seul endroit où l’on change les horaires.

- **Partager aussi le reste du temps** est désactivé au départ : les moments sans horaire restent vides, pour que
  l’autre intégration puisse faire de l’anticipation.
- Home Assistant doit charger le dossier `packages` (`packages: !include_dir_named packages` sous `homeassistant:`).
  Sinon, Réparations affiche la ligne à ajouter ; `configuration.yaml` n’est jamais modifié.
- Home Assistant affiche ces horaires en lecture seule. Si l’autre intégration s’arrête, Weekly Planner continue
  d’appliquer les horaires.

Un cas réel : [le thermostat du bureau lu par Intelligent Heating Pilot](https://github.com/movrack/ha_weekly_planner/wiki/Recette-planning-publie).

## Fonctionnement

Tout est calculé localement dans Home Assistant ; aucun appareil n’est interrogé et aucun service
cloud n’est utilisé. Le moteur calcule ce que chaque appareil doit faire et agit quand cela change :
au début et à la fin d’un horaire, à un changement de mode ou de jour férié et, quand le programme
réapplique le réglage en cours, après un redémarrage ou une modification. Il ne force pas l’état d’un appareil en continu
et n’annule pas un changement fait à la main. La carte reçoit les mises à jour en direct de l’intégration.

## Mise à jour

Sauvegarder d’abord Home Assistant (les programmes sont dans `.storage`). Mettre à jour Weekly Planner
dans HACS, puis redémarrer Home Assistant. Une carte ouverte se recharge toute seule, une fois au
repos, quand son fichier a changé.

## Limites connues

- Un changement fait à la main sur un appareil n’est ni détecté ni annulé ; il peut apparaître sur le graphique. Il reste jusqu’à la prochaine frontière d’horaire, où le programme reprend la main. Exemple : 18 °C de 10:00 à 20:00, puis 17 °C de 20:00 à 21:00 ; un réglage à 20 °C à 12:00 reste jusqu’à 20:00, puis 17 °C est envoyé.
- Un horaire sans fin est envoyé une fois et n’est pas rejoué une fois son heure passée.
- Le filtre Pièce de la carte vise la pièce donnée au programme, pas les pièces Home Assistant de ses appareils.
- Une condition est lue une seule fois, au début de l’horaire : si elle devient fausse ensuite, l’horaire continue ; si elle était fausse au début, l’horaire est sauté pour la journée. Seuls les administrateurs écrivent des conditions. Les appareils cités dans un modèle ou visés par zone, étiquette ou appareil ne sont pas suivis en direct (le feu est rafraîchi chaque minute).
- La partie enregistrée du graphique dépend de l’historique de Home Assistant.
- `/config/www/weekly_planner.yml` est servi **sans authentification** à l’adresse
  `http://<votre-ha>/local/weekly_planner.yml`. Les horaires, jours fériés compris, révèlent quand la
  maison est occupée ou vide. N’exposez pas cette adresse sur Internet (reverse proxy, redirection de port).

Limites de validation et détails : [limites et diagnostic](https://github.com/movrack/ha_weekly_planner/blob/main/wiki/REFERENCE.fr.md#limites-et-diagnostic).

## Dépannage

- **La carte n’affiche aucun programme** : vérifier ses filtres et l’identifiant du programme.
- **Une action manque dans un réglage** : vérifier les actions choisies pour l’appareil dans **Réglages
  des programmes → Appareils**, les fonctions que l’entité prend en charge et ses attributs.
- **Un appareil n’a pas bougé** : regarder les attributs de l’interrupteur du programme, les
  **Réparations**, les notifications et les journaux de Home Assistant. Weekly Planner vous prévient
  quand une entité reste indisponible alors qu’une action attend, et quand une action n’a pas pu être exécutée.
- **Le fichier de configuration est refusé** : une réparation affiche l’erreur ; rien ne change tant que
  le fichier n’est pas valide.

Pour signaler un bug, ouvrir une [issue](https://github.com/movrack/ha_weekly_planner/issues) avec la
version de Home Assistant, la version de Weekly Planner et les lignes de journal concernées.

## Désinstallation

1. Ouvrir **Paramètres → Appareils et services → Weekly Planner**, puis le menu à trois points → **Supprimer**.
   Cela retire les interrupteurs et efface les programmes enregistrés ainsi que le
   fichier `/config/www/weekly_planner.yml` (et ses restes `.invalid` et `.tmp`).
2. Retirer la carte **Weekly Planner** de chaque tableau de bord (modifier le tableau de bord, ouvrir la carte, la supprimer).
   Sans l’intégration, la carte n’affiche plus rien d’utile.
3. Dans **HACS → Intégrations → Weekly Planner → ⋮ → Supprimer**, puis redémarrer Home Assistant.

Où sont les données, pour vérifier ou nettoyer à la main (Home Assistant arrêté, ou intégration retirée du
disque avant son entrée) : les programmes sont dans `/config/.storage/weekly_planner` (avec `weekly_planner.runtime` et `weekly_planner.journal`) et le miroir YAML dans
`/config/www/weekly_planner.yml`. Supprimer ces fichiers ne laisse rien. Les sauvegarder d’abord si une
réinstallation est possible : les remettre en place rétablit les programmes.

## Documentation

- [Guide illustré](https://github.com/movrack/ha_weekly_planner/wiki/Guide-utilisateur) et
  [atlas des écrans](https://github.com/movrack/ha_weekly_planner/wiki/Atlas-des-ecrans).
- [Modes](https://github.com/movrack/ha_weekly_planner/wiki/Modes).
- [Référence pour intégrateurs](https://github.com/movrack/ha_weekly_planner/blob/main/wiki/REFERENCE.fr.md) :
  options de la carte, modèle et exécution, modes et jour férié, permissions, stockage et API, fichier YAML, limites.
- Pour les agents IA : une version installée contient [`AI_GUIDE.md`](https://github.com/movrack/ha_weekly_planner/blob/main/custom_components/weekly_planner/AI_GUIDE.md)
  et un [`example.yml`](https://github.com/movrack/ha_weekly_planner/blob/main/custom_components/weekly_planner/example.yml) annoté ;
  [`llms.txt`](https://github.com/movrack/ha_weekly_planner/blob/main/llms.txt) les indexe.
- [Journal des modifications](https://github.com/movrack/ha_weekly_planner/blob/main/CHANGELOG.md).

## Contribuer

Voir [CONTRIBUTING.md](https://github.com/movrack/ha_weekly_planner/blob/main/CONTRIBUTING.md) (en anglais).
Les questions et les idées sont les bienvenues dans les [issues](https://github.com/movrack/ha_weekly_planner/issues).

## Licence

[MIT](https://github.com/movrack/ha_weekly_planner/blob/main/LICENSE)
