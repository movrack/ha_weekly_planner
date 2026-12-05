**Français**

# Dépannage

Testée avec la version 0.31.0.

**À quoi ça sert :** trouver pourquoi quelque chose ne se passe pas comme prévu. Cherchez la phrase qui
ressemble à votre problème.

Sur cette page : [La carte ou le panneau n’apparaît pas](#la-carte-ou-le-panneau-napparaît-pas) ·
[Un horaire n’a rien fait](#un-horaire-na-rien-fait) · [Je ne peux rien modifier](#je-ne-peux-rien-modifier) ·
[Après une coupure](#après-une-coupure) · [Un message dans Home Assistant](#un-message-dans-home-assistant) ·
[Demander de l’aide](#demander-de-laide).

## La carte ou le panneau n’apparaît pas

| Ce que vous voyez | Que faire |
|---|---|
| **Weekly Planner** n’est pas dans la liste **Ajouter une intégration** | Vérifier que les fichiers sont installés, puis redémarrer Home Assistant ([Installer et mettre à jour](INSTALLER_METTRE_A_JOUR.fr.md)). |
| L’intégration est ajoutée mais la carte ou le panneau reste absent | Actualiser la page du navigateur. |
| Installation à la main, et toujours ni carte ni panneau | Vérifier que vous avez pris **`weekly_planner.zip`** (et non « Source code »), et que `manifest.json` est directement dans `custom_components/weekly_planner`. Redémarrer. |
| L’entrée **Weekly Planner** manque dans la barre latérale | Elle est peut-être masquée : voir [Ouvrir le panneau](INSTALLER_METTRE_A_JOUR.fr.md#ouvrir-le-panneau-weekly-planner). |
| La carte dit **Aucun programme pour l’instant.** | C’est normal tant qu’aucun programme n’existe : toucher **Gérer les programmes** ([Premier programme](PREMIER_PROGRAMME.fr.md)). |

## Un horaire n’a rien fait

Vérifiez dans cet ordre.

1. **Le programme est-il en marche ?** Un programme éteint ou **En pause** n’envoie rien ; ses barres sont
   hachurées quand il est en pause ([Pause, saut et suspension](GUIDE_PAUSE_SAUT.fr.md)).
2. **La Suspension de tous les programmes est-elle allumée ?** Elle arrête tout.
3. **Le bon mode est-il actif ?** Les horaires d’un mode qui n’est pas actif ne s’appliquent pas : l’écran des
   horaires le dit, **Ce mode n’est pas actif** ([Des horaires selon le mode](GUIDE_MODES.fr.md)).
4. **Est-ce un jour férié ?** Le jour férié peut avoir d’autres horaires ([Les jours fériés](GUIDE_JOUR_FERIE.fr.md)).
5. **Une condition était-elle fausse ?** L’horaire est alors sauté pour la journée ; il reste sur la barre, grisé,
   et la bulle dit pourquoi ([Les conditions](GUIDE_CONDITIONS.fr.md)).
6. **Un autre programme commande-t-il le même appareil ?** Le plus prioritaire gagne ([Priorités](PRIORITES.fr.md)).
7. **L’appareil répondait-il ?** Un appareil indisponible reçoit son réglage quand il revient. S’il refuse la
   commande, une notification le dit dans la cloche de Home Assistant.

Pour voir ce qui a réellement été envoyé, ouvrez le **Journal** de Home Assistant
([Comprendre ce qui s’est passé](GUIDE_COMPRENDRE.fr.md)).

## Je ne peux rien modifier

- La carte ou l’écran indique **Lecture seule** : l’option **Seuls les administrateurs peuvent modifier les
  programmes** est cochée, ou vos droits Home Assistant ne le permettent pas
  ([Qui peut modifier quoi](CONFIGURATION.fr.md#qui-peut-modifier-quoi)).
- **Modifier les conditions** est grisé : seuls les administrateurs écrivent des conditions.
- Un mode qui prend les horaires d’un autre ne se modifie pas directement : modifiez le mode d’origine, ou
  arrêtez de le suivre ([Des horaires selon le mode](GUIDE_MODES.fr.md)).

## Après une coupure

Les appareils ne sont plus dans l’état prévu : suivez [Après une panne](GUIDE_APRES_PANNE.fr.md). Le renvoi
montre d’abord ce qui sera envoyé, rien ne part avant votre accord.

## Un message dans Home Assistant

Les réparations, notifications et refus d’enregistrement sont expliqués un par un dans
[Messages et réparations](ANNEXE_MESSAGES.fr.md).

## Demander de l’aide

Si rien de tout cela ne correspond, ouvrez une
[demande sur GitHub](https://github.com/movrack/ha_weekly_planner/issues) avec la version de Weekly Planner et
de Home Assistant, ce que vous attendiez et ce qui s’est passé. Retirez de vos messages et captures tout ce qui
est personnel.

[← Accueil](ACCUEIL.fr.md) · [Après une panne](GUIDE_APRES_PANNE.fr.md) · [Messages et réparations](ANNEXE_MESSAGES.fr.md)
