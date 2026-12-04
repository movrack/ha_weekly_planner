# Weekly Planner — spécification v1

> Statut : version 0.x en route vers la v1 — un seul modèle pour tous les appareils (§ 5 et § 6) ; modes, sources, cibles,
> délais aléatoires et limites solaires : § 5.10, § 6, § 17 à 20.
> Écarts connus entre cette spec et le code : § 21.
> Dépôt : `ha_weekly_planner` · domaine HA : `weekly_planner` · cible : Home Assistant ≥ 2026.10.
> Les cases `[ ]` / `[x]` suivent l'avancement. Critère de fin de la v1 : **tout fonctionne** (§ 13).

---

## 1. But

Un planificateur hebdomadaire **générique et agréable** pour Home Assistant, installable par HACS :
programmer, jour par jour, des **horaires** qui appliquent **une action** (un service HA ou une scène) à une
entité, puis une **action par défaut** à la fin.

| Point faible ailleurs | Réponse de Weekly Planner |
|---|---|
| La fin d'un créneau n'exécute rien | Chaque horaire avec fin déclenche, à sa fin, l'**action par défaut** de l'appareil (« le reste du temps ») |
| Tout est rejoué après une coupure de courant | État voulu **recalculé** ; réglage « refaire le réglage en cours au redémarrage » |
| Un type d'appareil = un vocabulaire à apprendre | **Un seul fonctionnement** : toute entité, mêmes écrans, actions = services HA |
| Une planification = un appareil + une action | Un programme = plusieurs entités, chacune son action |
| Pas de vue semaine lisible | Vue semaine en barres + liste + graphique (historique HA et actions prévues) |
| Deux dépôts HACS (composant + carte) | Un seul dépôt : l'intégration embarque sa carte |

## 2. Glossaire

- **Programme** : ensemble nommé d'entités + une semaine d'horaires + réglages. Un interrupteur par programme.
- **Horaire** (slot) : début (heure ou soleil, avec décalage), fin facultative, jours, **un réglage**.
- **Réglage** (nom affiché ; clés internes `label` / `labels`, comme les étiquettes de Netatmo) : `{id, name, color, action}`, **global** (partagé par tous les programmes),
  stockée par l'intégration. Tout passe par un réglage : un horaire en référence une (`slot.label`), le « reste du
  temps » aussi (`entity.default_label`). Exemple : « Confort » = 19 °C ; les horaires sont « Confort 10:00–12:00 ».
  Nom affiché : « Réglage » (clés internes inchangées).
