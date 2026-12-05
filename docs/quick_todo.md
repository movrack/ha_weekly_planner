# À faire

Idées et instructions du propriétaire en attente. Cocher chaque ligne une fois faite, puis la supprimer au prochain nettoyage ;
les détails et questions ouvertes sont dans `docs/SPEC.md` § 37 et le travail terminé dans `CHANGELOG.md` / `docs/DECISIONS.md`.

## À clarifier avec le propriétaire (2026-11-07), voir SPEC § 37

- [x] Bouton « Mettre en pause » d’un programme : 1 jour, 7 jours, x jours (§ 37.1) (done).
- [x] Mode global choisi par un sélecteur externe (§ 37.2, ADR 0001) : fait (moteur, migration, options, carte, écran des horaires, fichier de configuration, documentation). Droits identiques à l’enregistrement d’un programme (fait) ; captures du guide refaites (#140).
- [x] Programmes configurables par un fichier YAML `/config/www/weekly_planner.yml`, mis à jour à chaque modification dans l’interface (§ 37.3). Attention : `/config/www` est public.

## Échelle de qualité Home Assistant (SPEC § 38, `docs/PLAN_QUALITY_SCALE.md`)

- [x] Atteindre le niveau Bronze (auto-déclaré) : `quality_scale.yaml`, socle d’entité commun, désinstallation documentée, actions documentées, test de cohérence.
- Silver et Gold : étudiés dans le plan, pas un objectif.

## À finir avant la v1.0.0

- [x] Captures de `wiki/images/guide` refaites par `scripts/wiki_shots`, tags et releases en place, archive HACS jointe à chaque release.
- [ ] Renuméroter l’atlas (au moment de la v1.0.0, quand les écrans sont figés) et test réel ≥ 3 jours (SPEC § 14.6, § 14.7).


## Suivi dans les issues GitHub (2026-11-20)

Les demandes du propriétaire pour le planner sont des issues ; ce fichier ne garde que ce qui n'en a pas. Ce qui concerne la maison (Versatile Thermostat, Evohome, tableaux de bord) est suivi dans `movrack/ha-home`, pas ici.

- Gestion des réglages dans un fieldset repliable entre Mode et Horaires : #75.
- Le planner reprend-il la main après un changement extérieur ? À vérifier et documenter : #76.
- Journal de bord des mutants dans une issue : #77.
- Revue et triage des issues : fait (labels `testing`, `configuration`, `refactor`, `integration`, `priority-1` ajoutés).
