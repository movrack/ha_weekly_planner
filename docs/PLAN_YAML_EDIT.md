# Plan — « Modifier en YAML » (#132)

État (2026-12-03) : T0 à T8 faits sur `feat/132-yaml-edit` (non commité), relectures c3po, mamy, ally corrigées ;
décisions 8 et 9 appliquées ; reste : revue finale, commit. Branche partie de
`feat/62-ha-conditions`.

## Décisions du mainteneur

1. Un menu à chaque niveau (réglage, horaire, jour, mode), chacun avec son seul YAML, plus un menu global (programme).
2. Éditeur YAML de Home Assistant, après essai ; sinon zone de texte simple.
3. Identifiants cachés et conservés, comme pour les automatisations. **Exception (solution A, 2026-12-03)** : dans les
   listes d'horaires (jour, mode, programme), chaque horaire montre son `id:`.
4. Sans droit de modifier : YAML lisible et copiable, enregistrement grisé avec la raison.
5. Règle générale : faire comme Home Assistant.
6. Vue d'un appareil : un nouvel horaire sans `entities` va à l'appareil affiché, à tous les niveaux (2026-12-03).
7. Vue d'un appareil : supprimer `holiday:` est refusé si d'autres appareils ont des horaires de jour férié ; le message
   renvoie vers la vue de tous les appareils (2026-12-03).
8. Vue d'un appareil : la section Jour férié ne montre que les horaires de jour férié de l'appareil affiché (partagés
   compris) ; un nouvel horaire va à cet appareil ; changer ou supprimer un horaire partagé demande « cet appareil /
   tous » (D1) ; la vue de tous les appareils ne change pas (2026-12-03).
