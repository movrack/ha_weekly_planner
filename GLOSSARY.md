# Weekly Planner

Planifier la semaine des appareils d'une maison : quand ils changent d'état, et pour quoi faire. Ce vocabulaire est celui de l'interface (carte, guides, wiki) ; il sert aussi aux humains et aux IA qui travaillent sur le projet.

## Language

**Programme**:
Un ensemble d'appareils avec leurs réglages et leurs horaires par mode. C'est ce que l'on active, met en pause ou règle sur la carte.
_Avoid_: planning, scénario, automatisation

**Appareil**:
Ce qu'un programme commande : un chauffage, un volet, une prise… Un programme peut en réunir plusieurs.
_Avoid_: entité (dans l'interface), device

**Mode**:
Un état global de la maison (Maison, Absent, Vacances, Hiver, Été…), commun à tous les programmes et choisi en dehors de Weekly Planner. Chaque programme a ses propres horaires pour chaque mode.
_Avoid_: profil, saison, semaine type (dans l'interface)

**Mode qui suit un autre** / **Mode source**:
Pour un programme, un mode peut « suivre » un autre mode (son mode source) : ses horaires sont alors ceux du mode source, en permanence (ce qu'on ajoute ou change dans la source se voit aussitôt dans le mode qui suit). Il n'a pas d'horaires propres. Le lien se règle par programme et par mode ; on ne suit qu'un mode source qui ne suit personne (ni chaîne, ni boucle, pas soi-même). Arrêter de suivre donne au mode une copie des horaires de la source.
_Avoid_: copie, lien, héritage, profil parent

**Mode actif**:**Mode actif**:
Le mode en vigueur dans toute la maison en ce moment ; chaque programme applique alors ses horaires de ce mode.
_Avoid_: profil actif, saison en cours

**Sélecteur de mode**:
L'entité externe de Home Assistant dont l'état est le mode actif. Facultatif : sans sélecteur, il n'existe qu'un seul mode, le mode par défaut. Weekly Planner le lit ; il ne le modifie jamais. Les modes disponibles sont ses options.
_Avoid_: source de mode, entité source

**Mode par défaut**:
Le mode utilisé quand le sélecteur n'a pas de choix utilisable, et celui qui reçoit les horaires existants au moment où un sélecteur est choisi. Sans sélecteur, c'est le seul mode. Se choisit parmi les options du sélecteur, dans les options de l'intégration.
_Avoid_: profil par défaut, semaine type

**Sans option**:
Un mode qui a des horaires mais que le sélecteur ne propose plus (option supprimée ou renommée). Il est conservé, inactif, et jamais effacé automatiquement : on le rattache à une nouvelle option ou on le supprime.
_Avoid_: mode orphelin, mode supprimé

**Horaire**:
Une règle « de telle heure à telle heure, tels jours, tel réglage » d'un programme pour un mode. Sans heure de fin, c'est une action unique.
_Avoid_: créneau, plage, slot, planning

**Réglage de fin**:
Le réglage qu’un horaire envoie à son heure de fin, à la place du « reste du temps » (choix « Avec un réglage de fin »). Le début et la fin sont deux ordres ; une fois le début parti, la fin partira à son heure quoi qu’il arrive.
_Avoid_: action d’arrêt, stop, fin d’horaire

**Horaires du jour**:
La vue de lecture de la journée d'aujourd'hui : une ligne par tronçon (heure, réglage, jusqu'à quand). Distincte de la « Liste compacte », qui liste les programmes.
_Avoid_: créneau, planning

**Réglage**:
Ce que les appareils doivent faire, avec un nom et une couleur : par exemple « Confort = 20 °C ». Partagé par tous les modes et tous les programmes ; une valeur propre peut être donnée à un appareil.
_Avoid_: label, étiquette, preset, action (pour le nom donné par l'utilisateur)
_Note_: « Réglages » (pluriel) est aussi le nom du panneau de configuration (« Réglages des programmes ») ; « Réglage » (singulier) est toujours le réglage nommé.

**Le reste du temps**:
Le réglage appliqué à un appareil quand aucun horaire ne s'applique ou qu'un horaire se termine.
_Avoid_: réglage par défaut, état de repos

**Condition**:
Une règle qui doit être vraie pour qu’un programme ou un horaire agisse (par exemple « quelqu'un est présent »).
_Avoid_: garde, filtre

**Priorité**:
Quand plusieurs programmes pilotent le même appareil, celui qui est placé le plus haut dans l'ordre des priorités l'emporte (rang 1). Les modes n'ajoutent pas de priorité.
_Avoid_: numéro, importance

**Rang**:
La position d'un programme (1, 2, 3…) dans un groupe de programmes qui partagent un appareil ; le rang 1 l'emporte.
_Avoid_: numéro de priorité

**Jour férié** (EN : Day off):
Un jour déclaré spécial par une entité externe de Home Assistant (jour férié ou congé), choisie une fois pour toute la maison. Ce jour-là, dans le mode actif, le réglage « Jour férié » du mode remplace le jour de la semaine : mêmes horaires qu'un autre jour, ou horaires propres. Sans réglage, le jour normal s'applique. Ce n'est ni un mode, ni le mode « Vacances », ni la suspension de tous les programmes ; hier et demain restent des jours normaux.
_Avoid_: vacances, congés (seul), jour spécial, mode férié

## Marche et arrêt

**Pause jusqu'au…**:
Un programme arrêté pour une durée choisie (1 heure, 1 jour, 7 jours, x heures et jours) : il reprend tout seul à la fin. Le badge indique « Pause jusqu'au… » et la date de reprise. Elle n'éteint pas les appareils.
_Avoid_: suspension, mise en veille

**En pause**:
Un programme arrêté sans limite de durée (choix « Jusqu'à la reprise »), jusqu'à ce qu'on le remette en marche. Le badge indique « En pause ». Remplace l'ancien terme « Désactivé ».
_Avoid_: désactivé, inactif, éteint, suspendu

**Suspension de tous les programmes**:
Un interrupteur global qui arrête tous les programmes à la fois, quel que soit le mode, et remet les appareils à leur réglage de repos. Elle prime sur le mode et n'est pas le mode « Vacances ».
_Avoid_: mode vacances, pause générale

**Reprise**:
Le retour d'un programme en marche, à la main (on remet l'interrupteur) ou automatiquement à la fin d'une pause. Elle recalcule l'action du moment sans rejouer le passé.
_Avoid_: réactivation (à la fin d'une pause)

## Source de vérité

**Planning publié** (schedule publié):
Pour un appareil choisi, un planning Home Assistant (`schedule.weekly_<appareil>`) écrit par Weekly Planner, que d'autres intégrations, comme Intelligent Heating Pilot, peuvent lire. Il reflète ce que l'appareil doit faire (priorités, modes, conditions, pauses, jours fériés déjà pris en compte). Il est en lecture seule dans Home Assistant : les horaires se changent dans Weekly Planner, qui reste celui qui commande.
_Avoid_: planning natif, helper, copie du planning. Dans l’interface, « planning » ne désigne que l’objet Home Assistant (détails techniques) ; le contenu se dit « horaires » (« Partager les horaires de cet appareil »).

**Reste du temps (planning publié)**:
Option « Partager aussi le reste du temps » du planning publié : si elle est activée, le réglage « Le reste du temps » de l'appareil est partagé lui aussi ; sinon les moments sans horaire restent vides, et l'autre intégration peut faire de l'anticipation. Désactivée par défaut.
_Avoid_: inclure l'éco, remplissage

**Fichier de configuration**:
Le fichier `weekly_planner.yml` qui reflète les programmes et se relit quand on le modifie à la main.
_Avoid_: fichier YAML (pour l'utilisateur), export

**Anticipation** (EN: **Anticipation**):
Appliquer un réglage avant le début normal de l’horaire. L’anticipation est fixe ou calculée par l’intégration facultative Intelligent Heating Pilot (IHP). Weekly Planner reste celui qui commande l’appareil. La période entre le début de l’anticipation et le début normal de l’horaire se montre par un dégradé aux couleurs du réglage.
_Avoid_: préchauffage, chauffer à l’avance, avance, délai fixe, démarrage optimal garanti, prédiction garantie

**Estimation / projection** (EN: **Estimate / projection**):
Anticipation calculée à l’avance par IHP pour un horaire encore hors de la fenêtre ferme (dans les 24 prochaines heures), affichée en dégradé pâle en pointillés et jamais appliquée à l’appareil. Elle devient ferme (dégradé plein) quand la fenêtre s’ouvre.
_Avoid_: prévision garantie, anticipation confirmée

**Pas d’avance nécessaire** (EN: **No lead needed**):
Réponse d’IHP « démarrer à l’heure du créneau » : la pièce est déjà assez chaude, l’avance est nulle. Montrée par un petit repère arrondi au début normal de l’horaire (plein, ou en pointillés pour une estimation), pas par un dégradé.
_Avoid_: anticipation de 0 minute (c’est un réglage fixe, sans repère), erreur