- **Action** (celle d'un réglage) : un service HA, `{"kind":"service","service":"climate.set_temperature","data":{"temperature":18}}`,
  ou une scène, `{"kind":"scene","scene":"scene.x"}`. Les services proposés viennent du sélecteur générique de la carte
  (services dont la cible accepte l'entité).
- **Valeur propre à un appareil** (`entity.label_overrides: {label_id: action}`) : « Confort » = 19 °C partout, 22 °C dans
  la salle de bain.
- **Réglage compatible** : proposée pour une entité quand la cible de son service accepte l'entité, ou si c'est une
  scène qui la contient. Une entité incompatible avec le réglage d'un horaire est **ignorée** pour cet horaire
  (avertissement dans les contrôles).
- **Action par défaut** (« Le reste du temps » / « Otherwise ») : réglage facultative de chaque entité d'un programme
  (`default_label`, `null` = rien), appliquée quand un horaire **avec fin** se termine.
- **Action ponctuelle** : un horaire **sans fin** ; l'action est lancée une fois, à son début, et n'est jamais refaite.
- **Segment** : occurrence d'un horaire gagnant pour une entité (ou intervalle « le reste du temps »), identifiée par
  (programme, horaire, date) — voir § 5.1.

## 3. Périmètre v1

Inclus : tout ce qui suit. **Hors v1 (v2)** : import des programmes `scheduler-component` et des automatisations HA
à déclencheur horaire (§ 15).

## 4. Décisions validées (référence)

| # | Décision |
|---|---|
| D1 | Un seul dépôt : intégration (moteur) qui embarque sa carte. |
| D2 | Nom « Weekly Planner », interface fr + en (langue du compte HA). |
| D3 | Programmes créés/modifiés uniquement depuis la carte, stockés par l'intégration ; un `switch` par programme. |
| D6 | Action par défaut facultative par entité (« le reste du temps »), envoyée à la fin d'un horaire avec fin. |
| D7 | Pas de chevauchement dans un programme ; entre programmes qui partagent un appareil, **rang de priorité** (1, 2, 3… ; 1 gagne ; l'ordre se règle par glisser-déposer, jamais saisi), l'autre reprend la main ; conflits signalés. Voir § 5.4 bis. |
| D8 | 7 jours indépendants + copie (raccourcis Lun→Ven, Sam+Dim) ; toute minute ; plages passant minuit ; heures solaires (lever, coucher ± décalage ; aube et crépuscule acceptés par le serveur, non proposés) avec bornes « au plus tôt / au plus tard ». |
| D9 | Conditions par programme **et par plage**, au format des conditions de Home Assistant, lues une fois au début de l'horaire (#62, § 5.6) ; interrupteur global « Vacances / Absence ». |
| D10 | Réglage par programme « réappliquer en cours de plage » (oui par défaut) : redémarrage, activation, modification. |
| D11 | Dépôt séparé ; dev et tests sur une instance HA locale (Docker) ; prod seulement pour des versions finies, copiées par script tant que le dépôt est privé. |
| D12 | GitHub privé puis public ; licence MIT. Branche de travail `develop`, `main` propre ; PR après la v1. |
| D13 | Toute entité est programmable ; les actions sont les services HA qui l'acceptent (aucune liste de types). |
| D14 | Carte : vue semaine (7 barres + trait « maintenant ») ; éditeur du jour = liste + barre aux bords glissables. |
| D15 | Carte configurable : un programme fixé **ou** liste filtrée (type/zone) avec création. |
| D16 | Option globale de l'intégration « modification réservée aux administrateurs ». |
| D17 | Entité injoignable : au retour, état voulu recalculé (début si encore dans la plage, sinon défaut) ; journal de bord ; notification après X min (30 par défaut). |
| D20 | « Fini » = tests automatiques + test réel + vérification visuelle (§ 13). |
| D22 | Deux visages : consultation très lisible ; configuration **en modales**. |
| D23 | Doc README en anglais + `README.fr.md` ; versions `0.x` puis `1.0.0` ; CHANGELOG ; releases GitHub. |
| D24 | Un seul modèle pour tous les appareils : horaire = début, fin facultative, jours, un réglage ; action par défaut par entité ; aucune détection de réglage manuel ; aucun traitement propre à une intégration. |
| D25 | Graphique pour **tous** les appareils : historique HA (courbe ou bande d'états) + actions prévues + « maintenant » ; un toucher ouvre l'historique HA ; les **changements manuels** apparaissent en rouge, **affichage seulement** (§ 10.4). |

## 5. Comportement (règles du moteur)

### 5.1 Principe : état voulu recalculé, actions sur transitions

Le moteur ne « rejoue » pas des événements : à tout instant il calcule, pour chaque entité gérée, l'**action voulue**
et le **segment** en cours. Il agit **seulement aux transitions** de segment (début ou fin d'horaire, horaire sauté par
condition, programme activé/suspendu, Vacances, modification), puis laisse l'entité tranquille. **Il ne surveille pas
ce que l'entité devient** : aucun réglage fait à la main n'est détecté, compté ni corrigé.

Résolution pour une entité *E* :
1. Programmes **actifs** (switch `on`, Vacances off) qui contiennent *E*.
2. Garder ceux qui ont un horaire **avec fin** en cours, parti (conditions du programme et de l'horaire vraies à son début, § 5.6) ; un horaire sauté ne compte pas.
3. Gagnant = **priorité** la plus haute (plus petit numéro ; égalité → `created_at` le plus ancien).
4. Action voulue = action de le réglage de l'horaire gagnant pour *E* (valeur propre à *E* sinon valeur de le réglage ; `resolve_action`) ; sinon **action par défaut** du programme actif de plus haute priorité qui contient *E* (peut être vide : rien à envoyer).
5. Prochaine transition = plus proche début/fin d'horaire ; heures solaires recalculées à minuit local et à chaque modification.

**Identité d'un segment** = (programme gagnant, horaire, date d'occurrence) — ou (« défaut », programme) hors horaire.
Deux horaires contigus qui font la même action forment deux segments : la fin d'un horaire envoie toujours le défaut.

**Réveils** : une file unique de réveils typés (transition d'horaire, attente d'une condition au démarrage (§ 5.6), reprise après erreur, délai
d'alerte, minuit solaire) ; un seul `async_track_point_in_time` armé sur le plus proche ; à chaque réveil, recalcul
complet (idempotent, rattrape un réveil en retard). Toute action porte l'identité du segment qui l'a créée et **est
abandonnée dès que ce segment est périmé** (une seule tâche en vol par entité).

**Une passe de calcul** décide d'après les entrées lues à son début ; ce qui change pendant qu'elle cède la boucle est
traité par la passe suivante, dans l'ordre d'arrivée (verrou du moteur, § 21.4).

### 5.2 Début et fin d'horaire
- **Début** : l'action de l'horaire est envoyée à l'entité.
- **Fin** (horaire avec fin) : l'**action par défaut** de l'entité est envoyée, s'il y en a une.
- **Horaire sans fin** (action ponctuelle) : l'action est lancée **une fois** à l'heure dite ; pas de fin, pas de défaut,
  **jamais refaite** (ni au redémarrage, ni après modification). Elle est **sautée** si un programme plus prioritaire
  est dans un horaire pour cette entité.
- Exemple de référence : volet, horaire 20:00 → 08:00 « Fermer » (`cover.close_cover`), défaut « Ouvrir »
  (`cover.open_cover`). À 20:00 il ferme ; à 08:00 il s'ouvre ; ce qui arrive entre les deux n'est pas surveillé (§ 5.3).

### 5.3 Changements manuels
Le moteur ne détecte aucun changement fait à la main : pas de dérogation, pas de comparaison à une cible, pas de
service `override` ni `resume`. Seul l'**affichage** du graphique montre les changements manuels (§ 10.4).
Un changement extérieur (utilisateur, autre automatisation) reste donc en place **jusqu'à la prochaine frontière** de segment, où le moteur envoie l'action du nouveau segment sans lire l'état de l'appareil, même si sa valeur égale la précédente ; après la fin du dernier horaire, l'action par défaut est envoyée s'il y en a une, sinon rien. Exemple : 18 °C de 10:00 à 20:00, puis 17 °C de 20:00 à 21:00. Un réglage extérieur à 20 °C à 12:00 reste jusqu'à 20:00 ; alors le programme reprend la main et envoie 17 °C. Test : `test_external_change_stays_until_the_next_boundary` (#76).

### 5.4 bis Concurrence et rang de priorité (#60)
- **Concurrents** = programmes qui partagent au moins un appareil, regroupés transitivement (A–B partagent un appareil, B–C un autre : un seul groupe). Horaires et modes sont ignorés : ils sont en concurrence avant même tout horaire.
- La priorité est un **rang** 1, 2, 3… sans plafond (la validation 1–100 est levée, minimum 1) ; 1 gagne ; à égalité, le plus ancien (`created_at`). `priority` reste inchangé dans le YAML et l'API WebSocket ; l'interface n'a plus de champ de saisie.
- Migration (stockage 3.3) : chaque groupe existant est renuméroté 1..n dans son ordre actuel (priorité, puis ancienneté) ; comportement inchangé.
- Enregistrement d'un programme : un programme qui entre en concurrence passe **dernier** de son groupe ; s'il fusionne des groupes, ceux-ci sont entrelacés par rang (tous les 1, puis les 2… ; à égalité le plus ancien), le programme fusionnant en dernier ; puis le groupe est renuméroté 1..n. Supprimer un programme ou retirer un appareil laisse les trous (pas de renumérotation).
- WebSocket `weekly_planner/program/priorities` : liste `{id, revision}` dans le nouvel ordre d'un groupe ; tout ou rien, révision contrôlée pour chacun, mêmes droits que `program/save` ; rangs 1..n, une seule écriture, recalcul du moteur. `program/save` accepte aussi `group_order` (ids du groupe, `"new"` pour le programme non encore enregistré), appliqué atomiquement avec l'enregistrement.
- Panneau : écran « Ordre des priorités » (un bloc par groupe titré par ses appareils partagés, puis « Seuls sur leurs appareils » non réordonnable ; poignée mdi:drag + boutons ↑/↓ de 48 px ; enregistré au lâcher ; bandeau fixe en bas « Ordre enregistré · Remettre comme avant », bouton « Terminé » en fin d’écran, sans minuterie, jusqu'au déplacement suivant, la sortie de l'écran ou son bouton ; une seule zone annoncée aux lecteurs d'écran). Éditeur : bloc repliable dans Général, ouvert d'office comme avertissement quand la concurrence est nouvelle ; l'ordre part avec Enregistrer, Annuler l'abandonne ; l'onglet Appareils garde « Aussi piloté par… » avec un lien vers le bloc.

### 5.4 Action par défaut
- Facultative, par entité d'un programme, choisie avec le même sélecteur que les actions d'un horaire (service ou scène).
- Envoyée à la fin de chaque horaire avec fin ; sans défaut, la fin n'envoie rien.
- Quand aucun horaire n'est en cours, l'action par défaut appliquée est celle du **programme actif de plus haute
  priorité qui contient l'entité**. Un programme **désactivé libère ses entités** : son défaut ne s'applique qu'une
  fois, à sa propre désactivation (§ 5.5), jamais aux fins d'horaire des autres programmes.
- Vacances : au passage en Vacances, chaque entité reçoit une fois le défaut du programme le plus prioritaire qui la contient.
- Reprise de la main entre programmes : si un horaire de priorité plus haute se termine pendant qu'un programme plus
  bas est dans un horaire, l'entité reçoit l'action de cet horaire, pas le défaut.

### 5.5 Redémarrage, activation, modification (D10)
- Réglage par programme `reapply` (« refaire le réglage en cours au redémarrage », oui par défaut).
- Au démarrage de HA (après une **stabilisation** de 30 s), à l'activation du programme, au changement de profil,
  à la fin de Vacances ou **après une modification du programme** : si `reapply = oui`, l'action du **segment en cours**
  (l'action de l'horaire, ou l'action par défaut hors horaire) est renvoyée ; sinon on attend la prochaine transition.
- Les **actions ponctuelles ne sont jamais renvoyées**.
- Au démarrage, la décision du jour de chaque horaire à condition (parti ou sauté, § 5.6) est reprise ; les conditions ne sont pas relues pour un horaire déjà décidé.
- Fin d'horaire manquée pendant l'arrêt : **toujours rattrapée** (l'action par défaut est envoyée).
- Désactivation d'un programme pendant un horaire : l'action par défaut est envoyée (comme une fin d'horaire).
- Activation / désactivation **pendant la stabilisation** : la configuration est enregistrée et publiée tout de suite
  (abonnés, switch HA), mais aucune action n'est envoyée aux appareils avant la fin de la stabilisation.
- `apply_now` (§ 9) renvoie l'action en cours aux entités dont le segment en cours appartient à ce programme et, par exception
  (resynchronisation, § 5.8), le dernier ponctuel de moins de 24 h.

### 5.6 Conditions et Vacances (D9, revu par #62)
Spécification approuvée le 2026-12-01 (#62, entretien puis revue nemesis et essai de faisabilité), implémentée et
déployée (liste d'avancement : § 41) ; elle remplace les règles précédentes (entité/opérateur/valeur, dernière valeur connue, anti-rebond global, condition qui
termine un horaire en cours). Principe : **comme Home Assistant**.

**Format, validation, stockage**
- `conditions:` est une liste de conditions d'automatisation Home Assistant, même YAML (copier-coller possible avec une
  automatisation). Tous les types sont acceptés (`state`, `numeric_state`, `template`, `time`, `sun`, `zone`, `device`,
  `and`, `or`, `not`, conditions des domaines…) **sauf `trigger`**. Au plus 10 conditions par liste et 3 niveaux
  d'imbrication `and`/`or`/`not`.
- Le YAML **brut** est stocké ; une **copie** passe par `cv.CONDITIONS_SCHEMA` puis `async_validate_conditions_config`
  (qui modifie sa configuration et rend des objets non JSON). Refus à l'enregistrement (websocket, import YAML) avec un
  message simple.
- Condition devenue invalide au chargement (entité, appareil ou intégration retirés) : jamais de refus du stockage ; la
  liste est gardée, l'horaire est **sauté** avec la raison « condition invalide », un avis Réparations la signale.
- **Droits** : écrire des conditions est réservé aux administrateurs (comme `test_condition` dans HA) ; un
  non-administrateur les voit en lecture seule, grisées avec la raison (règle « ne jamais disparaître »).

**Évaluation**
- **Niveaux** : programme et horaire ; un horaire part si les conditions du programme **et** les siennes sont vraies (ET,
  comme la liste `conditions:` d'une automatisation ; une autre logique s'écrit avec `or`).
- Vérificateur de HA (`async_conditions_from_config`), un par liste, créé au chargement ou à l'enregistrement, fermé
  (`async_unload`) à la modification, la suppression ou le déchargement. Chaque condition est évaluée une par une pour
  donner la **raison** (trace de HA, première condition fausse).
- **Entité supprimée** : une entité (ou un appareil, une intégration) qui n'existe plus rend la liste **invalide** à la
  compilation (HA refuse la liste, Q5) : la liste est gardée, l'horaire est sauté avec la raison « condition invalide »,
  feu ✗ et avis Réparations. **Indisponible / inconnu** à l'exécution : règles de HA (faux ; `not` + `state` est vrai).
  Un avertissement au journal au plus une fois par condition et par jour.
- **Durée** : seulement `for:` sur la condition, comme HA (accepté par `state` sans attribut ; `numeric_state` et les
  attributs n'ont pas de `for:`, comme dans HA). Pas d'anti-rebond propre, aucune valeur de condition conservée.
- **Démarrage** : HA ne relit pas l'historique pour `state` (`last_changed` repart au démarrage). La première lecture d'un
  horaire **sans décision** après le démarrage attend que les entités citées ne soient plus `unavailable`/`unknown` et que
  leur plus long `for:` soit écoulé depuis le démarrage, au plus 10 min ; elle s'applique ensuite.
- Entités suivies : `async_extract_entities` (sans les entités citées dans un modèle ni les cibles par zone, étiquette ou
  appareil, limite connue) ; modèles, `time`, `sun` et échéances de `for:` réévalués chaque minute pour le feu.

**Décision du jour**
- La condition est lue **une fois**, au moment où le début est réellement appliqué (après la stabilisation, l'attente de
  minuit du jour férié ; au **départ anticipé** quand l'anticipation du chauffage s'applique, le plus tôt des débuts
  effectifs des appareils de l'horaire). Vraie : l'horaire part et va jusqu'au bout. Fausse : l'horaire est **sauté pour
  cette occurrence** (jusqu'à sa fin, même s'il passe minuit), même si elle devient vraie ensuite.
- Un horaire sauté n'envoie **ni son début ni sa fin** (y compris la fin promise d'un horaire début/fin, #93) ; son
  anticipation, ses estimations et ses appels à IHP sont annulés.
- Clé de la décision : (programme, id de l'horaire, date locale du début de l'occurrence), **une seule pour tous les
  appareils**. Un morceau créé en coupant ou découpant un horaire hérite de la décision de l'horaire d'origine ; déplacer
  un horaire ne change pas sa décision du jour. Les décisions sont conservées dans le runtime et purgées après 2 jours
  (un arrêt brutal avant l'écriture fait relire la condition, limite connue).
- Redémarrage, réactivation, modification, fin de Vacances, changement de mode, `apply_now` et resynchronisation
  (§ 5.8) gardent la décision : `reapply` renvoie un horaire parti, jamais un horaire sauté ; sans décision (programme
  activé ou horaire créé en cours de plage), la condition est lue à cet instant et la décision enregistrée. Un horaire
  sauté ne peut pas repartir le jour même, même après correction de sa condition.
- Pendant une pause, des Vacances ou un programme coupé, aucune décision n'est prise.
- **Priorités** : la décision est prise au début de l'occurrence, que le programme gagne ou perde (s'il reprend la main,
  § 5.4, c'est avec cette décision). Un programme dont la condition est fausse reste celui qui donne « le reste du temps ».
- « Sauté par condition » se distingue du saut manuel (`skip_next`) : raison, feu et lecture vocale différents.

**Carte**
- Formulaire du programme (onglet Général) et formulaire d'un horaire : un résumé, une phrase par condition (les phrases
  de l'éditeur de HA (`describeCondition`) ne sont pas accessibles à une carte : phrases propres pour `state`,
  `numeric_state`, `time`, `sun`, `zone`, `and` / `or` / `not`, « Condition d'appareil » pour `device`, « Condition
  personnalisée » sinon), et un bouton « Modifier les conditions » qui ouvre l'éditeur de conditions de HA (`ha-selector` `condition`, traductions
  chargées par `hass.loadFragmentTranslation('config')`) dans notre fenêtre `wp-dialog` (Appliquer / Annuler dans la
  fenêtre). Non-administrateur ou éditeur de HA absent : le bouton reste, grisé, avec sa raison.
- Un horaire sauté reste sur la barre, grisé, avec sa raison dans la bulle et la lecture vocale.
- Tout horaire à condition porte un **feu** : ✓ dans un rond (vrai : « démarrera » ou « parti ») ou ✗ dans un rond
  (faux : « condition fausse maintenant », « sauté aujourd'hui » ou « condition invalide ») ; la forme porte
  l'information, couleurs `--success-color` / `--error-color`. Pour un horaire à venir, la bulle dit « selon l'état
  actuel ; les conditions d'heure et de soleil sont lues au début ». Le feu est rafraîchi par un canal qui ne relance pas
  la publication (#95).

**Planning publié (#95)**
- Un horaire à venir est publié comme s'il devait partir, quel que soit l'état actuel de sa condition ; parti : publié ;
  sauté : retiré au moment de la décision. Limite : IHP en « Drive Native Schedules » peut préchauffer un horaire ensuite
  sauté.

**Migration**
- Conversion automatique, avec sauvegarde de l'ancien fichier et nouvelle version mineure du stockage ; l'import du
  miroir YAML convertit l'ancien format par la même règle :
  - `eq` sans attribut → `state` (valeur en texte) avec `for:` = l'ancien anti-rebond ;
  - `ne` → `not` + `state`, sans `for:` ;
  - `lt` / `gt` → `numeric_state` `below` / `above`, sans `for:` ;
  - attribut : `state` / `numeric_state` avec `attribute`, sans `for:` ; un attribut non texte comparé en `eq`/`ne`
    devient un `template` qui compare des textes (comme l'ancien code) ;
  - une condition non convertible est gardée, marquée invalide (horaire sauté) et listée.
- Un avis unique dans Réparations liste les programmes concernés, ce qui a changé (lecture au début, indisponible =
  faux, anti-rebond perdu sauf `eq`) et renvoie au wiki. L'option `debounce_min` disparaît.
- Interrupteur global (`switch.weekly_planner_vacation`, nom affiché « Suspension de tous les programmes » / « All
  programs paused ») : suspend tous les programmes et envoie le défaut (§ 5.4) ; à la désactivation, horaires en cours appliqués si `reapply`.

### 5.7 Heures et calendrier
- Saisie des heures à toute minute ; poignées au pas de 15 min ; horaire minimal 5 min ; jours indexés **0 = lundi … 6 = dimanche**.
- Fin `24:00` autorisée (= minuit du jour suivant). `00:00 → 00:00` est **accepté** et placé comme un horaire de 24 h
  passant minuit (la fin, avant midi et pas après le début, tombe le lendemain) ; `00:00 → 24:00` reste équivalent.
- Une fin qui n'est pas après le début passe minuit **seulement si elle tombe avant midi** ;
  sinon l'horaire est vide ce jour-là.
- Un horaire passant minuit appartient au jour de son début ; la validation de chevauchement porte sur la semaine entière.
- Heure solaire : `aube | lever | coucher | crépuscule` (`dawn | sunrise | sunset | dusk`) ± décalage (−240 à +240 min),
  bornes `au plus tôt` / `au plus tard` facultatives (`earliest` > `latest` refusé : `earliest_after_latest`, § 20) ;
  calcul pour la date locale avec le **fuseau de HA** ; recalcul chaque jour à minuit. Ordre : événement, décalage,
  bornes, puis **minute exacte** (secondes tronquées : 16:17:12 → 16:17, jamais d'arrondi à un pas), puis délai
  aléatoire (§ 19). Le formulaire ne propose que
  Lever / Coucher (§ 20).
- Délai aléatoire facultatif par frontière : `random_minutes` 0 à 240 (§ 19).
- Si, un jour donné, un horaire ne peut pas être placé, il est **ignoré ce jour-là** avec une raison :
  `sun_event_missing` (pas d'événement solaire ce jour-là), `skipped_by_dst` (entièrement dans l'heure sautée), `empty`
  (vide ou négatif, ex. « coucher → 21:00 » en juin), `too_short` (moins de 5 min), `overlap` (chevauche un horaire
  précédent sans laisser 5 min). Chevauchement calculé un jour donné (heures solaires) : **l'horaire le plus tardif perd** ;
  il est rogné pour commencer à la fin du précédent, ou ignoré (`overlap`) s'il resterait moins de 5 min ou s'il n'a pas de fin.
  La carte le montre barré avec la raison.
- Changement d'heure : heures construites en heure locale puis normalisées par UTC. Heure inexistante → on avance
  (02:30 → 03:30) ; un horaire entièrement dans l'heure sautée est ignoré ce jour-là ; heure ambiguë → première occurrence.

### 5.8 Exécution des actions
- Un service HA est appelé sur l'entité (`target.entity_id`), une scène par `scene.turn_on`. Aucune vérification de l'état
  atteint : un appel qui réussit est un succès.
- Entité `unavailable`/`unknown` : action en attente (sauf ponctuelle) ; au retour de l'entité, l'action voulue est
  **recalculée** et envoyée. Exception : une cible explicite (`target_entity_id`, § 6) n'est en attente que si elle est
  `unavailable` ; `unknown` reste commandable (un bouton jamais pressé n'a pas d'état). Notification persistante si l'entité reste indisponible plus de X min (30 par défaut).
- **Resynchronisation (exception, décision du 2026-11-11).** Un ponctuel n'est jamais mis en attente : après une panne, il est perdu.
  Pour le rattraper, un administrateur lance **« Resynchroniser les appareils »** depuis la configuration de l'intégration
  (globale, tous les programmes ; jamais depuis la carte), ou un service appelle `apply_now`. L'écran affiche d'abord la liste de ce qui
  serait envoyé et n'envoie rien avant validation. État attendu d'un appareil : pour un horaire avec fin, l'horaire en cours ;
  pour un ponctuel sans fin, le dernier commencé il y a moins de 24 h, sauf intervention manuelle visible dans l'historique HA
  depuis son début (changement par une personne, passages par `unavailable` ignorés ; sans intervention visible, on applique).
  La commande est envoyée même si l'appareil est déjà dans l'état attendu (trace dans le journal). Programmes en pause ou éteints
  ignorés ; mode actif avec repli sur le mode par défaut ; une commande par appareil, espacées, sans doublon dans un lot ;
  le résultat liste ce qui est envoyé et ignoré. Aucun horaire plus ancien n'est rejoué.
- **Erreur d'appel** (hors `ServiceValidationError`) : reprises après 1, 2, 5, 10 puis 15 min tant que le segment est
  le même, puis notification persistante. `ServiceValidationError` (l'appareil refuse l'action) : **pas de reprise**,
  notification tout de suite.
- Journal de bord : une entrée par **décision** (début, fin, échec définitif), pas par essai. Le journal de bord HA
  affiche ces événements (`weekly_planner_event`) en texte lisible fr / en (`logbook.py` : action lancée, en attente
  d'une entité indisponible, action impossible).
- Notifications persistantes : `weekly_planner_<entity_id>_failed` (échec ou indisponibilité prolongée) et
  `weekly_planner_storage` (stockage illisible, § 8).

### 5.9 Vérifier et réessayer (appareil qui ignore un ordre)
- Après un appel réussi d'un segment (pas un one-shot), le moteur compare, **une seule fois**, `VERIFY_SETTLE_S` (8 s) plus
  tard, chaque clé scalaire des `data` de l'action qui est aussi un attribut de l'entité visée (`preset_mode`,
  `temperature`, `brightness`…). Générique : aucune liste de domaines ni de services ; sans clé commune (scène,
  ouvrir/fermer…) il n'y a pas de vérification. Nombres égaux à `VERIFY_TOLERANCE` (0,05) près, texte identique sinon.
- Écart : `verification: pending` (`rt["verify"]`, avec `seen` = valeur réellement lue). Tant que le segment et sa cible
  ne changent pas, à chaque changement d'état de l'entité : attribut égal à `seen` (seuls d'autres attributs ont changé,
  ex. `is_ready`) → l'action est renvoyée (raison `verify_retry`), au plus toutes les `VERIFY_MIN_INTERVAL_S` (60 s) et
  `VERIFY_MAX_TRIES` (10) fois ; attribut devenu égal à la demande → `ok` ; attribut passé à une autre valeur → changement
  **manuel**, `manual`, on ne force jamais (§ 5.3). Changement de segment ou de cible, programme désactivé : état oublié.
- Complète `back_online` (entité `unavailable`, `pending`), sans le remplacer. Un programme sans réapplication ne renvoie
  que ce qu'il avait envoyé. Avertissement `action_not_applied` après le maximum d'essais. Sans entité en attente, aucun
  coût par événement. Statut du programme : `verification` (seulement si présent).

### 5.10 Modes du programme (semaines types)
- Un programme a un ou plusieurs **modes** (Maison, Absent, Nuit, Vacances, Hiver…), chacun avec ses 7 jours d’horaires.
  Les entités, défauts, conditions et priorité restent communs. Les clés internes `profiles` et les identifiants HA restent compatibles.
- Le mode actif se choisit manuellement dans la carte ou le sélecteur HA existant, ou suit une entité générique via
  `mode_source: {entity_id, mappings: {état_brut: id_du_mode}}`. Le choix de la source et des associations est enregistré avec le programme.
- Une source inconnue/indisponible ou un état sans association conserve le dernier mode valide (repli initial : mode configuré puis premier mode).
  Le statut expose l’état courant et la correspondance. Les sources Weekly Planner sont refusées pour éviter les boucles.
- Sous contrôle externe, le sélecteur manuel ne peut pas forcer un autre mode. Repasser en manuel conserve le dernier mode actif.
- Au moins un mode ; le mode actif ne peut pas être supprimé. Les associations vers un mode supprimé doivent être retirées.
- L’activation reste un état d’exécution, hors `revision`. Les changements de mode respectent `reapply` et ne rejouent pas les actions ponctuelles passées (la resynchronisation explicite du § 5.8 est une autre action).
- Les horaires d’un mode inactif sont modifiables sans l’activer. Une édition en cours reste attachée à son mode même si la source change ;
  un mode supprimé à distance ne peut pas recevoir une écriture. Les horaires enregistrés sont conservés lors des modifications des réglages.
- **Vacances est un mode ordinaire**, sans traitement de suspension. L’interrupteur global (`switch.weekly_planner_vacation`) est présenté comme « Suspension de tous les programmes » ;
  son identifiant stable préserve les automatisations existantes.

### 5.11 Jour férié (#54, partie serveur)
- **Priorité (2026-11-13)** : le mode est prioritaire sur le jour férié ; le jour férié ne s'applique qu'au mode actuel : quand le mode change, le nouveau mode applique son propre réglage de jour férié. Une ligne l'explique dans la sous-section « Mode et jour férié » des options ; la carte ne la répète pas (retirée de la carte à la demande du propriétaire, confirmé le 2026-11-14).
- **Rien n'est perdu (2026-11-14, propriétaire)** : désactiver le jour férié d'un mode garde son réglage en mémoire (`off: true`) : le jour normal s'applique, et réactiver retrouve le même réglage. Passer de « Mes propres horaires » à « Mêmes horaires que » garde les horaires propres (`day` à côté de `copy`) ; y revenir les retrouve. Aucune question de confirmation pour ces deux gestes. Un réglage `off` compte comme « pas de réglage » pour le moteur (jour, coupure à minuit, statut).
- **Entité** : facultative, une seule pour la maison, choisie par un administrateur dans les options de l'intégration
  (même chemin que le sélecteur de mode : `store.config`, pas `entry.options`) : `holiday_entity` (domaines `binary_sensor`,
  `input_boolean`, `switch`, `calendar`) et `holiday_invert` (l'entité est « on » un jour **travaillé**, ex. Workday).
  Refusées : les entités de Weekly Planner (`circular_holiday_entity`) et celles qu'un programme commande (appareils, cibles
  explicites, membres d'une scène : `driven_holiday_entity`), contrôle refait à chaque `program/save`, `program/holiday`
  et `label/save`. Avec Workday et « inverser », les week-ends sont aussi fériés (aide affichée ; source conseillée :
  calendrier Holiday). Sans entité, tout est ignoré ; les réglages restent stockés. Un renommage de l'entité garde les
  valeurs stockées ; le choix d'une autre entité relit la valeur du jour et garde celle d'hier.
- **Réglage par mode** : clé facultative `holiday` du profil : absente/`null` (aucun réglage), `{"copy": 0..6}` (référence
  **vivante** à un jour de la semaine, 0 = lundi) ou `{"day": [horaires]}` (journée propre, même forme qu'un jour,
  horaires par appareil permis). Un mode qui en suit un autre n'a pas de réglage propre : il utilise celui du mode copié ;
  « Arrêter de suivre » et la disparition de la source copient aussi le réglage (nouveaux id, graine gardée).
- **Un seul calcul** : `resolver.day_slots(profil, date, is_holiday)` choisit le jour, utilisé par le moteur, l'aperçu,
  le statut et la resynchronisation. Le férié **remplace** le jour de la semaine dans le mode actif (pas de mélange).
  Un programme sans réglage garde son jour normal ; priorités et « le reste du temps » inchangés (le défaut reste au
  programme de plus haute priorité).
- **Hier et demain sont toujours des jours normaux.** Un jour férié va de 00:00 à 24:00 : à côté d'un férié, les
  horaires s'arrêtent à minuit (la veille d'un férié, le férié lui-même, et le lendemain d'un férié connu : la valeur
  d'hier est gardée avec sa date). Un horaire qui ne garde rien avant minuit est ignoré (`holiday_cut` / `too_short`).
  Pas de contrôle de chevauchement entre un férié et ses voisins ; la journée propre est contrôlée seule.
  **Conséquence assumée (propriétaire, 2026-11-12)** : un horaire de nuit (« Fermé 21:00 → 07:00 ») est coupé à minuit la
  veille et le lendemain d'un férié, donc « le reste du temps » part vers 00:00 (fin de l'attente de minuit). Conseil
  documenté : une journée férié propre qui commence à 00:00 avec le réglage de nuit.
  « Ensuite : demain … » ignore un férié possible demain (limite connue).
- **Valeur** : seul le booléen compte (`on`/`off`, inversé si demandé) ; `unavailable`/`unknown`/absente garde la valeur
  connue **pour aujourd'hui** (persistée avec sa date dans le runtime) ; sans valeur du jour, jour normal.
  Réparation `holiday_entity_missing` si l'entité n'existe pas ; un renommage met le réglage à jour.
- **Changement en journée** : anti-rebond de 30 s (`HOLIDAY_DEBOUNCE_S`), un retour en arrière dans ce délai est ignoré ;
  ensuite, chemin d'un changement de mode pour les programmes dont le mode actif a un réglage : état recalculé,
  `reapply` respecté, ponctuels passés de `(last_tick, now]` jamais rejoués, `skip_next` en attente annulé.
- **Minuit** : après minuit local, tant que l'entité n'a pas parlé depuis minuit (puis 30 s sans changement), les ordres
  et ponctuels des programmes ayant un réglage attendent, au plus 2 min (`HOLIDAY_SETTLE_S`) ; à la fin de l'attente la
  valeur du jour est prise, les ordres partent une fois et les ponctuels de l'attente sont exécutés une fois.
  Au démarrage (après la stabilisation de 30 s), la valeur stockée pour aujourd'hui s'applique ; une lecture valide
  différente ne la remplace qu'après le même anti-rebond de 30 s (sans valeur du jour, la lecture est prise aussitôt).
- **Limites connues** : l'attente de minuit retient tous les appareils d'un programme qui a un réglage (même ceux
  partagés avec un programme sans réglage) et dure 2 min quand l'entité confirme sa valeur sans la changer ; l'attente
  n'est pas persistée (un redémarrage pendant l'attente perd les ponctuels de 00:00) ; une bascule juste avant un
  ponctuel du jour normal le laisse partir (anti-rebond) ; `program/holiday` accepte `revision` sans l'exiger, comme
  `program/mode_follow`.
- **Cache** : la clé de `OccurrenceCache` contient les drapeaux du jour (férié, coupé à minuit).

## 6. Actions (un seul modèle pour toute entité)

- Une **action** est :
  - `{"kind": "service", "service": "<domaine>.<service>", "data": {…}, "target_entity_id"?: "…", "data_sources"?: {…}}` :
    le service est appelé avec l'entité en cible ;
  - `{"kind": "scene", "scene": "scene.x"}` : `scene.turn_on`.
- **Cible explicite** : `target_entity_id` (facultatif) fait agir l'action sur une autre entité HA (ex. bouton de position
  favorite via `button.press`) ; services et champs sont découverts sur cette cible réelle ; résumés et journal la nomment.
- **Valeurs dynamiques** : `data_sources[champ] = {entity_id, attribute?, type}` avec `type` ∈ `number | boolean |
  string | native` ; lue juste avant l'appel, prioritaire sur `data[champ]`, sans réaction au changement de la source ;
  source manquante, `unknown` / `unavailable` ou conversion invalide → action refusée, sans repli.
- **Cibles protégées** : `data` ne peut pas contenir `entity_id`, `device_id`, `area_id`, `floor_id`, `label_id`
  (`TARGET_KEYS`), ni `data_sources` ces clés ou `target` (erreur `service_data_target`) ; jamais de redirection de cible
  par les données.
- Toute action vit dans un **réglage**. `resolve_action(programme, entité, réglage)` est **l'unique endroit** qui la
  résout : valeur propre à l'entité si elle existe, sinon action de le réglage ; `None` si le réglage est absente ou
  incompatible avec l'entité.
- Le **sélecteur d'action** de la carte (`frontend/src/services.ts`) propose les services dont la cible accepte
  l'entité (domaine, fonctionnalités prises en charge), avec leur libellé traduit et un champ `ha-selector` par
  paramètre ; les services « techniques » (texte libre ou objet obligatoire) sont masqués ; les scènes HA qui contiennent
  l'entité sont ajoutées.
- **Actions proposées** : `entities[].allowed_services` (liste d'ids `domaine.service`) restreint ce qu'on peut
  choisir pour un appareil (réglages, onglet Appareils) ; les scènes restent permises. Avec `restrict_services: true`
  (défaut des nouveaux appareils), une liste vide signifie **aucune** commande ; sans ce drapeau
  (configurations existantes), une liste vide ou absente garde **toutes** les commandes. Une
  réglage dont le service n'est pas autorisé pour un appareil est incompatible pour lui (ignorée, avertissement).
- Cadre du réglage choisi (dans le panneau Réglages ouvert) : lecture seule ; un crayon ouvre un seul formulaire (nom, couleur, action, valeur pour
  cet appareil). Jamais plus d'une paire Enregistrer / Annuler visible.
- Exemples : chauffage `climate.set_temperature {temperature: 18}` ; volet `cover.set_cover_position {position: 30}` ;
  lampe `light.turn_on {brightness_pct: 60}` ; prise `switch.turn_off` ; aspirateur `vacuum.start`.
- Validation : réglage = service existant (la compatibilité avec l'entité est vérifiée pour les valeurs propres et
  signalée pour les autres) ; un horaire ne peut référencer qu'un réglage qui existe ; un réglage utilisé ne peut
  pas être supprimée (la liste des programmes qui l'utilisent est renvoyée).
- **Couleurs** : chaque réglage a une couleur choisie (palette de 12 couleurs distinctes, choix automatique pour une
  nouvelle réglage) ; barre du jour, barres de la semaine et repères du graphique l'utilisent et affichent le nom si la place le permet.

## 8. Données et stockage

`.storage/weekly_planner` (`Store`, `version` + `minor_version`, `atomic_writes`, écriture différée 1 s, migrations testées).
**Version 3, minor 2** (`STORAGE_VERSION = 3`, `STORAGE_MINOR_VERSION = 2`) ; les versions 1 et 2 sont migrées
automatiquement (voir ci-dessous). Minor 2 (#54) ajoute les clés facultatives `holiday_entity`, `holiday_invert` et
`profiles[].holiday` : un fichier 3.1 se charge tel quel et est réécrit en 3.2 ; un fichier d'un minor **plus récent**
que celui du code est refusé (entrée non chargée, fichier intact, comme un fichier illisible) au lieu de perdre ce
qu'une version ancienne ne connaît pas. Les versions publiées avant le minor 2 ne contiennent pas ce refus : un retour
en arrière se fait en restaurant la sauvegarde. Runtime : version 2 (migration depuis la 1), écriture différée 1 s. Journal : version 1,
écriture différée 5 s.

```text
racine
├─ vacation        : bool
├─ mode_selector?, default_mode? : sélecteur de mode global et mode par défaut (§ 37.2)
├─ holiday_entity? : entité jour férié (§ 5.11) ; holiday_invert : bool
├─ published_schedules : {entity_id: {include_rest: bool = false}} ; vide par défaut, 200 appareils maximum (#95)
├─ labels[]        : id, name (1–30 car.), color, action
└─ programs[]      : id, revision, created_at, name (1–60 car.), icon?, area?, priority (rang ≥ 1, sans plafond ; défaut 10 pour un programme seul ; § 5.4 bis), enabled, reapply,
                     entities[] (1–100) : entity_id, default_label? (id de réglage), label_overrides{ label_id: action },
                                          allowed_services[], restrict_services
                     conditions[] : conditions d'automatisation Home Assistant (YAML brut, § 5.6)
                     mode_source? : entity_id, mappings{ état_brut: id_du_mode }
                     active_profile, profiles[] (1–20) : id, name (1–40 car., unique),
                       days[0..6] : slots[] (≤ 50 par jour) : id, start, end?, conditions[] (≤ 10), color?, label (id de réglage),
                                         entities? (appareils visés, § 8.2), seed? (graine du délai, § 8.2)
                       follows? (§ 37.2, ADR 0002), holiday? : {copy: 0..6, day?: slots[], off?: true} | {day: slots[], off?: true} (§ 5.11)
runtime (`weekly_planner.runtime`) : par entité → segment courant, action en attente, reprises ; par programme → profil actif,
                     skip_at ; `condition_decisions` → décision du jour de chaque horaire à condition (parti ou sauté, purgée après 2 jours, § 5.6) ; `published` → révision et empreinte de chaque planning natif publié (#95) ;
                     `holiday` → {date, on, previous?: {date, on}} : drapeau férié du jour et de la veille (§ 5.11)
journal (`weekly_planner.journal`) : 14 jours glissants, deux sortes d'entrées : segment décidé
                     (`at, entity_id, segment, program_id, slot_id, action`) et action réellement envoyée (`at, entity_id, sent: true, action, reason`)
```
- `start`/`end` : `{"time": "HH:MM"}` (fin jusqu'à `24:00`) ou `{"sun": "sunset", "offset": 15, "earliest": "18:00", "latest": "21:00"}`.
- `action` (d'un réglage ou d'une valeur propre) : `{"kind": "service", "service": "…", "data": {…}}` ou `{"kind": "scene", "scene": "…"}`.
- **Concurrence** : chaque écriture fournit la `revision` lue ; si elle a changé → refus « modifié ailleurs, recharger ».
- **Robustesse** : si le fichier existait mais se charge vide/corrompu (ou version non prise en charge) → **l'entrée ne
  se charge pas** (`ConfigStoreError`, `async_setup_entry` renvoie faux) : aucun programme ne tourne, le fichier n'est
  jamais réécrit, une notification persistante (`weekly_planner_storage`) demande de restaurer
  `.storage/weekly_planner` ; on ne repart jamais de zéro. (Le drapeau interne `read_only` et le bandeau « Lecture
  seule » de la carte existent, mais ce cas n'est pas atteint par une entrée chargée.) **Sauvegarde du fichier avant la
  migration** : copie `weekly_planner.v<N>-backup-<AAAAMMJJHHMMSS>` à côté de l'original ; retour à une version antérieure
  = restaurer la sauvegarde.
- **Renommage / suppression d'entité** : écoute de `entity_registry_updated` → `entity_id` mis à jour partout (y compris
  valeurs propres, cibles explicites, sources de valeurs, scènes et sources de mode, § 17) ; entité supprimée → alerte
  Réparations `missing_entities`, vérifiée au démarrage et à chaque suppression dans le registre (pas à
  l'enregistrement d'un programme, § 21).

### 8.2 Horaires par appareil (`slot.entities`, `slot.seed`) — contrat (#34)

Décisions D1-D7 du 2026-11-01 (`docs/DECISIONS.md`). Pas de migration ni de changement de version de stockage
avant la 1.0 : les deux champs sont facultatifs, les données existantes restent valides telles quelles.

- `entities?: string[]` : appareils (`entity_id` du programme) visés par l'horaire. **Absent = tous les appareils du
  programme**, y compris ceux ajoutés plus tard. Liste vide interdite. Un horaire s'applique à l'appareil E si et
  seulement si le champ est absent ou contient E (`applies(slot, E)` : `slots.py`, `slots.ts`).
- `seed?: string` : graine du délai aléatoire (§ 19), défaut = `id` de l'horaire. Copie à l'écriture : la partie
  gardée garde son `id`, la copie modifiée reçoit un nouvel `id` et le même `seed` (D7).
- **Normalisation (D5)** « ce qu'on voit = ce qui est stocké » : tous les appareils cochés = champ absent, partout
  (enregistrement, retrait d'un appareil, renommage). Retirer un appareil d'un programme le retire de toutes les
  listes dans tous les modes ; un horaire dont la liste devient vide est supprimé. Un programme à un seul appareil
  n'a jamais de liste.
- **Validation serveur** (codes d'erreur) : `empty_slot_entities:<slot>`, `duplicate_slot_entity:<slot>:<eid>`,
  `unknown_slot_entity:<slot>:<eid>`. Chevauchement vérifié **par paires** : refus si deux horaires se chevauchent dans
  le temps ET que leurs appareils visés ont une intersection non vide ; code `overlapping_slots:<eid>` (un appareil de
  l'intersection ; la carte reconnaît toujours le préfixe `overlapping_slots`). Sans aucune liste, le chemin actuel
  est inchangé. `slot_label_incompatible` est un avertissement (`checks.py`), jamais un refus d'enregistrement (D6).
- **Renommage** (`rename_entity`, `registry.py`) : réécrit `slot.entities` dans tous les modes et retire les doublons.
- **Moteur** : `applies` est testé AVANT `resolve` dans `running_slot` (l'arbitrage de priorité ne compare que les
  horaires qui s'appliquent à l'appareil) ; les ponctuels (`_fire_one_shots`, y compris le rattrapage
  `last_tick < start <= now`) parcourent les occurrences rognées PAR APPAREIL ; `_next_action_in` et `used` de
  `checks.py` sont calculés par appareil ; `next_transition` = union des sous-ensembles, aussi pour
  `_program_status` et `skip_next` (la carte dit quel appareil et quelle action sont sautés). Le réglage par défaut
  appartient toujours au programme de plus haute priorité qui contient l'appareil : les listes ne changent que les horaires qui s'exécutent, jamais le réglage par défaut (décision confirmée). Renvoi à
  l'enregistrement limité aux appareils dont le segment ou la cible a changé (D2).
- **Chronologie** (`timeline.py`, API figée) : `place_day(slots, day, tz, sun, *, identity=())` place chaque horaire
  (trié par début, sans rognage) ; `trim(placed)` rogne les chevauchements (le plus tardif perd) ;
  `day_occurrences = trim(place_day(...))`, résultat inchangé pour tous les appelants. Chronologie d'un appareil :
  `trim([o for o in placed if applies(horaire de o, appareil)])`. Cache : occurrences brutes par (mode, programme, jour) ;
  rognage mémorisé par (mode, programme, jour, appareils visés).
- **Aperçu** (`weekly_planner/preview`) : dès qu'un horaire du programme a une liste, la réponse contient un
  `by_entity: {eid: [{slot_id, start, end, ignored, sun}]}` COMPLET (débordement de la veille après minuit compris),
  les horaires portent `entities`, et le niveau principal n'est pas rogné globalement. L'état du programme (`status[pid]`) porte `skip_next_targets: [{entity_id, action, label}]` (appareils et actions sautés par `skip_next`). Un programme sans liste garde
  la forme actuelle (`slots` seul).

### 8.1 Migration 1 → 2 (automatique, testée)
Conversion des anciennes consignes en actions, puis **regroupement en réglages : des actions identiques donnent UNE
seule réglage**, nommée d'après l'action (`18 °C`, `Ouvrir`, `Fermer`, `Position 30 %`, `Allumer` / `Éteindre`
(+ `30 %`), nom de la scène, sinon l'identifiant du service). Couleurs : chaudes pour les températures élevées et
allumer / ouvrir, froides ou grises pour les basses et éteindre / fermer, sinon la palette dans l'ordre.
Quand deux entités d'un même horaire avaient des actions différentes, la première donne le réglage et l'autre garde sa
valeur dans `label_overrides`. Conversion des actions :

| Avant | Après |
|---|---|
| climate température | `climate.set_temperature` `{temperature}` |
| climate preset | `climate.set_preset_mode` `{preset_mode}` |
| climate hvac / off | `climate.set_hvac_mode` `{hvac_mode}` (`off` → `off`) |
| cover open / close | `cover.open_cover` / `cover.close_cover` |
| cover position | `cover.set_cover_position` `{position}` |
| light on | `light.turn_on` avec `brightness_pct`, `color_temp_kelvin`, `effect` quand ils sont définis |
| light off | `light.turn_off` |
| switch, input_boolean, fan on / off | `<domaine>.turn_on` / `<domaine>.turn_off` |
| scène | inchangée |
| mode référencé par un horaire (`by_type`, ex. `cover_closed`, `climate_eco`) | résolu par les modes stockés (exception de l'entité, sinon valeur), puis converti comme ci-dessus |

Défauts : genre `setpoint` ou `mode` → réglage de l'action convertie ; `none` → pas de défaut ; `previous` → pas de
défaut, **un avertissement dans le journal** de HA. Les modes, `force_permanent`, `grace_s`, `main_type` sont supprimés. Les
dérogations persistées dans le runtime sont effacées.

Données réelles de production vérifiées par un test : programme « Bureau » sur `climate.thermostat_bureau` (horaires
de 18 °C, défaut 15 °C → réglages « 18 °C » et « 15 °C ») et programme « Volet du bureau » sur
`cover.bureau_volet_low_speed` (horaires ponctuels `by_type` `cover_closed` / `cover_open` → réglages « Fermer » / « Ouvrir »).

## 9. Entités, services, API, droits

**Entités** : `switch.weekly_planner_<programme>` (attributs `program_id`, `active_profile`, `mode_source_state` et
`mode_source_status` (`matched | unmapped | unavailable`, seulement avec une source de mode), `current_slots`,
`next_change`, `skip_next`, `next_actions`) ;
interrupteur global `switch.weekly_planner_vacation` (identifiant historique conservé par `suggested_object_id`
« Vacation », nom affiché « Suspension de tous les programmes » / « All programs paused », § 5.6) ; appareil « Weekly
Planner » (`integration_type: service`) ; un `select` par programme nommé « Mode {programme} » / « {program} mode »
(clé de traduction `profile`, identifiant unique `<entry>_profile_<programme>` conservé, § 5.10).

**Services** (`weekly_planner.*`) :
- `apply_now` (programme) : envoie l'action en cours aux entités du programme dont le segment en cours appartient à ce
  programme, quel que soit `reapply`, et le dernier ponctuel de moins de 24 h sauf intervention manuelle visible
  (§ 5.8) ; renvoie la liste des entités envoyées et ignorées ;
- `skip_next` (programme) : la prochaine transition du programme n'est pas appliquée (persisté, une seule fois, annulable) ;
- `reload` (admin).

**API websocket** (`weekly_planner/…`) :
- `get` · `subscribe` : instantané `{vacation, labels, programs, status{programme: attributs du switch}, warnings{programme: […]},
  entities{entité: segment, target, suppressed, pending}, read_only, can_edit, card_version, defaults{reapply, priority}}`
  (`defaults` : champ additif, valeurs par défaut du serveur — option `reapply_default`, `DEFAULT_PRIORITY` = 10 — dont la carte
  initialise les nouveaux programmes, avec repli vrai / 10) ; `get` ajoute `is_admin` ;
  `subscribe` renvoie l'instantané à chaque changement ; `can_edit` est calculé par connexion, comme
  `can_edit_conditions` (champ additif, vrai pour un administrateur : écrire des conditions leur est réservé, § 5.6).
- `conditions/subscribe` (#62, lecture seule, ouvert à tous) : abonnement au **feu** des horaires à condition ; pousse
  `{date, programs: {programme: {slots: {horaire: {state, reason?, at}}}}}` quand il change, `state` ∈ `will_start |
  started | false_now | skipped | invalid`, `reason` = `{kind: "false" | "invalid", index, type, entity_id?, detail?}`.
  Au plus une poussée par seconde ; ne relance ni le calcul du plan ni la publication des plannings natifs. Rafraîchi
  quand une entité citée change, à chaque nouvelle décision et chaque minute seulement tant qu'une liste en a besoin
  (modèles, `time`, `sun`, échéances de `for:`).
  Champs additifs (#54) : `holiday_entity` (null = fonction masquée), `holiday_invert`, `holiday_today` (aujourd'hui est
  férié, après anti-rebond ou attente de minuit) ; `status{programme}.holiday` présent seulement quand le férié change la
  journée du programme : `{copy: 0..6}` ou `{own: true}`.
- `program/save` (édition ; `revision` vérifiée) · `program/delete` (édition) · `label/save` · `label/delete` (suppression
  refusée tant qu'un programme l'utilise, erreur `in_use` avec la liste).
- `program/set_enabled` et `program/set_profile` : **ouverts à tous** (comme le switch et le select HA), même avec `admin_only` ;
  `set_profile` est refusé (`invalid`) sous contrôle d'une source de mode.
- `preview {program_id, date? (AAAA-MM-JJ, défaut aujourd'hui), profile_id?}` → `{date, holiday, slots: [{slot_id, start, end, ignored, sun}]}`
  (heures résolues, raison d'ignorance § 5.7 ; `holiday` : la date est aujourd'hui et aujourd'hui est férié, les horaires
  sont alors ceux qui tournent vraiment, § 5.11).
- `program/holiday {program_id, profile_id, holiday: null | {copy} | {day}, revision?}` (#54) : règle ou efface le férié
  d'un mode ; mêmes droits et contrôles que `program/save` (`admin_only`, droits Home Assistant, validation, `conflict`).
  `program/save` sans clé `holiday` dans un profil garde le réglage stocké ; `holiday: null` l'efface.
- `journal {entity_id?, days? (1–14, défaut 1)}` → `{segments: […]}` (les deux sortes d'entrées du journal, § 8).
- Codes d'erreur : `conflict` (révision changée), `invalid` (validation), `unauthorized`, `not_found`, `in_use`, `not_loaded`.
- Codes de validation (dans le message de `invalid`) : `unknown_service`, `invalid_service_data`, `service_not_for_entity`,
  `unknown_label`, `unknown_mode_profile`, `empty_mode_state`, `circular_mode_source`, `duplicate_profile_name`,
  `overlapping_slots`, `random_window_too_short`, `earliest_after_latest`, `service_data_target`, `invalid_random_minutes`,
  `invalid_service_data_sources`, `invalid_holiday` / `invalid_holiday_copy` (forme du férié), « … has its own day off »
  (mode qui suit avec un férié propre). Options : `invalid_holiday_entity_domain`, `circular_holiday_entity`,
  `driven_holiday_entity`, `invalid_holiday_invert`.

**Droits**
- `admin_only` (option globale, désactivée par défaut) : si actif, seule l'édition des programmes et réglages est réservée
  aux admins.
- **Chacun garde ses droits Home Assistant** (propriétaire, 2026-11-21) : Weekly Planner n'ajoute aucun droit. À
  l'enregistrement (réglage, programme, priorités, jour férié), chaque action doit être un appel que l'utilisateur
  pourrait faire lui-même : contrôle (`POLICY_CONTROL`) de chaque entité visée (appareil du programme,
  `target_entity_id`, scène), lecture (`POLICY_READ`) des entités sources, et pour un non-administrateur aucun service
  enregistré comme réservé aux administrateurs (`async_register_admin_service` ou service d'entité `admin_only`).
  Sinon `unauthorized`. Le moteur appelle ensuite les services sans utilisateur (contexte système) : c'est ce contrôle
  à l'enregistrement qui empêche de dépasser ses droits. Limite : un service qui vérifie lui-même les droits dans son
  code (par exemple `verify_domain_control`) n'est pas reconnu ; seules ses entités visées sont contrôlées.

**Avertissements** affichés dans la carte (jamais bloquants), `{entity_id, code, detail}` : `other_program` (autre programme
actif sur la même entité), `automation` (automatisation active qui la vise), `scheduler` (`switch.schedule_*` actif),
`incompatible_label` (réglages ignorées pour cette entité), `missing` (entité absente).

**Options** : `admin_only` ; délai d'alerte `notify_delay_min` (1–1440 min, 30 par défaut) ; `reapply_default` (valeur
proposée aux nouveaux programmes) ; sélecteur de mode et entité
jour férié (`holiday_entity`, `holiday_invert`, § 5.11), regroupés avec lui dans une sous-section « Mode et jour férié » du formulaire (`section` de Home Assistant, dépliée ; sa description dit que le mode est prioritaire sur le jour férié, qui ne s'applique qu'au mode actuel), rangés dans `store.config` et non dans les options de l'entrée. Une modification des options recharge
l'entrée. Instance unique.
**Désinstallation** (`async_remove_entry`) : retrait de la ressource Lovelace, des entités et du stockage.

## 10. Carte `weekly-planner-card`

### 10.1 Configuration de la carte (éditeur visuel)
Options réelles : `title` ; `program: <id>` **ou** `filter: {types: [domaines], area: <zone du programme>, programs:
[ids]}` (`programs` absent = tous, futurs compris ; liste vide = aucun ; intersection avec type et zone) ;
`schedule_view: bars | radial | radial_12h | list | times | compare` (défaut `bars`) ; `show_chart` (défaut vrai) ;
`show_schedule_list` (booléen, défaut faux, #65) : liste « Horaires » (composant `wp-times-day`, lignes ≥ 48 px) sous le
graphique principal et au-dessus des boutons Semaine / Graphique, sur barres, cadran 24 h et 12 h seulement (ni liste
compacte, ni comparateur, ni Horaires du jour) ; toujours visible, sans repli ; une ligne ouvre son horaire par appui long (souris aussi) ou Entrée / Espace, jamais par simple clic (rappel « Gardez le doigt appuyé »), seulement si la
modification est permise ; interrupteur « Afficher les horaires » dans l'éditeur. Éditeur : un seul choix « Programmes à afficher » (plus de question un seul / plusieurs ; `program` toujours lu par la carte, converti en `filter.programs` seulement quand la sélection change) ; selon le nombre de programmes affichés, `list` et `compare` à partir de 2, `bars`, `radial`, `radial_12h` et `times` pour un seul (aucun : toutes les vues) ; une vue enregistrée qui ne convient plus est remplacée au changement de sélection (première vue proposée, note visible) ou, déjà enregistrée ainsi, reste sélectionnée avec une note ; « Afficher les horaires » grisé (raison visible) quand il n'a pas d'effet ; « Ordre de la liste » (et la liste d'ordre personnel) replié sous 2 programmes. La liste des programmes est groupée par type (un repli par type : icône, nom, « x sur y » ; replié sauf les types qui contiennent des programmes choisis).
- [x] #65 liste « Horaires » facultative sous le graphique principal.
`sort: type | area | name | custom` (défaut `type`) et `order: [ids de programmes]` règlent l'ordre de la liste (#55) :
`type` = domaine HA du premier appareil, nommé par HA (domaine brut à défaut), types A→Z dans la langue de la carte,
puis nom ; `area` = pièce du programme A→Z, puis nom, sans pièce ou type inconnu en dernier groupe « Autres » ;
`name` = A→Z ; `custom` = `order`, un identifiant absent va à la fin (type puis nom), un inconnu est ignoré sans
erreur ni réécriture. Petit titre non interactif au-dessus de chaque groupe pour `type` et `area` seulement. Ordre
personnalisé réglé dans l'éditeur (poignée de glissement et boutons monter/descendre). Valeur invalide : défaut.
`chart_collapsed` (défaut vrai) donne l'état initial du graphique. `week_collapsed` (défaut vrai = repliée) donne l'état initial de la semaine sous chaque appareil (toutes les vues) ; le bouton « Semaine » l'ouvre ou la replie, sans mémoire entre deux chargements. Les clés inconnues ou obsolètes (`show_week`,
`show_advanced`) sont acceptées et ignorées ; la semaine est toujours repliable. `show_week_button` (défaut vrai) affiche ou cache le bouton « Semaine » sous chaque appareil de la carte (toutes les vues) ; la semaine de la fenêtre des horaires reste toujours.
Le libellé du champ de vue suit le nombre de programmes choisis (« Affichage d'un programme », « Affichage de plusieurs programmes », « Affichage » si aucun). Éditeur visuel Lovelace : onglets « Affichage de la carte » et « Réglages des programmes » (ce dernier ouvert à tous) ; filtres de types dynamiques (§ 14.12), zone, programmes à afficher (section repliable), vue, graphique.

### 10.2 Consultation (par défaut)
- **Format de l'heure** : toute heure affichée suit `hass.locale.time_format` (aucune option propre à la carte). « 12 » : am/pm (« 7 pm », « 6:05 am ») dans toutes les langues ; « 24 » : « 19:00 » (français : « 19 h », « 6 h 05 ») ; « language » ou absent : selon la langue (français « 22 h », autres Intl). Fin de journée : « 24 h », « 12 am » en 12 h. Graphique : repères « 7 am » en 12 h, moins nombreux sous l'heure. Le stockage et les calculs restent en 24 h / UTC / fuseau du serveur.
- Cinq vues : barres (défaut), cadran 24 h, double cadran 12 h, liste compacte (un programme déplié à la fois, chevron), horaires du jour (§ 10.2.1).
- **Séparation des horaires (#66)** : deux horaires contigus gardent un petit trait de séparation, même avec le même réglage et la même couleur : vertical sur les barres, radial sur les cadrans 24 h et 12 h. Les composants partagés l’affichent aussi dans la fenêtre des horaires et l’édition rapide. Un horaire continu ne reçoit aucun faux trait au découpage à midi du double cadran ; les plages passant minuit gardent leur continuité. Le trait ne prend ni le pointeur ni le focus.

- [x] #66 : horaires contigus de même réglage distingués sur les barres et les deux cadrans ; tests de régression et contrôle navigateur à 360 × 780 et 1400 × 780, clair/sombre.

- **Jour férié (#54, carte)** : le serveur décide (`status[pid].holiday` = `{copy: n}` ou `{own: true}`, présent seulement quand le férié change le jour du programme ; `holiday_today` ; `preview.holiday`), la carte ne recalcule rien (repli : le jour nommé par le statut tant qu'un aperçu n'est pas arrivé). Une ligne sous « Mode : … » (« Aujourd'hui férié : horaires du dimanche » / « Aujourd'hui férié : horaires propres »), masquée quand le jour copié est le vrai jour, une ligne par programme seulement si les textes diffèrent. Barre d'aujourd'hui, ligne d'aujourd'hui de la semaine et vue « Horaires du jour » montrent ce qui tourne ; leur modification directe est désactivée ce jour-là pour les programmes concernés (lignes de la vue « Horaires du jour » non cliquables, bouton « Modifier la journée » actif). Le cache d'aperçus est vidé quand `holiday_today` change. Écran d'horaires : section repliable « Jour férié » (fermée, `aria-expanded`, masquée si `holiday_entity` est nul), placée à la fin du cadre « Horaires », après la liste des horaires et le bouton d'ajout (masquée pendant l'édition d'un horaire ; jamais dans le formulaire d'un horaire, car un jour férié peut contenir plusieurs horaires), un interrupteur « Horaires différents les jours fériés » (`role="switch"`, désactivé écrit `off: true` : le réglage reste en mémoire et le jour normal s'applique, sans question ; réactivé, le réglage gardé revient ; sans réglage, activé écrit `{copy: 6}`, le dimanche) puis deux choix (« Mêmes horaires que : » un des 7 jours, copie vivante, « Mes propres horaires » avec la liste d'horaires habituelle et avertissement « coupé à minuit »), écrite par `weekly_planner/program/holiday` avec la révision ; un mode qui en suit un autre montre celui de sa source en lecture seule. Schémas de la semaine (fenêtre des horaires et bloc « Semaine » de la carte) : quand le mode affiché a un réglage de jour férié activé (et qu'une entité jour férié est choisie), une huitième ligne « Férié » (EN « Off », nom accessible « Jour férié ») est dessinée sous le dimanche avec les horaires du jour copié ou les horaires propres, coupés à 24 h ; elle est en lecture seule. La section s'affiche pour tout mode ouvert, actif ou non (chaque mode a son réglage, comme ses jours de semaine). Passer à « Mêmes horaires que » garde les horaires propres en mémoire. Un jour férié qui copie le vrai jour de la semaine ne remplace rien : ce jour-là, ni verrou ni note. Sous la barre verrouillée, la note dit où changer les horaires : le jour copié (« modifiez le dimanche ») ou la section « Jour férié » (horaires propres).

#### 10.2.0 Comparateur (`schedule_view: compare`, #58)
Vue qui compare tous les appareils de la carte, un jour à la fois (décisions du propriétaire, 2026-11-14, après un prototype).
- Contenu : la ligne « Mode : … » (et la ligne du jour férié sous elle), puis **un seul jour à la fois pour toute la carte** (décision du propriétaire du 2026-11-21, qui remplace la semaine entière du 2026-11-20 : « trop long » sur un téléphone) : une rangée de puces de jours (lundi à dimanche, puis « Jour férié »), **aujourd'hui choisi par défaut**, un seul choix, rien retenu entre deux rechargements ; le jour choisi est montré avec son nom en titre, aujourd'hui en gras ; pas de bouton « Semaine », pas d'en-tête par programme (ni interrupteur ni « Ensuite »), pas de graphique. Puces : `role="radiogroup"` / `role="radio"` + `aria-checked`, une seule dans l'ordre de tabulation (flèches, Début, Fin déplacent le choix en sautant une puce grisée), au moins 44 px de haut, retour à la ligne à 360 px. Aucun élément ne disparaît : la puce « Jour férié » est toujours là ; sans `holiday_entity` ou sans jour férié activé pour un programme de la carte elle est **grisée** (`aria-disabled`, opacité réduite, avec, sous la rangée, un court message **visible** « Aucun jour férié réglé. » lié par `aria-describedby`, texte plein contraste ; ni `title` ni description qui répète le nom) et ne choisit rien ; si elle disparaissait pendant qu'elle est choisie, la vue revient à aujourd'hui.
- Le jour choisi est montré à sa prochaine occurrence (aujourd'hui compris), comme le bloc « Semaine » ; seules les barres d'aujourd'hui portent le trait « maintenant » (l'horloge seulement sur la première barre). Un jour férié en cours : le groupe d'aujourd'hui montre ce qui tourne vraiment.
- Une barre de 28 px par appareil (tous programmes mélangés), le nom de l'appareil devant (une ligne, coupé par « … », nom complet en `title`), lignes de 28 px (plus hautes si le nom tient sur deux lignes), 4 px entre deux barres. Ordre = options `sort` / `order` de la carte (défaut : type puis nom) ; les appareils d'un même programme restent ensemble, dans l'ordre du programme ; en mode `type` ou `area`, un écart supplémentaire de 8 px sépare deux groupes, sans sous-titre ; même ordre pour chaque jour choisi.
- Ouverture (décision du 2026-11-20, règle du 2026-11-15) : une barre ou un titre de jour ouvre **ce jour** dans la fenêtre des horaires (programme et appareil de la barre ; le titre : le premier appareil de la carte pour lequel la modification est permise) par un **appui long de 450 ms** (souris comprise) ou Entrée / Espace, jamais par un simple clic ou toucher, qui affiche seulement l'aide « Gardez le doigt appuyé pour modifier » (une bulle posée sur la barre ou le titre touché, comme sur les barres, 6 s, annoncée par une ligne `role="status"` cachée) ; un clic sans pointeur (lecteur d'écran) ouvre comme Entrée. Mécanisme commun `HoldPress` (`hold-hint.ts`), le même que la liste « Horaires » (`wp-times-day`) ; les barres de la vue Barres gardent le leur. Une ligne et un titre ne sont focalisables (`role="button"`, `tabindex="0"`, nom accessible = appareil + jour + « en pause » ; `aria-description` clé `compare_row_action`) que si la modification est permise (`can_edit`, pas `read_only`, mode non suivi) ; sinon ils sont inertes (`role="img"`, pas de gestionnaire, pas de ligne d'aide) ; la barre d'aujourd'hui est inerte quand un jour férié remplace aujourd'hui. Cibles : titres de jour de 44 px ; barres de 32 px (28 px + la moitié de l'écart de 4 px de chaque côté), jamais superposées : 44 px sur des barres espacées de 4 px obligerait à se chevaucher. Une icône en haut à droite ouvre l'écran intermédiaire « Modifier un programme » (la liste des programmes de la carte ; directement les horaires s'il n'y en a qu'un), puis la fenêtre des horaires du programme choisi. Aucun composant d'édition sur la carte. Sur les autres vues, un simple clic ou toucher n'édite pas : appui long = édition rapide sur place, icône = fenêtre des horaires.
- Programme en pause (`!enabled`) ou tous les programmes suspendus (`vacation`) : barres grisées (`opacity: 0.45`), nom de l'appareil suivi de « en pause » sur une seconde ligne.
- Groupe « Jour férié » (montré par la puce « Jour férié » ; puce grisée sinon), utilisable seulement si `holiday_entity` est réglée **et** qu'un programme de la carte a un jour férié activé pour son mode en cours ; il liste **tous** les appareils : jour férié copié = la barre du jour copié (coupée à 24 h) avec dessous « comme dimanche » (le jour copié) ; horaires propres = la barre seule, sans texte ; appareil sans jour férié = barre vide avec « non configuré » (décision du propriétaire du 2026-11-15, avant : « jour normal »). Une barre (ou le titre du groupe) ouvre, comme ci-dessus, la fenêtre des horaires de son programme, sans jour.
- Échelle des heures une seule fois sous le dernier groupe. Un programme d'un seul appareil fonctionne aussi. Clés : `ce_compare` (« Comparateur » / « Comparison »), `compare_day` (« Jour affiché » / « Day shown »), `compare_day_off_none` (« aucun jour férié réglé » / « no day off set »), `compare_paused` (« en pause » / « paused »), `compare_row_action` (« Ouvre ce jour pour le modifier » / « Opens this day for editing »).

#### 10.2.1 Horaires du jour (`schedule_view: times`)
Vue de **lecture** de la journée d'aujourd'hui ; elle remplace la barre / le cadran du jour (la semaine et le graphique restent en barres).
- Une ligne par **tronçon** déjà calculé pour les barres, triée par instant réel (jour de 23 h ou 25 h compris). Deux niveaux : heure + réglage, puis « jusqu'à … » / « jusqu'à demain … », la règle solaire en toutes lettres (« 30 min avant le coucher du soleil », « 15 min après le lever du soleil », « au coucher du soleil », jamais de signe « − ») et « heure variable, quelques minutes d'écart ». **Fusion** : deux tronçons voisins consécutifs du même réglage (même réglage = même étiquette, pas seulement même nom ; fin = début suivant, comparés à l'instant réel quand il est connu) forment une seule ligne (début du premier, fin du dernier, « Maintenant » si l'un des deux). Un suffixe comme « (2) » vient du nom de l'étiquette lui-même et n'est pas masqué. Jamais de plage pour une heure solaire ou aléatoire : seule l'heure résolue du jour est affichée. Format de l'heure : celui des barres (hors périmètre, issue #53).
- Report de minuit : une ligne « depuis hier 22 h » en tête ; « jusqu'à demain 6 h » sur la ligne de départ. Horaire ponctuel : sans fin, jamais « maintenant ».
- Absents : programme désactivé (comme les barres), horaires ignorés, et tronçons de priorité plus basse entièrement recouverts par un gagnant.
- Repère « Maintenant » (texte + `aria-current`, pas la couleur seule) sur une seule ligne et seulement aujourd'hui.
- Journée vide, **seulement quand l'aperçu est arrivé** : « Rien de prévu aujourd'hui » + « Le reste du temps : {réglage} » ; **aucun bouton** (propriétaire, 2026-11-21) : on ajoute un horaire par l'icône « Modifier » de l'en-tête.
- Lisibilité : tout texte de la vue (détails, « Maintenant », messages, boutons) ≥ 16 px ; gris secondaire = texte du thème mélangé à 75 % avec le fond de la carte (jetons existants), pas `--secondary-text-color`. Bouton visible « Modifier la journée » (même libellé que le bouton de la barre) sous la liste quand l'édition est permise ; les lignes restent touchables, leur infobulle dit « Modifier la journée, {nom} ».
- Plusieurs appareils : onglets comme pour les barres, une liste par appareil. Vraie liste `<ul>` ; une ligne est un bouton (≥ 44 px) **seulement** si l'édition est permise (ni lecture seule, ni mode qui en suit un autre) ; elle ouvre l'écran d'horaires sur aujourd'hui.
- **Heure variable** : l'heure résolue du jour est précédée de « vers » (« vers 7 h 05 », EN « around 7:05 am ») ; la ligne secondaire « heure variable, quelques minutes d'écart » reste. Une ligne reportée d'hier (« depuis hier 22 h ») garde son heure réelle, sans « vers ».
- **Ligne déjà terminée** (aujourd'hui seulement, fin ≤ maintenant, report d'hier compris) : le mot « terminé » (EN « done ») en tête de la ligne secondaire et texte atténué (gris secondaire du thème, contraste ≥ 4,5:1 en clair et en sombre, ≥ 16 px) ; jamais la couleur seule. Jamais « terminé » pour la ligne « Maintenant », un ponctuel (sans fin) ou un autre jour que aujourd'hui.
- **Icône de l'en-tête** (`mdi:calendar-edit`) : toujours présente, comme dans toutes les autres vues (décision du propriétaire du 2026-11-12 : une seule façon d'ouvrir les horaires). Le bouton texte « Modifier la journée » sous la liste est supprimé ; dans la liste compacte, l'icône est visible aussi quand la ligne est repliée ; un appui sur une ligne ouvre toujours la journée quand l'édition est permise.
- Un ancien fichier de la carte retombe sur les barres (valeur inconnue ignorée).
- Une ligne par appareil : **icône, nom du programme, état traduit** (`formatEntityState`), et
  « Ensuite : libellé de la prochaine action + heure » (« demain » si c'est demain ; EN « Next: » ; plus de flèche) ; ligne « Mode : … » quand le programme a
  plusieurs modes ou une source de mode.
- À droite : interrupteur du programme (arrêt confirmé, double envoi bloqué, désactivé en lecture seule), bouton
  calendrier (`mdi:calendar-edit`) qui ouvre l'**écran d'horaires**, badge rouge « Désactivé » sous les contrôles.
- Dessous : barre du jour avec trait « maintenant » (heure du **serveur**), « Semaine » repliable (icône `mdi:calendar-week`, 7 barres, lundi →
  dimanche, chaque nom de jour est un bouton qui ouvre l'écran d'horaires sur ce jour). Aucune commande immédiate (c'est un planificateur).
- La ligne elle-même **n'est pas cliquable** : un appui court au doigt sur une barre ouvre l'écran d'horaires ; un appui
  long (doigt) ou un clic (souris) entre dans l'édition sur place (§ 10.8).
- En-tête : titre, pastille « Tous les programmes suspendus » quand l'interrupteur global est actif. Aucun bouton « Réglages » :
  les réglages se modifient par programme, dans la fenêtre d'horaires (§ 10.3) ; sans titre ni pastille, la carte n'a pas d'en-tête.
- Bandeau « Lecture seule » si le stockage est en lecture seule ; état vide « Aucun programme pour l'instant » ou « Aucun
  programme ne correspond aux filtres » ; bandeau « Modifié · Annuler » 6 s après une édition sur barre.
- Mise à jour : abonnement `subscribe` ; rechargement automatique quand `card_version` change (page au repos), vérifié
  aussi par un `get` toutes les 5 min et au retour de la page visible (`visibilitychange`).

### 10.3 Écran d'horaires et réglages
- **Éditeur visuel Lovelace, onglet « Réglages des programmes »** (tout le monde, sans réserve aux administrateurs) : choix du programme à modifier
  (rubrique « Actions » : « Nouveau programme », « Dupliquer un programme », « Ordre des priorités » ; rubrique « Liste des programmes » : sur petit écran, une bascule **Liste | Aperçu** à côté du titre remplace les lignes par l'**aperçu** (la carte elle-même en liste compacte, `schedule_view: list`, `sort: custom`) sans quitter l'écran, les Actions, « Trier » et « Filtrer » restant visibles ; l'aperçu montre les programmes de la liste (mêmes filtres et même ordre ; tous les programmes, y compris les futurs, sans filtre), édition possible ; sur grand écran il n'y a pas de bascule, l'aperçu occupe la colonne de droite tant qu'aucun programme n'est sélectionné ; le haut de cette colonne porte un titre : « Aperçu » pour l'aperçu, « Réglages » pour l'éditeur d'un programme (sans programme, l'invite « Choisissez un programme » reste) ; rubrique « Liste des programmes » avec deux boutons séparés, chacun ouvrant sa fenêtre : « Trier » (ordre de création par défaut, la copie arrive en bas ; nom ; priorité, rang 1 d'abord ; le tri choisi s'affiche sur le bouton et sert aussi à l'écran « Dupliquer ») et « Filtrer » (type, pièce dont « Sans pièce », appareil, chacun étant une section d'un **accordéon** : en ouvrir une referme les autres, toutes fermées à l'ouverture de la fenêtre, le titre indiquant le nombre de filtres actifs de la section ; une section à un seul choix n'est pas proposée ; un programme passe s'il correspond à l'une des valeurs choisies dans chaque filtre, les filtres se combinent en ET ; compteur « n programmes affichés sur N » ; « Réinitialiser » efface les filtres et garde le tri) ; § 5.4 bis), onglets **Général** (nom, pièce choisie dans une liste : pièces de Home Assistant, pièces déjà utilisées, « Autre pièce… » pour en saisir une ; icône, rubrique « Priorité » avec le bloc repliable « Partage un appareil avec N programmes · passe en 2e », rubrique « Autres paramètres » avec réappliquer, conditions),
  **Appareils** (défaut, actions proposées par appareil avec descriptions HA) et **Modes** (modes, mode actif, source de
  mode et associations repliables) ; création courte (nom + appareils) avec reprise du brouillon ; Annuler / Rétablir
  (Ctrl/Cmd+Z, Ctrl/Cmd+Maj+Z, Ctrl/Cmd+Y) ; supprimer (confirmé). **Dupliquer un programme** est un écran du panneau (liste en radios, puis « Dupliquer ») : la copie s'appelle « Copie <nom> » (« Copie <nom> 2 » si le nom est pris, 60 caractères au plus), garde appareils, réglages et horaires avec de nouveaux identifiants, est enregistrée aussitôt, passe en dernier rang de priorité et apparaît tout en bas de la liste ; l'éditeur n'a plus de bouton Dupliquer.
- **Écran d'horaires** : schéma des 7 jours (reflète le brouillon), sélecteur du mode à éditer, lignes d'horaires (pastille
  de la couleur du réglage + nom) ; formulaire d'horaire (début, fin facultative, jours, pastilles Lever / Coucher,
  décalage, « Au plus tôt à » / « Au plus tard à », délai aléatoire, pas ±15 min, « Appliquer à d'autres jours ») dont la
  section « Action » liste les réglages compatibles en pastilles colorées ; ligne « Le reste du temps » : un réglage ou
  « Rien » ; interrupteur de pause, dupliquer, supprimer (§ 18, confirmé, bouton rouge isolé) ; fermeture par glissement
  vers le bas sur téléphone.
- **Réglages** : modifiés uniquement par programme, dans la fenêtre d'horaires (pas de fenêtre globale sur la carte).
  Toute la gestion (ajouter, modifier, supprimer, remplacer puis supprimer) est dans le panneau **Réglages**. Sous
  l'interrupteur « Programme actif », **Mode** (seulement avec un sélecteur de mode), **Réglages** et **Horaires** sont
  les trois panneaux d'un **accordéon** (propriétaire, 2026-11-21 ; Mode ajouté le même jour) : un seul est ouvert à la
  fois, en ouvrir un referme les autres, et seul le panneau ouvert est modifiable. Le panneau **Mode** contient le choix
  du mode, l'avis « Ce mode n'est pas actif » et les options avancées du mode (suivre un mode, reprendre les horaires d'un
  autre) ; son en-tête montre toujours, ouvert ou replié, le mode ouvert et s'il est actif (« Présent (Actif) »,
  « Absent · pas actif »). L'avis d'un mode qui n'existe plus (`wp-mode-notice`) reste au-dessus de l'accordéon. À
  l'ouverture de la fenêtre, **Horaires** est ouvert, **Mode** et **Réglages** repliés (la configuration des horaires reste l'essentiel) ; exceptions :
  « Ajouter un horaire » de l'écran vide, ou aucun réglage encore (modification permise et fenêtre non ouverte depuis un
  jour), ouvrent **Réglages**. Le panneau **Horaires** comprend les appareils, « Le reste du temps », la liste des horaires
  et le jour férié ; la semaine, le graphique et ses options lui appartiennent aussi et se replient avec lui sur petit écran ; sur grand
  écran (deux colonnes) ils restent affichés à droite quel que soit le panneau ouvert (propriétaire, 2026-11-21 : la colonne
  de droite n'est plus vide quand Mode ou Réglages est ouvert), dans leurs propres cases de la grille. Un panneau fermé garde son en-tête (il ne disparaît jamais) : titre,
  chevron (`mdi:chevron-down` / `mdi:chevron-up`) et un court résumé (Mode : voir plus haut, aussi quand il est ouvert ;
  Réglages : points colorés et noms des réglages, ou « Aucun réglage » ; Horaires : « N horaires », ou « Aucun
  horaire. ») sur une seule ligne, coupé par des points de suspension, le texte complet formant le nom accessible de
  l'en-tête ; tous les en-têtes, ouverts ou fermés, gardent la même hauteur (56 px au moins) ; l'en-tête est un bouton (Entrée / Espace,
  `aria-expanded`, `aria-controls`), le contenu un repli animé `collapse` (sans animation si l'utilisateur la réduit) ;
  l'en-tête du panneau ouvert ne fait rien. Un panneau qui se replie alors que le focus est dans son contenu (mode choisi
  dans sa liste, formulaire fermé) renvoie le focus sur son en-tête. Ordre de tabulation : interrupteur, en-têtes Mode,
  Réglages, Horaires (les contrôles du panneau ouvert après son en-tête), puis Supprimer et Fermer. Ouvrir un autre panneau quand le formulaire ouvert (réglage, horaire ou
  « Le reste du temps ») a des changements non enregistrés demande d'abord, une seule question, avec le composant de
  confirmation existant (« Abandonner les changements… ? », « Oui, les abandonner » / « Non, continuer ») : « Non » garde
  le panneau et la saisie, « Oui » abandonne les changements (non enregistrés) et ouvre le panneau demandé ; sans changement, la
  bascule est immédiate et ferme le formulaire ouvert. Le panneau Mode n'a rien à abandonner : ses choix s'appliquent
  aussitôt. Jamais deux paires Enregistrer / Annuler actives. Choisir un autre mode pose la même question si besoin, puis
  rouvre **Horaires**. Mode non actif : **Horaires** ouvert ; **Réglages** peut
  être ouvert pour consulter, ses contrôles grisés (« Ce n'est pas le mode actif. »). Lecture seule : **Horaires** ouvert ;
  **Réglages** consultable, contrôles désactivés, avis de lecture seule. Cet accordéon remplace le verrou à deux sens du
  2026-11-21 (« Terminez d'abord le réglage. », section Horaires `inert` pendant un réglage, contrôles des Réglages grisés
  pendant un horaire). Règle « un élément ne disparaît jamais » (2026-11-21) : un élément inutilisable reste affiché,
  grisé, `disabled` + `aria-disabled`, avec un message court lié par `aria-describedby` et affiché hors de la zone grisée,
  contraste ≥ 4,5:1 ; helpers communs dans `reason.ts`. Horaire ouvert → un message en tête « Terminez d'abord
  l'horaire. » ; grisés : interrupteur « Programme actif », Ajouter, Supprimer, graphique et ses options, jour férié,
  options du mode, « Toute la semaine », pastilles d'appareils. Autres éléments toujours affichés : « Dupliquer » d'un
  nouvel horaire (« Enregistrez d'abord l'horaire. »), « Reprendre les horaires d'un autre mode » et « Suivre un mode »
  sans choix possible, en lecture seule ou si le mode en suit un autre ; mode non actif : interrupteur, contrôles des
  Réglages, « Le reste du temps » et Supprimer grisés (« Ce n'est pas le mode actif. ») ; dans les sélecteurs de réglage
  du formulaire d'horaire, crayon, corbeille et « Nouveau réglage » grisés (« Les réglages se gèrent dans la section
  Réglages. ») ; corbeille d'un réglage utilisé grisée avec la raison. Lecture seule : l'interrupteur renvoie à l'avis
  de lecture seule. La fermeture de la fenêtre (Échap, fond, croix, glissement) demande confirmation, une seule fois, si
  le formulaire ouvert est modifié. Le formulaire d'horaire et « Reste du temps » ne
  font que choisir un réglage (`readonly-settings`). « + Nouveau réglage » ouvre un mini-formulaire en ligne (nom, couleur de la palette de 12, action par le sélecteur
  générique ou une scène) qui crée le réglage et le sélectionne ; pour le réglage choisi, « Valeur pour cet appareil »
  modifie la valeur propre de l'appareil (même sélecteur) avec « Revenir à la valeur commune ».
- **Supprimer un réglage** : à côté du crayon du réglage choisi, une corbeille (`mdi:delete-outline`, cible 48 px, clavier
  natif) demande confirmation en phrase simple (« Il disparaît pour tous les appareils », le réglage étant global).
  Tant qu'un horaire, un défaut ou une valeur propre d'un programme l'utilise, aucun bouton de suppression : la phrase
  nomme les programmes concernés (`labelUsers`) ; un refus serveur `in_use` (§ 9) affiche le même message. Après
  suppression, la carte reste à jour par l'abonnement et le formulaire d'horaire n'a plus de réglage choisi (à rechoisir).
  Absente de la bande sous une barre (choisir sans configurer, § 24.1 bis).
- Sélecteurs HA publics (`ha-selector`, icône) si disponibles ; modales maison ; fr + en.

### 10.4 Graphique (tous les appareils)
SVG maison, un jour (précédent / suivant).
- **Données** : historique HA de l'entité sur le jour. Valeur numérique → **courbe** : climat `current_temperature`
  (mesurée) et attribut `temperature` (réglée), volet `current_position`, lumière luminosité en %. Sinon → **bande d'états**.
  Le tracé dépend du **rôle** de la série : une valeur **réglée ou demandée** (position du volet, luminosité, consigne
  « Demandé à l'appareil ») est un **escalier** : l'historique HA n'enregistre qu'un changement, donc la valeur reste
  constante jusqu'au point suivant (horizontale), saute à l'heure du changement (verticale), et la dernière valeur est
  tenue jusqu'à « maintenant » ; jamais d'oblique, elle inventerait un mouvement progressif. Une valeur **mesurée**
  (« Valeur mesurée » : `current_temperature`, capteur numérique) reste une **ligne continue passant par les points
  enregistrés**, puis tenue jusqu'à « maintenant ».
- **Actions prévues** : repères aux heures prévues, avec la valeur quand l'action en contient une
  (`temperature`, `position`, `brightness_pct`).
- **Maintenant** : trait vertical sur le jour courant.
- **Navigation et zoom de l'axe du temps** (état propre à la vue, non mémorisé, remis à zéro au changement de jour ou d'appareil ;
  maths pures dans `chart-zoom.ts`) : fenêtre `[de, à]` en minutes réelles, minimum 30 min, largeur maximale égale à la durée réelle
  du jour initial (23, 24 ou 25 h). Elle peut défiler continûment vers les jours précédents et suivants, à largeur conservée.
  Téléphone : un doigt fait glisser horizontalement, deux doigts pincent pour zoomer ; `touch-action: pan-y` garde le défilement
  vertical de la page. Souris : glisser = parcourir, Maj + glisser = sélectionner une plage à zoomer ; Ctrl + molette zoome autour
  du pointeur ; double clic = retour au jour sélectionné. Pavé tactile : défilement horizontal. Clavier : `+`, `-`, flèches, `0`.
  Dates et boutons période précédente/suivante toujours visibles ; « Revenir au jour sélectionné » (44 px) quand la fenêtre diffère.
  Chaque jour visible charge ses propres prévisions par appareil et son historique plafonné à maintenant ; modèles de jours locaux
  décalés par leurs bornes UTC réelles, caches bornés, réponses obsolètes ignorées. Graduations adaptées, date aux passages de minuit.
  Les données hors fenêtre sont coupées (clip), jamais déformées ; « maintenant » apparaît seulement s'il est dans la fenêtre.
- **Toucher** : ouvre l'historique HA de l'entité pour la période affichée (`/history?entity_id=…&start_date=…&end_date=…`, navigation HA :
  `history.pushState` + événement `location-changed`). Après un geste, aucun historique ouvert ; avec une fenêtre déplacée ou zoomée,
  le clic attend 300 ms pour permettre le double clic.
- **Changements manuels (affichage seulement)** : en **rouge** (`var(--error-color)`). Source : le journal de bord HA
  (`logbook/get_events` sur l'entité et le jour). Un changement d'état est **manuel** quand l'entrée porte un
  `context_user_id` (action d'une personne dans l'interface), ou n'a aucun contexte et ne correspond à aucune
  décision ou action de Weekly Planner (`weekly_planner/journal`, même entité, ± 1 min ; les anciennes entrées de décision comptent aussi) : action sur l'appareil lui-même.
  Les changements venant d'une automatisation ou d'un script ne sont pas manuels.
  Courbes : le tronçon réglé à la main, du changement jusqu'à la prochaine action prévue ou au changement suivant, est tracé en rouge.
  Bandes : la période manuelle est une bande rouge.
  **Limite** : le journal de bord ne contient que les changements d'**état** ; un réglage qui ne change que
  les attributs (consigne d'un thermostat resté en « chauffe », luminosité d'une lampe déjà allumée) n'y figure pas :
  ils sont repérés seulement par l'écart avec les actions de Weekly Planner (± 1 min), sans pouvoir dire qui les a faits.
  **Le moteur n'est pas concerné.**
- **Valeur prévue en escalier** : pour toute action numérique, ligne horizontale par palier dans la couleur de son réglage, raccords verticaux fins, retour à la valeur par défaut (aussi avant le premier horaire et jusqu'à la fin du jour) ; point plein + valeur au début de chaque horaire ; cercle creux seulement là où la valeur revient vraiment au défaut (fin d'une suite d'horaires contigus). Actions non numériques : bandes colorées nommées dans une rangée « Programme » sous les courbes, y compris le défaut actif, alignées au zoom et au déplacement multijours ; noms tronqués avec texte complet au survol. Les repères restent.
- **Activité réelle** : pendant chaque période où l'appareil était actif d'après l'historique déjà chargé, et jusqu'à « maintenant », une bande translucide (28 %) sur toute la hauteur du tracé avec un liseré plein de 3 px le long de l'axe des heures, dans une seule couleur (`--wp-active-color`, sinon la couleur principale du thème), dessinée sous les courbes. Indépendante des réglages en vigueur (une activité hors de tout horaire est montrée aussi), au moins 3 px de large. Actif : climat = `hvac_action` (chauffe, refroidit, déshumidifie…) sinon consigne − mesure > 0,3 °C (< −0,3 °C en mode froid) ; lumière, prise, ventilateur, interrupteur = `on` ; volet = `open` / `opening` / `closing` (ouvert ou en mouvement) ; aspirateur = `cleaning` / `returning` ; lecteur = `playing` ; le reste = ni `off`, `idle`, `unavailable`, `unknown`, `docked`. Appareils à bandes : même bande, par-dessus les bandes d'état. Légende « En marche ou ouvert » (même pastille que la bande : bloc translucide + liseré) seulement si une bande est dessinée.
- **Légende minimale** : « Mesuré », « Réglé » (courbes), « Prévu », et « Manuel » en rouge ; aucune couleur inexpliquée.

### 10.5 Exigences transverses
360 px (Galaxy S22) et ≥ 1400 px ; thèmes clair/sombre ; clavier ; fr/en ; zéro erreur console ; le moins de texte possible.
Clavier : les barres se focalisent avec Tab, Entrée ou Espace lance l'édition (ouvre le jour en lecture
seule) ; Échap ferme toujours la fenêtre ouverte la plus récente, même si le focus est retombé sur la page, et le
focus revient à l'élément qui l'avait ouverte ; boutons de jour ≥ 44 px.

### 10.6 Livraison du JS
Lit + TypeScript, bundle `custom_components/weekly_planner/frontend/weekly-planner-card.js` (non commité : construit à la
release dans `weekly_planner.zip`, que HACS installe ; absent = avertissement au journal, ni ressource ni panneau, les
programmes tournent, #63). Servi par
`async_register_static_paths` ; **ressource Lovelace** (mode storage) avec `?v=<hash>` ; `add_extra_js_url` seulement
en mode YAML ; garde `customElements.get()` avant `define`.

### 10.7 Principes d'interface (mode simple)
Persona « Mamy », écran 360 × 780, vocabulaire sans jargon, cibles tactiles ≥ 48 px, suppression toujours confirmée et
séparée d'Enregistrer / Annuler. La carte n'a aucune commande immédiate.

### 10.8 Édition directe sur les barres
Barre « Auj. » et sept barres de la semaine, doigt et souris (événements pointeur, `touch-action` géré, clavier).
- **Entrer** : appui long ~450 ms (doigt) ou clic (souris) ; la barre passe à ~44 px et chaque frontière reçoit une poignée
  (zone ≥ 44 px, la plus proche du doigt gagne). **Sortir** : toucher à côté ou Échap. Un appui court au doigt ouvre toujours l'écran d'horaires.
- **Glisser** : bulle d'heure (pas de 15 min), bornée par les frontières voisines, une frontière solaire devient une heure fixe ;
  un repère ponctuel (sans fin) est une poignée unique. Clavier : flèches ±15 min sur la poignée sélectionnée.
- **Enregistrer** au relâcher, **pour ce jour seulement** (jour de la semaine de la date dans le profil actif) ; changement refait sur les
  données COURANTES, un conflit de révision est retenté une fois, jamais de « rechargez ». Bandeau « Modifié · Annuler » ~6 s ;
  « Annuler » remet les horaires précédents de ces jours. Deux horaires voisins de même réglage (fin == début) sont fusionnés.
- **Sélection** (toucher un horaire ou un trou) : bande sous la barre (affichée dès que la barre est en édition : sans sélection, ou pendant la question « Cet appareil / Tous », ses boutons et ses réglages sont grisés avec la raison « Touchez un espace vide ou un horaire dans la barre au-dessus. » / « Répondez d’abord à la question. » ; seul le glisser d’une plage la masque, voir plus bas) : « Rien », « Couper en deux »
  (`mdi:arrow-split-vertical`, libellé visible, groupe « dans le temps » ; coupe au milieu, pas de 15 min : la partie gauche garde le réglage, la partie droite devient « Rien ») et « Copier vers… » (`mdi:content-copy`, groupe « sur d'autres jours »), chacun avec `title` / `aria-label` explicites, puis les réglages compatibles (choix seulement, sans crayon). Copie : pastilles Lun…Dim sans le jour courant ;
  sans chevauchement la copie est directe ; sinon petite fenêtre listant les jours en conflit, chacun « Remplacer » (défaut) ou
  « Ne pas copier ce jour ». « Remplacer » rogne ou coupe les horaires existants autour de la plage (mer. 8 h 45–17 h 18 °C + copie de
  12–14 h 19 °C = 8 h 45–12 h 18 °C, 12–14 h 19 °C, 14–17 h 18 °C).
- **Déplacer une plage entière** (mode édition) : glisser le corps d'une plage (ou appui long de 450 ms sans bouger, y compris sur la zone des poignées,
  puis glisser ; ou appui long qui ouvre l'édition puis glisser sans lever le doigt). Même durée, pas de 15 min, bornée au jour et aux plages voisines
  (touche, ne traverse pas), enregistrée au relâcher avec « Annuler ». Sur une autre barre de jour du **même programme et du même appareil** (vue Semaine :
  la bande de sélection est masquée pendant le glisser pour que les autres jours restent visibles ; la barre visée est cernée en pointillé, la bulle
  indique « Jour hh:mm ») : la plage quitte son jour seulement et arrive à la même heure ; chevauchement sur le jour visé = refus avec message, jamais de
  remplacement silencieux. Heure solaire : décalage (`shiftTimeSpec`, devient fixe au-delà de ±240 min) ; refus avec message pour un ponctuel (poignée
  ronde), une plage qui passe minuit, une heure solaire avec limites (`earliest`/`latest`). Hors périmètre : déplacement d'un appareil à l'autre. `moveSlotBy`, `moveToDay`, `moveRefusal`.
- **Logique pure** (`edits.ts`, tests vitest) : `moveBoundary`, `splitAt`, `setLabel`, `removeSlot`, `copyConflicts` / `copyToDays`, `mergeAdjacent`.
- **Icônes solaires** : `mdi:weather-sunset-up` / `-down` à la position de toute frontière ou repère dépendant du soleil.
- **Trait « maintenant »** : icône `mdi:clock-outline` (12–14 px) centrée au-dessus, hors de la barre, `aria-label` « Maintenant » ; aussi sur le graphique.
- **Renommer un réglage sur place** (panneau Réglages de l'écran d'horaires) : crayon `mdi:pencil`, nom + couleur + action, `weekly_planner/label/save`, « Partagé » si utilisée ailleurs.
- **Mise à jour automatique de la carte** : `card_version` dans `get` / `subscribe` ; différent de celui du bundle chargé et page au repos → rechargement
  unique (mémorisé dans `sessionStorage`) ; `get` interrogé aussi toutes les 5 min et au retour de la page visible.
- Les éditions sur barre, les reprises de conflit et « Annuler » restent attachées au mode d'origine (§ 17) ; la
  fenêtre de conflit de « Copier vers… » bloque Échap tant qu'elle est ouverte.
- **Astuce** « Gardez le doigt appuyé pour modifier » : affichée aux 5 premiers appuis courts pendant 6 s, compteur par appareil (§ 21.2).

## 11. Compatibilité

Weekly Planner est générique : aucun traitement propre à une intégration (Versatile Thermostat, Evohome et Adaptive
Lighting sont programmés comme n'importe quelle entité). Une entité pilotée par une autre intégration se programme
comme n'importe quelle autre ; les **pilotes concurrents** sont signalés (§ 9).

## 12. Qualité, outillage, publication

- Arborescence : `custom_components/weekly_planner/` (moteur, store, websocket, switch, services, traductions,
  `brand/icon.png`, `frontend/`), `frontend/` (sources TS), `tests/`, `dev/`, `scripts/`, `docs/`.
- Dev : `dev/docker-compose.yml` (`ghcr.io/home-assistant/home-assistant:2026.10.x`), entités `demo` + `template` par
  type (dont un thermostat « lent » qui confirme après 2 min et un volet qui bouge 90 s), montage de l'intégration.
- Python des tests aligné sur HA (3.14, via `uv`) ; `pytest-homeassistant-custom-component` aligné 2026.10 ; temps simulé.
- `manifest.json` : `dependencies` = `http`, `websocket_api` ; `after_dependencies` = `frontend`, `logbook`, `lovelace`,
  `repairs` ; `single_config_entry: true`.
- CI (`.github/workflows`) : `hacs/action`, `hassfest`, pytest, et pour la carte `tsc --noEmit`, vitest et build.
  Release (`release.yml`) : construit la carte, emballe et contrôle `weekly_planner.zip` avant de créer la release ;
  version finale depuis `main` (latest), pré-release bêta `X.Y.Z-beta.N` lancée à la main depuis toute branche. Pas de test Playwright ni de lint de la carte en CI.
- `hacs.json`, `manifest.json` (`domain`, `name`, `version`, `documentation`, `issue_tracker`, `codeowners`,
  `config_flow`, `iot_class: calculated`, `integration_type: service`, `dependencies: [http, websocket_api]`).
- Docs : README (en) + `README.fr.md`, captures, CHANGELOG ; releases GitHub. Dernière release GitHub : `v0.7.10` ;
  les versions suivantes ne sont ni taguées ni publiées, `main` est derrière `develop` ; pas de `1.0.0` (§ 21).
- Garde-fous de qualité : couverture Python (`pytest --cov`, plancher 85 %, mesuré 87-89 %) et carte
  (vitest, planchers 49 / 78 / 45 / 49 pour instructions / branches / fonctions / lignes) ; tests de mutation
  informatifs (mutmut, StrykerJS, `mutation.yml` hebdomadaire, jamais requis, modules purs seulement) ; budgets de
  performance (`tests/test_performance.py`, `tests/test_latency.py`, `frontend/src/__tests__/performance.test.ts`,
  médianes via `scripts/bench.py`) : comptes d'opérations déterministes et temps jugés sur le meilleur de N essais.
- Contribution assistée : consignes communes dans `AGENTS.md` ; notes de contexte locales facultatives dans
  `PROJECT_MEMORY.md` (ignoré par Git), utilisables avec différents outils d'IA.

## 13. Définition de « fini » (v1)

1. **Tests automatiques verts** : `uv run --group test pytest -q` et, pour la carte, `tsc`, vitest et build. Scénarios du § 14.9 ; tests Python : `test_timeline`,
   `test_resolver`, `test_engine`, `test_engine_more`, `test_actions`, `test_action_sources`, `test_action_targets`,
   `test_mode_sources`, `test_random_times`, `test_migration`, `test_websocket`, `test_config_flow`, `test_qa_regressions`.
2. **Test réel en prod** (copie par script) ≥ 3 jours sur le banc d'essai :
   début, fin, action par défaut, action ponctuelle, changement de mode (manuel et par source), redémarrage de HA (avec
   accord), entité rendue injoignable (désactivation temporaire de l'entité), entrées du journal de bord vérifiées
   une à une.
3. **Vérification visuelle** selon `docs/controle-visuel.md` (360 px et ≥ 1400 px, clair/sombre, chaque modale, glisser,
   copie, modes, graphique, clavier) ; zéro erreur console ; temps de rendu mesuré.
4. CI verte ; puis installation propre via HACS (dépôt personnalisé ; le dépôt est public) et désinstallation propre.

## 14. Tâches

### 14.4 Carte
- [ ] Responsive, thèmes, clavier, fr/en, mesure de rendu

### 14.6 Documentation et publication
- [ ] Refaire toutes les captures d'écran avec l'interface finale avant la v1.0.0 (guide, atlas, wiki)
- [ ] Renuméroter l'atlas des écrans (`wiki/SCREENS.fr.md`, `docs/SCREEN_INVENTORY.md`, noms des images, wiki) au moment de la v1.0.0 (des trous de numérotation sont admis d'ici là)
- [ ] Tags / releases des versions suivant `v0.7.10` (non taguées, `main` derrière `develop`), puis `1.0.0` (§ 21)
- [ ] Installation propre via HACS vérifiée, demande d'inclusion dans la liste HACS par défaut (§ 21)

### 14.7 Validation réelle (banc d'essai)
- [ ] Déploiement en prod par script — *le script existe (§ 12) ; aucun déploiement de version finie n'est consigné
      dans le dépôt, à confirmer par le propriétaire*
- [ ] Test réel déroulé ≥ 3 jours (§ 13, § 21)
      *en cours — le propriétaire indique que les tests réels sont OK à ce jour (2026-10-31) ; durée ≥ 3 jours et version testée non consignées*

## 15. v2 (hors périmètre)
- Import des programmes `scheduler-component` (`.storage/scheduler.storage`, version 3) — nécessite plages ponctuelles et défaut « rien » (présents en v1).
- Import des automatisations HA à déclencheur horaire / solaire (conversion assistée ; l'automatisation d'origine est désactivée, pas supprimée).
- Droits par rôle / utilisateur / profil.

## 16. Décisions de comportement
- Programme activé / HA redémarré **hors plage** : l'action par défaut est appliquée tout de suite (si `reappliquer`, § 5.5, S38).
- Profils (modes) par programme (§ 5.10).
- `admin_only` **désactivé** par défaut ; droits par rôle / utilisateur / profil en v2.

## 16 bis. Comportements entre programmes
- Un programme désactivé libère ses entités (son défaut ne vaut que pour sa propre désactivation) ; Vacances : défaut du plus prioritaire, une fois (§ 5.4). « Vacances » désigne ici l'interrupteur global « Suspension de tous les programmes », pas le mode Vacances (§ 5.10).
- Une action ponctuelle est sautée si un programme plus prioritaire est dans un horaire pour cette entité (§ 5.2).
- Avec `admin_only`, un non-admin garde la lecture, les interrupteurs (`program/set_enabled`) et le mode (`program/set_profile`) ; rôles en v2 (§ 9).

## 17. QA follow-up

- [ ] Complete a browser visual/interaction regression pass on the local test instance; production validation remains separate.

- [ ] Broader architecture/module refactoring remains outside this focused correction batch.

## 19. Daily random time windows

Each start or end TimeSpec may include optional `random_minutes`, an integer from 0 to 240. Absent/zero preserves the existing time exactly. The form offers a per-boundary checkbox and defaults to 15 minutes when enabled; the user can set 1–240 minutes or disable it explicitly. This is a delay after the configured time, never an advance.

Resolve the configured local fixed time or solar event/offset/bounds first, using the existing DST rules; a solar time keeps its exact minute (seconds truncated, no step rounding). Add an integer elapsed-minute delay in UTC. A solar `latest` remains a true cap after the delay. Overnight selection is based on the original boundaries, before jitter; the occurrence retains its original local date even if its delayed action falls on the next day.

The daily draw is derived from stable program, profile, slot, original local occurrence date and boundary identity. Recalculation, preview, restart and all entities of the same slot share the same draw. Different days have independent deterministic draws, which may coincidentally be equal. No additional polling, timer per slot, persistent random state or device-specific rule is introduced.

For fixed-time ranges, reject settings whose maximum start delay would leave less than five minutes before the earliest end. Validate the full possible occupied intervals across the week, including midnight and Sunday/Monday, rather than one sampled draw. Existing seasonal solar/DST invalid-occurrence handling remains in force. The single resolved schedule remains the source for engine and preview.

## 20. Solar time limits

Un début ou une fin solaire (lever / coucher) accepte déjà `earliest` et `latest` (heures `HH:MM`, minute libre). Le formulaire d'horaire les expose : deux champs d'heure facultatifs « Au plus tôt à » / « Au plus tard à » sous les pastilles Lever / Coucher, chacun avec un bouton pour retirer la limite. Ils n'apparaissent que pour une heure solaire. **Placement (2026-11-13)** : le formulaire d'horaire s'ouvre sur les **Jours** (pastilles Lun…Dim et raccourcis Tous les jours / Semaine / Week-end), puis les heures de Début et de Fin, puis le repli « Options avancées » ; ce repli contient, par frontière (Début, Fin), les pastilles Lever / Coucher avec leurs limites et le délai aléatoire, et s'ouvre d'office si l'horaire utilise déjà une heure solaire, un délai ou une limite. Le sélecteur de mode de la fenêtre reste actif pendant l'édition d'un horaire : choisir un autre mode l'abandonne, après confirmation s'il y a des changements non enregistrés. Résolution inchangée : décalage, puis limites, puis délai aléatoire (la limite « après » plafonne aussi le résultat).

Les limites survivent au changement de décalage, au délai aléatoire, au passage lever/coucher, au regroupement et à la duplication ; revenir à une heure fixe ou glisser une barre vers une heure exacte remplace la définition, comme avant. Une limite « avant » postérieure à « après » est refusée dans le formulaire (message clair) et par le serveur (`earliest_after_latest`) ; des limites égales sont acceptées.

## 21. Écarts connus et travaux ouverts

Relevés en comparant cette spec au code ; les points cochés sont clos (§ 22), les autres restent **non faits**. La preuve
indique où le vérifier.
Les cases encore ouvertes du § 17 restent ouvertes et ne sont pas répétées ici, sauf mention.

### 21.3 Publication et validation réelle
- [ ] Installation propre via HACS (dépôt personnalisé) vérifiée, désinstallation propre, puis demande d'inclusion dans
      la liste HACS par défaut.
- [ ] Test réel ≥ 3 jours sur le banc d'essai (§ 13, point 2).
      *en cours — le propriétaire indique que les tests réels sont OK à ce jour (2026-10-31) ; durée ≥ 3 jours et version testée non consignées*
- [ ] Stratégie de tags / releases : dernier tag et dernière release GitHub `v0.7.10` ; `main` est derrière `develop` ; pas de `1.0.0`.
- [ ] Refonte des modules / de l'architecture (`engine.py` ~36 ko, `weekly-planner-card.ts` ~29 ko) : hors du périmètre
      des corrections actuelles (§ 17), à planifier séparément.

## 22. Valeurs par défaut, réparations et nettoyage

- [ ] Passe visuelle (tâches 12/13 de la revue), tags / releases, HACS, test réel, `docs/controle-visuel.md` : hors de cette version.

## 23. Passe visuelle, performance et garde-fous qualité

- [ ] Stratégie de tags / releases, installation HACS, test réel ≥ 3 jours (en cours), icône « maintenant » sur ligne longue à 1440 px, survivants de mutation de `validation.py` : hors de cette version.

## 24. Panneau de la barre et ordre de l'écran d'horaires

Décisions du propriétaire du 2026-10-31, implémentées (§ « décisions » : `docs/DECISIONS.md`).

### 24.2 Écran d'horaires d'un programme (§ 10)
- *Interprétation à confirmer : « réglages » = la ligne « Le reste du temps ».*

## 25. Légende du graphique et modale à deux colonnes

Décisions du propriétaire du 2026-10-31, statut **implémenté** (§ « décisions » : `docs/DECISIONS.md`).

### 25.1 Légende du graphique du jour (§ 10.4)
- [ ] Vérifier en 360 px et ≥ 1400 px, clair et sombre (non testé en navigateur ; tests CSS seulement).

### 25.2 Modale d'horaires sur ordinateur (§ 10.3)
- [ ] Vérifier en navigateur à 360 px, 820 px et ≥ 1400 px, clair et sombre, sans erreur console (non testé en navigateur par l'implémentation ; tests CSS et ordre du DOM seulement).

---

## 26. Corrections du contrôle visuel (écouteur de démarrage, défilement)

Corrections issues de `docs/CONTROLE_VISUEL_0.20.md`.

- [ ] Non testé : ordre de Tab jusqu'à Supprimer ; édition d'un autre mode ; vérification en navigateur de la correction de défilement.

---

## 27. Graphique sous le schéma hebdomadaire

Demande du propriétaire (2026-10-31) : « graphique sous le schéma en mode modal, également dans la vue dashboard (modale fermée) sous le schéma hebdomadaire, avec un bouton collapse ».

- [ ] Vérifier le thème clair et un programme multi-appareils (non testé).

## 28. Anomalies connues du contrôle visuel

Demande du propriétaire (2026-10-31) : « Corrige les bugs connus » (`docs/CONTROLE_VISUEL_RESULTATS.md`).

- [ ] Non rejoué dans le navigateur : toutes ces corrections (pas d'instance de développement isolée pour ce correctif).

## 29. Graphique du jour : bande « En marche ou ouvert »

- [ ] Vérifier sur l'instance réelle (« Volets – Salle de bain », « Bureau »).

## 30. Horaires indépendants par appareil (#34)

Demande de changement : https://github.com/movrack/ha_weekly_planner/issues/34. Contrat : § 8.2 ; décisions D1-D7
(`docs/DECISIONS.md`, 2026-11-01). Ordre : lot 0, puis 1, 2 et 4 en parallèle, puis 3, puis 5, puis 6.

- [ ] À vérifier sur l'instance réelle après déploiement : le cas du propriétaire à 07:00 et 22:00 (heure réelle).

## 31. Édition directe des vues circulaires (#35)

- [ ] Vérification sur téléphone tactile réel et viewport exact 360 × 780 px.

## 32. Navigation continue du graphique (#36)

- [ ] Vérification intégrée Home Assistant complète et téléphone tactile réel (viewport exact 360 × 780 px).

## 33. Sources complémentaires du graphique (#37)

Plan détaillé : [PLAN_CHART_SOURCES.md](PLAN_CHART_SOURCES.md).

- [ ] Navigateur Home Assistant réel en 360 × 780 px et bureau, clair/sombre ; téléphone tactile physique (suivi détaillé dans le plan).

## 35. Alignement du graphique et du schéma

Plan détaillé : [PLAN_CHART_ALIGNMENT.md](PLAN_CHART_ALIGNMENT.md).


## 37. Demandes à clarifier (propriétaire, 2026-11-07)

Ces trois demandes sont **non implémentées**. Chaque point ci-dessous reste une question ouverte : ne rien coder avant la réponse du propriétaire, puis enregistrer la décision dans `docs/DECISIONS.md`.

### 37.1 Mettre un programme en pause (1 jour, 7 jours, x jours)
- [x] Bouton « Mettre en pause » avec trois durées : 1 jour, 7 jours, un nombre de jours libre (1 à 365), plus « Indéterminé » (backend et interface de la carte faits).
- Comportement décidé (2026-11-07, `engine.async_pause`) :
  - Portée : un seul programme ; la pause est l’état « suspendu » existant (`enabled: false`, défaut appliqué une fois aux appareils libérés) plus `paused_until` (UTC ISO, dans la configuration, miroir YAML compris). Les autres programmes, le mode Vacances et l’interrupteur global ne sont pas touchés.
  - Reprise (fin de pause, reprise manuelle ou programme réactivé) : un ponctuel, ou le début d’un horaire avec réglage de fin, dont l’heure est passée pendant la suspension n’est jamais rejoué ; ceux dont l’heure arrive à partir de la reprise partent normalement. Un bouton, un `input_button` ou une scène à l’état `unknown` (jamais activé) est activé.
  - Début : maintenant ; fin : exactement 1, 2, 7 ou 14 × 24 h plus tard ; toute autre durée est refusée. Pauser un programme déjà suspendu change seulement l’échéance.
  - Reprise automatique à l’échéance (un minuteur par programme), même après un redémarrage (échéance passée : reprise à la fin de la stabilisation) ; chemin identique à une activation manuelle, l’état voulu est réappliqué.
  - Activer ou désactiver à la main (interrupteur, carte, `set_enabled`) efface l’échéance ; annuler = activer. Une désactivation manuelle est une pause sans fin.
  - API : `weekly_planner/program/pause` `{program_id, days: 1..365|null}` (`null` = reprendre), services `weekly_planner.pause` et `weekly_planner.resume` ; `paused_until` dans chaque programme et dans `status[id]` du snapshot et les attributs de l’interrupteur.
  - Carte (fait) : l’interrupteur ouvre un choix de durée (1 jour, 7 jours, x jours, Indéterminé) ; « Pause jusqu'au <jour date, heure> » remplace « Désactivé » / « À l’arrêt » ; reprendre = remettre l’interrupteur, sans confirmation ; mêmes droits que l’interrupteur.

### 37.2 Mode global choisi par un sélecteur externe (décidé le 2026-11-08, `docs/adr/0001-mode-global-par-selecteur-externe.md`)
Vocabulaire : voir `GLOSSARY.md` (« mode » seulement ; « profil » et « saison » sont à éviter partout).
- [x] **Réglages de l'intégration** : un sélecteur de mode global facultatif (entité `input_select` ou `select`) et une option par défaut parmi ses options. Vide = un seul mode, le mode par défaut, que l'interface n'affiche pas.
- [x] **Moteur** : le mode actif de tous les programmes est l'état du sélecteur ; les modes sont ses options. Indisponible ou inconnu : dernier mode valide gardé (un message au journal à la perte, un au retour) ; sans mode valide connu : option par défaut. Un programme sans horaires pour le mode actif applique « le reste du temps ». La suspension globale prime sur le mode.
- [x] **Migration** : un mode se rattache à une option par son nom ; sans correspondance il est conservé, inactif (« sans option ») ; sans sélecteur le premier mode de chaque programme devient le mode par défaut. Les horaires du mode par défaut passent sous l'option par défaut choisie. `mode_source` par programme retiré.
- [x] **Entités** : suppression de l'entité `select` de chaque programme, avec une réparation qui nomme les programmes concernés et une note dans le CHANGELOG.
- [x] **Renommage** (moteur, API et boutons de l'écran des horaires faits et testés) : détecté seulement sans ambiguïté (même nombre d'options, même ordre, une seule différente) → horaires reportés sous le nouveau nom dans tous les programmes, journal, mention « Le mode X a été renommé en Y » et bouton pour défaire. Sinon : ancien mode « sans option » et correspondance proposée (réparation et boutons dans l'écran des horaires, un par nouvelle option, plus « Effacer ses horaires »). Rien n'est modifié sans réponse ; jamais d'effacement automatique.
- [x] **Carte** : le mode actif s'affiche **une seule fois en haut**, en texte non touchable (une fois aussi dans une liste) ; rien s'il n'y a qu'un mode. « Aucun horaire pour ce mode » sous un programme concerné. Plus de choix de mode sur la carte.
- [x] **Écran des horaires** : ouvre sur le mode actif ; choix de mode en haut ; « Ce mode n'est pas actif » pour un autre mode ; « Reprendre les horaires d’un autre mode » (confirmation si le mode ouvert a déjà des horaires). Plus d'ajout, copie ni renommage de mode dans les réglages du programme.
- [x] **Fichier de configuration** (code et documentation faits) : `mode_selector` (global) et option par défaut ; par programme `modes: {nom: [...]}`. Mettre à jour `AI_GUIDE.md`, `example.yml`, `llms.txt`, les README et le wiki (MODES.md, GUIDE.fr.md).
- [ ] Mêmes droits que l'interrupteur de programme (tous, sauf option `admin_only`). **Non fait** : le choix du sélecteur et du mode par défaut, la résolution d'un mode « sans option » et le défaire d'un renommage sont réservés aux administrateurs (`websocket.py`, `ws_set_mode`, `ws_resolve_mode`, `ws_undo_mode_rename`) ; l'enregistrement des horaires d'un mode suit `admin_only`. Écart à trancher par le propriétaire (voir DECISIONS).
- [x] **Un mode suit un autre** (ADR 0002) : par programme et par mode, `follows: <mode>` (renvoi dynamique, un seul cran, ni chaîne, ni boucle, pas soi-même ; un mode qui suit n'a pas d'horaires propres). Commande `weekly_planner/program/mode_follow {program_id, mode, follows|null}` (`null` = arrêter de suivre avec copie). Écran des horaires : champ « Ce mode suit », « suit <source> » sur l'onglet, confirmation avant de supprimer des horaires propres, choix « Modifier <source> » ou « Arrêter de suivre » à l'édition ; barres de la carte en lecture seule pour un mode actif qui suit. Source supprimée : copie des derniers horaires + avertissement (`mode.follow_lost`) ; renommage : les `follows` suivent. Fichier : `modes: {nom: {follows: autre}}`.
- [x] **Écran des horaires, onglets de mode** : vrai tab (`tablist`/`tab`, état sélectionné souligné, plus de coche), pastille « Actif » sur le mode actif, bandeau d'avertissement « Ce mode n'est pas actif » avec le pourquoi (mode actif, sélecteur, mode édité).
- Hors périmètre : calendrier automatique de saisons (une bascule automatique passe par une automatisation sur le sélecteur).

### 37.3 Configuration des programmes par un fichier YAML
- [x] Les programmes se configurent facilement dans un fichier YAML situé dans `/config/www/weekly_planner.yml`.
- [x] Toute modification faite dans l’interface enregistre ou met à jour ce fichier.
- Comportement décidé (2026-11-07, `yaml_file.py`) :
  - Le stockage `.storage` reste la référence ; le fichier est un miroir généré (version, vacances, réglages, programmes ; ni état d’exécution ni journal), réécrit ~2 s après chaque enregistrement de l’interface (commentaires et ordre non conservés), créé au démarrage s’il manque.
  - Modification à la main : relue toutes les 30 s, au démarrage et par `weekly_planner.reload` ; validée avec les règles des commandes websocket avant tout changement, puis importée sans réécriture (hash dans `runtime.yaml_hash`).
  - Fichier vide, non mappé ou invalide : rien ne change, fichier non touché, problème de réparation `yaml_invalid` effacé dès que le fichier est valide ; un enregistrement de l’interface le copie d’abord en `weekly_planner.yml.invalid`.
  - Confidentialité : `/config/www` est public sans authentification (`/local/weekly_planner.yml`) ; avertissement dans l’en-tête du fichier et les README. Supprimer l’intégration supprime le fichier.

### 37.4 Un appareil à la fois dans un programme
- [x] **Un appareil à la fois dans un programme** : un programme de 2 appareils ou plus montre un seul appareil, choisi par des onglets (un par appareil, nom de l'appareil, case cochée sur l'actif, flèches du clavier) ; le premier par défaut ; le choix est gardé par programme tant que la carte vit ; sans onglets pour un seul appareil. Vues par programme et liste.

## 38. Échelle de qualité Home Assistant — niveau Bronze (2026-11-07)

Objectif du propriétaire : suivre l’échelle de qualité des intégrations de Home Assistant et atteindre le premier niveau, **Bronze** (auto-déclaré : intégration HACS, pas de badge officiel). Recherche complète, état règle par règle et étude Silver / Gold (non visés) : `docs/PLAN_QUALITY_SCALE.md`.

- [x] Créer `quality_scale.yaml` (règles Bronze `done` ou `exempt` motivé ; Silver et Gold en `todo`).
- [x] Extraire un socle d’entité commun (`entity.py`) pour `switch.py` et `select.py` (règle `common-modules`), sans changer les identifiants ni les noms.
- [x] Documenter la désinstallation (README anglais et français) (règle `docs-removal-instructions`).
- [x] Relire la documentation des actions (champs et exemple de chaque action).
- [x] Test automatique de cohérence de `quality_scale.yaml` ; `hassfest` et HACS restent verts en CI.
- [x] Noter le niveau visé et les exemptions dans `docs/DECISIONS.md` et une ligne dans le README.
- Silver et Gold : étudiés seulement, non planifiés.

## 39. Publication de plannings natifs (#95)

- [x] T2.1 : schéma générique des appareils publiés, validation stricte et stockage minor 4. La présence de la clé active la publication ; `include_rest` vaut `false` par défaut. Les fichiers antérieurs reçoivent `{}` ; un minor futur est refusé sans écriture. Aucun appareil ne doit exister pour conserver son choix.
- [x] T3.0 : contrat interne immuable `PublishedInterval` / `DevicePlan` : dates avec fuseau, ordre chronologique, fin strictement après le début ; `end=None` représente un ponctuel.
- Publication effective (T5–T6) et contrat IHP (T8) : sections ci-dessous. Interface de la carte (T7) : section ci-dessous.

### API de publication par appareil (#95 T2.2)

- [x] Lecture, enregistrement et droits WebSocket, tests de persistance et abonnements.

`weekly_planner/get` et `weekly_planner/subscribe` exposent `published_schedules`.
`weekly_planner/published_schedules/save` reçoit `{entity_id, settings: {include_rest?: bool} | null}` :
`null` retire uniquement cet appareil ; sinon la valeur est validée puis fusionnée dans la configuration fraîche.
Réponse : `{published_schedules}`. Limite globale : 200 appareils, aucun enregistrement partiel en cas de refus.
Les restrictions d'édition existantes (lecture seule, `admin_only`) et le droit HA de contrôler l'appareil s'appliquent.
L'ajout ou la modification exige un appareil d'un programme ; le retrait reste possible pour un appareil orphelin.
L'enregistrement est publié aux abonnés sans réappliquer les actions.

### Interface de la carte : publier un planning (#95 T7)

- [x] Composant `wp-publish` (`components/publish-section.ts`, logique pure dans `publish.ts`), affiché sous chaque appareil de l'onglet **Appareils** de la fiche du programme. Deux interrupteurs à étiquette visible : **Partager les horaires de cet appareil** ; **Partager aussi le reste du temps**, présent seulement si le premier est activé (désactivé = `settings: null`, le choix du reste du temps est alors oublié).
- [x] Chaque changement est enregistré tout de suite par `weekly_planner/published_schedules/save` (réglage global de l'appareil, hors brouillon du programme) ; la réponse du serveur fait foi, puis l'abonnement `weekly_planner/subscribe` prend le relais.
- [x] « Ne jamais disparaître » : les interrupteurs restent affichés, grisés (`disabled` + `aria-disabled`), avec une raison visible : **Lecture seule** (`can_edit` faux ou `read_only`), **réservé aux administrateurs** (`is_admin` faux ; la carte est plus stricte que le serveur, qui accepte aussi qui contrôle l'appareil), **Enregistrez d'abord le programme** (appareil pas encore enregistré).
- [x] État affiché : identifiant `schedule.weekly_<slug>` (même calcul que le serveur) ; **Publié** quand l'entité existe, avec la révision lue dans l'attribut `actions` (`rev-<n>`) du bloc actif quand il y en a un ; **pas encore visible** (réglage enregistré, entité absente : renvoi vers Réparations) ; **en cours de retrait**. L'avis Repairs « packages non activés » n'est pas dans les données envoyées à la carte : elle déduit seulement l'absence de l'entité.
- [x] Textes `pub_*` fr/en (mêmes clés et mêmes variables, test dédié) : « un planning que d'autres intégrations, comme Intelligent Heating Pilot, peuvent lire ; Weekly Planner reste celui qui commande » ; limite : Home Assistant le montre en lecture seule, et si le planificateur extérieur s'arrête, Weekly Planner continue d'appliquer le planning.
- [x] Tests : `publish.test.ts` (logique, états grisés, enregistrement, refus, parité fr/en).

### Miroir YAML des options de publication (#95 T2.3)

- [x] Import/export, absence et suppression explicite, refus atomique vérifiés.

La clé racine `published_schedules` exporte la table `{entity_id: {include_rest: bool}}`.
À l'import, son absence conserve les valeurs courantes ; `{}` efface tous les choix.
Une clé présente est validée par le même schéma que l'API (200 entrées maximum,
`include_rest` à `false` par défaut). `null`, identifiant invalide ou option inconnue
refuse l'import entier par le mécanisme `yaml_invalid`, sans changement partiel.

### Planning daté effectif (#95 T3.1)

- [x] `build_device_plan` réutilise le résolveur et son cache sur sept jours locaux, de minuit aujourd'hui à minuit J+7.
Les modes, sources de valeurs et jours fériés sont une projection des entrées courantes, sans prédiction ;
un horaire conditionnel est publié sauf s'il est sauté par condition (§ 5.6).
Les pauses datées reprennent à leur échéance ; les sauts en attente et segments déjà supprimés
sont injectés depuis le runtime, sans mutation. Les réglages du reste du temps sont marqués,
les absences d'action restent des trous, les ponctuels passés ne sont pas rejoués.
Les données de service scalaires sont copiées sans catalogue de domaines ou de champs ;
les sources dynamiques exigent un résolveur de données injecté. La matrice dédiée suit en T3.2.
- [x] Horaire « Avec un réglage de fin » (#93) : publié comme un bloc avec le réglage de début, de son début
à sa fin ou jusqu'à un changement plus tôt du plan de l'appareil (le moteur envoie alors ce changement),
puis le réglage de fin comme un ponctuel à l'heure de fin. Le début suit les règles des ponctuels
(vacances, programme coupé, priorité strictement supérieure), sauf s'il est sauté par condition (§ 5.6) ; une fois le début parti,
la fin est engagée comme dans le moteur. Sans début, la fin part quand même, sauf vacances, programme coupé
sans pause, horaire plus prioritaire en cours ou horaire sauté par condition (§ 5.6). Les sauts et suppressions manuelles ne s'appliquent pas
à ces deux ordres dans le planning publié. Le planning publié garde le début prévu, jamais le début anticipé
(§ 40) : IHP calcule sa propre avance à partir de ce bloc.

### Encodage temporel natif (#95 T4.1)

- [x] Sept listes de jours natifs `from`/`to`, chaque jour de semaine représentant sa prochaine date.
Les durées sont coupées à minuit, bornées à la fenêtre ; le reste du temps est omis sauf option.
Un ponctuel occupe au plus une minute, bornée par minuit et la prochaine entrée : il découpe
un défaut mais ne remplace jamais une durée explicitement demandée.
Les heures inexistantes sont avancées par un aller-retour UTC ; les intervalles inversés
ou chevauchants en heure locale au retour d'heure sont refusés explicitement.
HA n'accepte pas les fractions de seconde : elles sont refusées. Métadonnées : T4.2 ; matrice HA : T4.3.

### Données des blocs natifs (#95 T4.2)

- [x] Chaque fragment conserve les valeurs scalaires génériques de son intervalle et ajoute
`weekly_planner_program`, `weekly_planner_setting`, `actions: "rev-<n>"` ; les métadonnées
réservées ont priorité. `revision` est un entier positif ou nul, jamais un booléen.
Les clés sont triées et les valeurs non scalaires ou flottantes non finies refusées.
Deux ponctuels de même instant et mêmes données sont dédoublonnés ; si les données diffèrent,
l'encodage est refusé car un bloc HA ne peut représenter les deux actions simultanées.

### Matrice du planning daté (#95 T3.2)

- [x] 52 cas publics : heures fixes/solaires/aléatoires, passage de minuit, ponctuels,
jours fériés, modes dont « suit », conditions, pauses datées, priorités et égalités,
appareils distincts, trous sans réglage, sauts et suppressions, sources dynamiques, DST
et stabilité sans mutation des entrées. Module `publish_plan.py` : 100 % lignes/branches.

### Matrice du codec natif (#95 T4.3)

- [x] 47 cas permanents valident le vrai schéma `schedule.CONFIG_SCHEMA` de HA,
les dates de semaine, minuit, les défauts/ponctuels, les données et révisions,
les deux changements d'heure et leurs limites, le déterminisme et les entrées intactes.
Codec : 100 % lignes, 98,33 % branches ; planning : 100 % lignes/branches.
Suite intégrée : 1 126 tests, couverture globale 95,70 % ; seuil global relevé à 95 %.

### Publication du paquet (#95 T5.1)

- [x] Module `publisher.py`. Fichier `<config>/packages/weekly_planner_schedules.yaml`, une entrée
`schedule` par appareil publié et géré (`schedule.weekly_<slug de l'entity_id>`, ex. `schedule.weekly_climate_office` ;
deux identifiants de même slug reçoivent un suffixe stable), nom « Weekly Planner : <nom de l'appareil> »
dans la langue de HA, icône `mdi:calendar-clock`.
- Le fichier commence par un en-tête propriétaire ; un fichier sans cet en-tête ou un lien symbolique à ce chemin
n'est jamais écrit ni supprimé (avis Repairs `schedule_package_foreign`).
- Contenu JSON indenté (JSON est du YAML valide), clés triées : un même plan donne les mêmes octets.
Écriture atomique (fichier temporaire du même dossier, `fsync`, renommage), seulement si le contenu change.
- Empreinte SHA-256 sémantique par appareil (nom + jours encodés avec la révision 0) ; la révision `rev-<n>`
augmente de 1 quand l'empreinte change. Révisions et empreintes sont réservées dans le runtime
(`published`, écrit immédiatement) après l'écriture du fichier et avant le rechargement : un rechargement raté
ne réutilise jamais une révision pour un autre contenu, un nouvel essai identique reste possible.
- `schedule.reload` est appelé en contexte système (sans utilisateur), une fois par écriture, et une fois au premier
passage de chaque instance même si le fichier restauré est identique (sans le réécrire). L'intégration `schedule`
est chargée si elle ne l'est pas.
- Un appareil dont le plan ne peut pas être encodé (limite DST, ponctuels contradictoires) garde son entrée précédente,
avec un avertissement dans le journal.

### Déclencheurs de régénération (#95 T5.2)

- [x] Le moteur appelle `on_plan_change` après chaque publication de son état (`_notify_listeners`) : démarrage,
minuit local (réveil existant), éditions, modes, conditions, pause, vacances, jour férié, saut. Un changement d'état
d'une entité lue par `data_sources` déclenche seulement la publication, jamais une réapplication d'action.
- Rien n'est publié avant que le moteur soit prêt (fin de la stabilisation) : le plan est toujours régénéré avant
la première écriture. Rien n'est fait tant qu'aucun appareil n'est publié et qu'aucun paquet n'existe.
- Coalescence : la première demande arme un délai de 2 s (`COALESCE_S`), les suivantes s'y regroupent.
L'instantané (programmes copiés, réglages, conditions, modes, jour férié, sauts et suppressions du runtime,
états des sources, heures solaires précalculées sur la boucle de J-2 à J+9) est pris sur la boucle avec des rendus
de main ; le résolveur, le codec, les empreintes et le rendu tournent dans l'exécuteur par lots de 25 appareils,
avec un cache d'occurrences propre à la génération.
- Une génération est abandonnée si une demande plus récente arrive pendant son calcul, ou si le publieur s'arrête :
une génération périmée n'écrase jamais une plus récente. Une génération et une écriture à la fois (verrou).

### Avis Repairs du paquet (#95 T5.3)

- [x] Après chaque rechargement, la configuration HA est relue par le chargeur de HA (paquets fusionnés) :
si le paquet `weekly_planner_schedules` n'y figure pas, l'avis `schedule_packages_missing` donne le chemin du fichier
et la ligne à ajouter sous `homeassistant:` (`packages: !include_dir_named packages`). `configuration.yaml` n'est
jamais modifié. Configuration illisible : avis inchangé. Avis retiré quand le paquet est chargé ou que plus rien
n'est publié. Module `package_notice.py` (pas `repairs.py` : HA chargerait ce nom comme plateforme de réparation
et exigerait un flux de correction). Textes EN/FR dans `translations/*.json` (`issues`).

### Performance de la publication (#95 T5.4)

- [x] `tests/test_performance.py` (h), charge 50 × 4 × 3 × 7 × 6 avec les 200 appareils publiés : plus long
écart de boucle sous 50 ms (meilleur de 3, asyncio en mode normal comme dans HA ; en mode debug de pytest chaque
callback extrait sa pile avec un `os.stat` par cadre, chacun attendant le GIL tenu par l'exécuteur) ;
une écriture et un rechargement, puis aucun pour une génération identique ; une rafale de 200 demandes donne une
génération, une écriture, un rechargement ; publication complète mesurée ≈ 0,3 s (plafond 2 s).

### Cycle de vie (#95 T6.1, T6.2)

- [x] Option retirée ou appareil retiré de tous les programmes : entrée supprimée, écriture, rechargement.
- Déchargement de l'entrée : chaque planning publié reste avec des jours vides (état `off`, IHP restaure sa consigne),
puis plus aucune génération n'est acceptée. Arrêt de Home Assistant : rien n'est vidé (la semaine reste publiée).
- Suppression de l'intégration : le paquet (s'il porte l'en-tête) est supprimé, `schedule.reload` appelé, avis retirés.
- Redémarrage : le fichier identique est rechargé une fois sans réécriture ; révisions reprises du runtime.
- Limite : après un plantage, la dernière semaine publiée reste, sans fin appliquée par Weekly.

### Contrat IHP (#95 T8)

- [x] `tests/test_ihp_contract.py` simule IHP v0.8.0 sans l'installer : filtre de rafraîchissement (état,
`next_event` ou attribut `actions`) et lecteur natif (`schedule.get_schedule`, aujourd'hui + 7 jours, premier bloc
futur ; cible = `temperature` du bloc avec « Drive Native Schedules », sinon préréglage confort). Revendication de
compatibilité : IHP v0.8.0 seulement ; une autre version est déclarée compatible après relecture de sa source
et passage de ces tests. Weekly n'appelle jamais IHP et applique toujours ses transitions normales.


## 40. Anticipation du chauffage (#95)

Contrat approuvé et liste d’avancement : `docs/PLAN_HEATING_ANTICIPATION.md` tant que le travail est en cours ; décisions durables dans DECISIONS (2026-11-25).

- [x] Calcul IHP facultatif et correspondance thermostat → appareil ; aucune dépendance obligatoire, aucune écriture extérieure.
- [x] Activation globale (automatique), anticipation maximale, choix par programme et par horaire (automatique, fixe, désactivée) avec héritage.
- [x] Prévisions par appareil, rafraîchissement toutes les 15 minutes, repli si la réponse est nulle ou en erreur, anticipation nulle valable, état actif conservé au redémarrage.
- [x] Annulation et restauration au recalcul, intervention manuelle respectée jusqu’au début normal, débuts qui se chevauchent dans l’ordre chronologique, priorités et conditions existantes.
- [x] Préréglages à température connue, anticipation fixe sans comparaison de températures, horaires ponctuels et de nuit.
- [x] Zones de points accessibles, début prévu et réel en direct, contrôles global, programme et horaire, traductions (carte testée ; essai réel en production sur le thermostat du bureau).
- [x] Contrôles de non-régression et Bronze ; vérification dans un vrai navigateur (thème sombre, 360 px et 1440 px).

Estimations (projections) : hors de la fenêtre ferme (début plus éloigné que l’horizon : l’anticipation maximale en Automatique, la durée fixe en Fixe) et dans les 24 heures suivantes, le planificateur garde une estimation par début et par thermostat, marquée `projected: true`, dans `anticipation.predictions` de l’instantané. Automatique : un appel `calculate_anticipated_start_time` (même service, délai de 3 s, cible demandée, plafonné par l’anticipation maximale), au plus un par début et par thermostat toutes les 15 minutes (même cadence que le sondage) ; les appels d’un cycle partent ensemble. Rien n’est demandé quand l’anticipation globale est désactivée, que la cible est inconnue, que l’appareil est désactivé ou qu’IHP se tait ou répond null : pas d’estimation alors. Fixe : la durée connue, sans appel, valeur ferme. Une estimation n’existe qu’en mémoire, n’est jamais enregistrée et ne commande jamais le thermostat : la superposition, le réveil de la prochaine transition, la détection d’un changement manuel et l’état « actif » l’ignorent. À l’ouverture de la fenêtre, l’enregistrement ferme la remplace. Carte : les estimations sont dessinées en dégradé pâle avec un contour en pointillés sur les barres (comparateur, barres du jour, semaine et horaires en barres, demain compris), en bande pointillée sur le graphique du jour (l’anticipation ferme est une bande pleine ; la ligne « Prévu » ne change pas), avec le nom accessible « Anticipation estimée de … à … », et en « Estimation : le chauffage démarrerait vers … pour être prêt à … » dans le dialogue de l’horaire. La légende sous les barres a une entrée pour le dégradé plein, plus « Dégradé pâle en pointillés : estimation » seulement quand une estimation est dessinée.

Marque « pas d’avance nécessaire » : quand IHP répond « démarrer à l’heure du créneau » (pièce déjà assez chaude), l’enregistrement serveur a `start == at` (avance 0, source `ihp`). La carte dessine alors une **marque** : sur les barres (comparer, jour, semaine, demain), un repère arrondi (petite pastille de 6 px) au début normal de l’horaire, contour dans la couleur du réglage (forme distincte du dégradé, des hachures de pause, du trait de fin #93 et du trait « maintenant ») ; plein pour une réponse ferme, creux à contour en pointillés pour une estimation (`projected`). Sur le graphique du jour, un trait fin à la même heure avec une info-bulle `<title>`, sans toucher à la ligne « Prévu ». Nom accessible : « Pas d’avance nécessaire à {heure} (la pièce est déjà assez chaude) », suivi de « , estimé » pour une estimation. Les légendes (sous les barres et du graphique) gagnent l’entrée « Petit repère arrondi : pas d’avance nécessaire (la pièce est déjà assez chaude) » seulement quand une telle marque existe. Dans le formulaire de l’horaire, « Anticipation aujourd’hui » dit « Aucune avance nécessaire : la pièce est déjà assez chaude pour {heure}. » (« Estimation : aucune avance nécessaire… » pour une estimation), sans heure réelle de démarrage. Rien n’est dessiné pour une anticipation fixe à 0 min, ni sans enregistrement.

Un seul acteur par thermostat : si un appareil IHP commande lui-même le thermostat (planificateur autre qu’un planning natif `schedule.*`, source de réveil, ou « Drive Native Schedules » activé), Weekly Planner n’anticipe pas ce thermostat, ni en Automatique ni en Fixe. Un planning natif seul, sans pilotage direct, laisse IHP calculer sans rien commander : Weekly Planner garde la main. La commande d’enregistrement de l’anticipation est refusée en lecture seule.

L’anticipation est une exception explicite au §5.3 : un changement extérieur pendant l’intervalle d’anticipation supprime les écritures anticipées suivantes jusqu’au début normal de l’horaire. Elle n’ajoute pas de dérogation générale aux horaires ordinaires. Dans un même programme, une anticipation active survit aux frontières normales intermédiaires ; les autres programmes suivent toujours le §5.4 bis.

## 41. Conditions au format Home Assistant (#62)

Contrat : § 5.6. Plan de travail : `docs/PLAN_HA_CONDITIONS.md` tant que le travail est en cours ; décisions durables dans DECISIONS (2026-12-01 et suite).

- [x] Convertisseur de l'ancien format, sauvegarde, version mineure 5 du stockage, import du miroir YAML, avis Réparations unique, option `debounce_min` retirée.
- [x] Livre des décisions du jour (clé programme, horaire, date locale), purge après 2 jours, héritage des morceaux d'un horaire coupé ou découpé.
- [x] Adaptateur des conditions de Home Assistant (une liste = un vérificateur, première condition fausse comme raison) et validation (10 conditions, 3 niveaux, pas de `trigger`).
- [x] Lecture une seule fois au début réel de l'horaire (stabilisation, férié, départ anticipé), horaire sauté sans début ni fin, attente au démarrage (10 min au plus).
- [x] Reprise, resynchronisation et `apply_now` gardent la décision ; planning natif publié comme si l'horaire allait partir, retiré s'il est sauté.
- [x] Listes devenues invalides gardées, horaire sauté, avis Réparations ; droits : conditions réservées aux administrateurs (`can_edit_conditions`).
- [x] Canal du feu `conditions/subscribe` (lecture seule, sans recalcul ni publication).
- [x] Carte : phrases par condition, champ de conditions avec l'éditeur de HA dans une fenêtre, feu ✓ / ✗ et horaire sauté grisé sur les barres, traductions.
- [x] Documentation : SPEC, DECISIONS, CHANGELOG, README EN et FR, wiki, guide pour agents, exemple YAML.
- [ ] Revues (parker, mamy, ally, c3po, nemesis), corrections, déploiement et resynchronisation du wiki GitHub.

## 42. Modifier en YAML (#132)

Plan et décisions : `docs/PLAN_YAML_EDIT.md`, `docs/DECISIONS.md` (2026-12-03).

- **Où** : un menu ⋮ sur la fiche d'un réglage, sur le titre d'un horaire (et d'un horaire du jour férié), à côté de
  « Horaires » (mode) et du nom d'un jour (jour), et en haut de la fiche d'un programme. L'entrée reprend les mots de
  Home Assistant (« Modifier en YAML » / « Modifier dans l'éditeur visuel ») ; une seconde ligne nomme ce dont il
  s'agit. L'éditeur est `ha-yaml-editor`, dans un groupe nommé (« YAML : … ») ; l'aide « Échap puis Tab » est au-dessus,
  liée au groupe. Ouvrir le texte d'un jour ou d'un mode met le focus sur son titre ; Enregistrer et Annuler restent
  visibles (barre collante).
- **Contenu** : objets de `yaml-forms` (réglage, horaire, jour, mode, programme) ; identifiants cachés et conservés ;
  les listes d'horaires montrent `id:`. Texte inchangé : aucun appel.
- **Contrôles** : ceux des formulaires, plus les pièges YAML 1.1 ; message traduit avec l'emplacement (« Emplacement :
  Lundi, horaire de 8 h, label » ; le nom d'un mode n'est jamais traduit). Pendant la frappe : message poli, après une
  pause ; refus d'enregistrement (serveur, conflit) : alerte.
- **Vue d'un appareil** : un nouvel horaire sans `entities` est pour l'appareil affiché (jour, mode, jour férié propre),
  comme au niveau horaire ; un horaire existant montré sans `entities` reste « tous les appareils ». Retirer `holiday:`
  ou écrire `follows:` est refusé si d'autres appareils perdraient des horaires ; le message renvoie au texte du
  programme (panneau Programmes, ⋮, « Modifier en YAML »). `copy:` / `off:` gardent leurs horaires en mémoire.
- **Suppressions** : confirmation avec les nombres (horaires, appareil et ses horaires propres, jour férié).
- **Droits** : sans droit de gérer, tout texte se lit et se copie (lecture seule, Enregistrer grisé « Réservé aux
  gestionnaires », « Fermer » au lieu d'« Annuler ») ; le panneau Programmes s'ouvre en lecture, ses actions qui
  écrivent restent grisées avec la raison ; les horaires du jour férié s'ouvrent pour être lus. Conditions : réservées
  aux administrateurs, comme sur le serveur.
- **Ne rien perdre** : un texte modifié n'est jamais abandonné sans la question « Abandonner les changements… » (autre
  horaire, le reste du temps, ajout, crayon d'un réglage, Annuler, fermeture, changement de mode, Retour du panneau) ;
  le panneau pose la même question pour un programme modifié dans son formulaire. Changement fait ailleurs : refus,
  texte gardé ; au formulaire du jour férié, Enregistrer grisé avec la raison, saisie gardée.
- **Jour férié propre** (`holiday.day`) : traité comme les jours de la semaine pour retirer un appareil, compter ses
  horaires propres, retirer les commandes devenues impossibles et copier un programme.
- **Jour férié, vue d'un appareil** (décision 8) : la section ne montre que les horaires de jour férié de l'appareil
  affiché (partagés compris) ; un nouvel horaire va à cet appareil ; changer ou supprimer un horaire partagé demande
  « Seulement … » / « Tous les appareils » (D1). L'interrupteur et les choix restent communs au mode et ne suppriment
  rien. La vue de tous les appareils ne change pas.
- **Conflit dans un formulaire** (décision 9) : un horaire changé ou supprimé ailleurs ne remplace ni ne ferme le
  formulaire ; la saisie reste, Enregistrer est grisé avec « Rien n'a été enregistré… » au-dessus des boutons.
- **Texte long refusé** : la raison exacte est aussi écrite dans la barre collante (bornée, défilante), sans seconde
  annonce pour un lecteur d'écran.