9. Le formulaire d'un horaire ne remplace plus la saisie quand l'horaire a été changé ou supprimé ailleurs : la saisie
   reste, Enregistrer est grisé avec la raison au-dessus des boutons ; on annule puis on rouvre (comme l'éditeur
   d'automatisation de Home Assistant, qui ne recharge jamais par-dessus une modification) (2026-12-03).
10. Vue d'un appareil : l'interrupteur du jour férié reste commun à tous les appareils du mode et le dit dessous
    (2026-12-03).

## Vérifié dans le code de Home Assistant (frontend, branche par défaut)

- `ha-selector` avec `{ object: {} }` affiche `ha-yaml-editor` : même moyen de chargement que l'éditeur de conditions.
- **Piège** : ce sélecteur ignore un YAML invalide sans rien signaler. La carte emploie donc `ha-yaml-editor`
  directement, qui émet `value-changed` avec `isValid` et `errorMsg`, et propose la lecture seule et la copie.
- L'éditeur analyse en **YAML 1.1** par défaut.
- L'éditeur d'automatisation retire `id` avant d'afficher le YAML et le remet à chaque changement.
- Libellés existants : `ui.panel.config.automation.editor.edit_yaml` et `edit_ui`.

## Essai T0 (2026-12-03, Home Assistant 2026.10.3) : utiliser `ha-yaml-editor`

Pas de zone de texte ni d'analyseur YAML à ajouter. À appliquer en T4 à T6 :

- chargement : `ensureHaSelector()`, puis au besoin un `ha-selector` objet caché ; toujours `in-dialog` et
  `disable-fullscreen` (le plein écran casse le dialogue sur grand écran) ; ni `autoUpdate` ni schéma dérivé ;
- valeur : `defaultValue` au premier rendu, puis `setValue` (ignorer le `value-changed` qu'il provoque) ;
- la carte affiche elle-même `errorMsg` ; Échap n'atteint pas le dialogue depuis l'éditeur, mais Fermer, le fond et
  Échap ailleurs doivent connaître le texte modifié ou invalide ;
- aide visible « Échap puis Tab pour sortir » ; en lecture seule, le texte n'est pas atteignable au clavier : bouton
  Copier obligatoire ;
- charger le fragment `config` avant les libellés du menu, avec un texte de repli ;
- YAML 1.1 : refuser aussi les clés `y` / `n`, les dates et une racine qui n'est pas du type attendu.

Non vérifié : application mobile et clavier tactile, utilisateur non administrateur, Home Assistant 2026.10.0, anglais.

## Conception

La carte convertit un élément en objet, `ha-yaml-editor` le montre, la carte reconvertit l'objet. Elle n'analyse jamais
le texte. L'enregistrement passe par `program/save` et `label/save` ; aucune commande serveur nouvelle n'est prévue.
Le serveur ne contrôle pas tout : la carte doit appliquer les mêmes contrôles que ses formulaires (voir « Refus »).

| Niveau | Contenu affiché | Caché et conservé |
|---|---|---|
| Réglage | `name`, `color`, `action`, `show_value` | `id` |
| Horaire | `days` (noms `mon`…`sun`), `start`, `end`, `label`, `end_label`, `conditions`, `anticipation`, `entities`, `color` | `id` et `seed` de chaque jour |
| Jour | liste d'horaires avec leur `id` | `seed` |
| Mode | `mon`…`sun`, `holiday`, ou `follows` ; horaires avec leur `id` | `id` du mode, `seed` |
| Programme | `name`, `icon`, `area`, `reapply`, `anticipation`, `conditions`, `entities`, `modes` | `id` du programme et des modes, `revision`, `created_at`, `priority`, `enabled`, `paused_until`, `seed` |

La forme s'inspire de `www/weekly_planner.yml` (`modes` par nom, `holiday: {copy: mon}` ⇄ numéro de jour en mémoire).
`enabled` n'est pas affiché : l'activation et la pause gardent leurs boutons, et une édition ne termine jamais une
pause. T1 fournit un exemple complet par niveau, avec les valeurs ajoutées par le serveur (`offset`, `conditions`,
`data`, `label_overrides`) : elles sont conservées, jamais perdues à l'aller-retour.

### Choix « comme Home Assistant »

- Les références restent telles qu'enregistrées (`label: <identifiant du réglage>`), comme un `device_id`.
- Menu à trois points, libellés repris de Home Assistant.
- YAML invalide : message de l'éditeur ; enregistrement et retour au formulaire grisés avec la raison. À comparer avec
  Home Assistant pendant l'essai.

### Enregistrement, niveau par niveau

| Niveau | Chemin | Conflit |
|---|---|---|
| Réglage | formulaire du réglage, `label/save` (puis valeurs par appareil existantes conservées) | pas de révision côté serveur : relire le réglage avant d'enregistrer, refuser s'il a changé depuis l'ouverture (reste une fenêtre très courte) |
| Horaire | brouillon du formulaire d'horaire, donc mêmes questions (« cet appareil / tous ») | règle actuelle du formulaire |
| Jour, mode | nouveau chemin : remplace la seule portée affichée dans le programme frais | si cette portée a changé depuis l'ouverture : refus, texte gardé ; le reste du programme suit les données fraîches |
| Programme | brouillon de l'éditeur de programme | révision envoyée = celle de l'ouverture, jamais réessayée sur des données fraîches |

- **YAML inchangé : aucun appel d'enregistrement** (un enregistrement peut réappliquer les actions, et des identifiants
  doublés déjà stockés ne doivent pas être renumérotés).
- Texte en cours ou invalide : l'écran compte comme « modifié » (fermeture et Échap demandent confirmation). Une mise à
  jour reçue d'ailleurs ne réécrit jamais l'éditeur.
- Depuis la vue d'un appareil, les niveaux jour et mode montrent ce que l'écran montre ; les horaires des autres
  appareils sont conservés. Au niveau horaire en « cet appareil », supprimer une clé facultative la supprime vraiment
  (aujourd'hui `conditions` et `color` absents gardent l'ancienne valeur) ; `entities` y est refusé avec la raison.
- Supprimer `holiday:` envoie `holiday: null` (sinon le serveur restaure l'ancien réglage). Les horaires du jour férié
  propre (`holiday.day`) suivent les mêmes règles d'`id`.
- Retirer `follows:` sans écrire de jours : copie des horaires et du jour férié de la source, comme le bouton actuel.

### Suppressions

Avant d'enregistrer, si le YAML retire des horaires, un appareil (et donc ses horaires propres dans tous les modes) ou
un jour férié : confirmation avec les nombres, comme les formulaires. Refusés avec un message : texte vide, objet vide,
clé `modes` absente, mode manquant, `days: []` sur un horaire.

### Reconnaître les horaires (solution A)

Au niveau « horaire », rien n'est affiché : l'identifiant et le `seed` de chaque jour sont conservés (ils peuvent
différer d'un jour à l'autre : ne pas recopier celui du premier). Un jour ajouté reçoit un nouvel identifiant.
Dans les listes :

- `id` connu : même horaire, même s'il change de jour, d'heure ou de contenu ; son `seed` est gardé ;
- `id` absent : nouvel horaire ;
- `id` copié deux fois **par l'édition** : le premier à contenu inchangé le garde (sinon le premier dans l'ordre des
  jours), les autres en reçoivent un nouveau, sans `seed` (comme `cloneSlots`) ;
- `id` inconnu (collé d'un autre programme) : remplacé par un nouveau ;
- aucun `id` dans tout le YAML, un seul ancien et un seul nouveau horaire restants dans un jour : même horaire.

Un nouvel horaire hérite de la décision du jour si son début tombe dans un horaire déjà décidé (règle existante).

### Refus côté carte (message clair, rien perdu)

- clé ou jour inconnu, mauvais type ;
- **types YAML 1.1** : `07:00` sans guillemets devient un nombre, `on` / `off` un booléen, `color: #ff0000` un
  commentaire (valeur vide) : refuser en disant de mettre des guillemets ; clé `off` du jour férié et mode nommé
  `On` / `Off` à traiter ;
- contrôles aujourd'hui faits par la seule carte, par les mêmes fonctions : jours vides, début = fin, limites solaires,
  réglage inconnu, champs obligatoires d'un réglage, service permis sur chaque appareil, couleur valide ;
- nom de mode qui n'existe pas dans le programme (ADR 0001) ; ordre des modes conservé (sans sélecteur, le premier est
  celui qui tourne) ;
- appareil ajouté : mêmes valeurs par défaut que le formulaire, dont `restrict_services: true`.

Erreurs du serveur : message traduit qui nomme le jour, l'horaire (heure, pas identifiant) et le champ, au lieu du
message général « échec de l'enregistrement ».

Un réglage est partagé : son YAML garde l'avertissement actuel « change pour tous les programmes qui l'utilisent ».

## Tâches (chacune testée d'abord)

| # | Tâche | Preuve attendue |
|---|---|---|
| T0 | Essai de `ha-yaml-editor` : chargement (rendre l'éditeur objet), `defaultValue` / `setValue`, `copyClipboard`, invalide, lecture seule, Échap face au dialogue, plein écran et complétion dans `wp-dialog`, clavier mobile à 360 px, copie sans HTTPS, saisies YAML 1.1, version minimale de Home Assistant | captures et liste ; décision éditeur ou zone de texte |
| T1 | Conversions objet ⇄ données pour les cinq niveaux, exemples par niveau | aller-retour sans perte ; exemples communs avec `yaml_file.py` |
| T2 | Reconnaissance des horaires | `id` ajouté, retiré, déplacé, doublé, inconnu, absent ; `seed` par jour ; doublons déjà stockés |
| T3 | Refus et messages (carte et serveur), fr/en | un test par règle |
| T4 | Composant commun « menu ⋮ + éditeur », texte non appliqué | invalide, lecture seule, fermeture, mise à jour reçue |
| T5 | Réglage et horaire | conflits, « cet appareil », clés supprimées, YAML inchangé |
| T6 | Jour, mode et programme : chemins d'enregistrement et confirmations | conflits à chaque niveau, jour férié, `follows`, suppressions, pause conservée |
| T7 | Droits : non-administrateur et conditions | tests carte et serveur |
| T8 | `docs/SPEC.md`, `docs/DECISIONS.md`, textes, wiki, CHANGELOG, navigateur, relectures | `c3po`, `ally`, `mamy` |

T0 conditionne la suite. Si l'éditeur ne se charge pas, la zone de texte demande en plus un analyseur YAML dans la
carte (dépendance et poids supplémentaires) : revenir vers le mainteneur avant de continuer.

À juger pendant T4 à T6 : annuler / rétablir dans l'éditeur de programme, et la vitesse avec un gros programme.

## Risques

- `ha-yaml-editor` n'est pas une interface publique : une version de Home Assistant peut le changer.
- Un menu de plus à chaque niveau charge l'écran à 360 px : placement à juger sur capture.
- Le format du fichier et celui de la carte diffèrent par les champs cachés : exemples communs (T1).
