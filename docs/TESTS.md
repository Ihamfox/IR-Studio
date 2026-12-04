> Mise à jour 1.1 : consultez `UPDATE-1.1.txt` à la racine du projet pour les nouveaux états de capture, le code hexadécimal et la procédure de mise à jour. Les sections historiques ci-dessous proviennent du pack initial.

# Vérification et essais matériels

Les tests logiciels peuvent vérifier la validation des données, les échanges série simulés et le comportement de l’interface. Ils ne remplacent pas un essai avec l’ESP32, le montage IR et vos appareils.

## État des vérifications

Ce document est complété à partir des vérifications effectivement exécutées avant la livraison. Aucun essai avec votre ESP32 ou votre télécommande n’a été réalisé dans cet environnement.

| Vérification | Résultat confirmé |
| --- | --- |
| Syntaxe de `start-local.py` | Vérifiée avec Python. |
| Modules JavaScript et transport série simulé | **22 tests réussis**, exécutés avec `npm test` ; les suites sont `tests/core.test.mjs` et `tests/serial.test.mjs`. |
| Syntaxe JavaScript | Vérifiée pour `app.js`, `waveform.js`, `serial.js`, `signals.js` et `storage.js`. |
| Helpers C++ du firmware | Suite `tests/firmware_signal_codec.cpp` réussie avec `g++ -std=c++11 -Wall -Wextra -Werror`. |
| Limites et conversion des longues durées | Cas limites, préservation durée/polarité des intervalles supérieurs à 65535 µs, budget des répétitions et 500 séquences générées vérifiés par la suite C++. |
| Compilation pour ESP32 | **Réussie** pour `esp32dev`, avec les versions de référence indiquées ci-dessous. |
| Interface de bureau en mode démonstration | Parcours de capture, sauvegarde, annulation, émission simulée, analyse, recherche, renommage et suppression vérifiés dans le navigateur. |
| Export / import dans le navigateur | Export JSON téléchargé, suppression d’un exemple puis réimport confirmé : commande restaurée, autres exemples conservés. |
| Interface étroite | Contrôle visuel dans un cadre 390 × 844 (375 px utiles avec la barre de défilement), navigation et dialogue de capture vérifiés, aucune largeur de page excédentaire. |
| Téléchargement du firmware | Archive du dossier Arduino complet téléchargée depuis le guide intégré. |
| Essai physique ESP32 / télécommande / appareil | À effectuer avec votre montage. |

## Tests JavaScript

Depuis le dossier du projet, avec une version récente de Node.js :

```sh
node --test tests/*.test.mjs
```

Les tests du projet couvrent les modules disponibles dans `tests/`. Les catégories pertinentes sont :

- Validation stricte des durées, paramètres, noms, métadonnées et limites de capacité.
- Export puis import d’une bibliothèque ; refus atomique des fichiers invalides.
- Données provenant de l’utilisateur traitées comme du texte.
- Reconstitution de messages série découpés en plusieurs lectures ou regroupés dans une lecture.
- Accusés de réception intermédiaires et événements terminaux.
- Annulation, délais, erreur de protocole et fermeture de la connexion.
- Absence de retransmission automatique d’une commande d’émission.
- Nettoyage d’une ancienne capture à la reconnexion et refus d’interférer avec une émission déjà active.
- Protection d’une nouvelle session contre la fin tardive d’une ancienne connexion annulée.
- Refus de convertir une capture de démonstration explicitement identifiée en capture matérielle.

La suite a confirmé **22 tests réussis** sur les modules de validation, stockage et transport simulé. Les tests simulés ne confirment pas les niveaux électriques, la précision réelle des impulsions ou la portée de l’émetteur.

## Compilation du firmware

La compilation réelle pour la cible **ESP32 `esp32dev` a réussi** avec PlatformIO :

| Composant | Configuration vérifiée |
| --- | --- |
| PlatformIO | `6.1.18` |
| Plateforme Espressif32 | `6.9.0` |
| Cœur Arduino ESP32 | `2.0.17` |
| IRremoteESP8266 | `2.8.6` |
| ArduinoJson | `6.21.5` |
| RAM statique annoncée par la compilation | 62768 / 327680 octets |
| Flash annoncée par la compilation | 357877 / 1310720 octets |

Le fichier `firmware.bin` a été produit par le compilateur. La consommation mémoire affichée est celle du rapport de compilation ; elle ne mesure pas l’usage maximal du tas pendant une acquisition ou un import.

La configuration reproductible figure dans `firmware/platformio.ini`. Pour la reproduire, lancez `pio run` depuis le dossier `firmware/`.

Une compilation réussie vérifie la cohérence du programme et des bibliothèques pour la cible choisie. Elle ne confirme pas le fonctionnement d’une autre variante ESP32 ou d’un câblage différent.

## Vérification manuelle du site

### Parcours effectivement vérifiés sur ordinateur

Le navigateur a été utilisé pour :

- ouvrir le mode démonstration, lancer une capture simulée et afficher sa fenêtre de sauvegarde ;
- sauvegarder une nouvelle commande avec un nom d’appareil ;
- annuler une réception ;
- simuler trois émissions avec une pause de 60 ms ;
- ouvrir les durées brutes, zoomer à 4× et déplacer la fenêtre temporelle ;
- rechercher une commande, la renommer et la supprimer dans la bibliothèque ;
- quitter la démonstration et vérifier que la bibliothèque réelle reste vide.

Ces vérifications concernent **l’interface et les données simulées**. Les tests du transport série utilisent des flux simulés séparés ; aucun de ces parcours n’a envoyé de lumière infrarouge depuis une carte physique.

### Procédure de vérification complémentaire

| Essai | Résultat attendu |
| --- | --- |
| Ouvrir le site sur HTTPS ou localhost | Interface visible ; statut initial déconnecté. |
| Activer la démonstration | Signaux clairement identifiés comme exemples ; aucun port ouvert et aucune émission physique. |
| Explorer la bibliothèque de démonstration | Sélection, visualisation et modification des informations cohérentes. |
| Zoomer et parcourir une courbe | Axe temporel et intervalles conservant les bonnes unités. |
| Exporter puis importer | Données cohérentes, sans remplacement silencieux d’une autre commande. |
| Importer un JSON invalide | Erreur lisible ; bibliothèque préexistante conservée. |
| Supprimer une commande | Commande supprimée après l’action prévue par l’interface ; autres commandes conservées. |
| Réduire la fenêtre | Fonctions principales accessibles sans texte illisible. |
| Fermer puis rouvrir le site | Bibliothèque réelle retrouvée sur la même origine et le même profil, si le stockage est disponible. |

## Premier essai avec votre ESP32

### 1. Vérifier la connexion

1. Téléversez le firmware fourni avec les versions indiquées.
2. Fermez les moniteurs série et les autres onglets utilisant la carte.
3. Ouvrez le dashboard sur HTTPS ou localhost dans un navigateur compatible.
4. Branchez la carte et sélectionnez son port depuis le bouton de connexion.
5. Vérifiez le statut connecté et l’absence d’erreur de négociation dans le journal.

**Résultat attendu :** le dashboard reconnaît le firmware et ses broches. Une annonce de démarrage ou un message du programme `R` / `S` ne doit pas être pris pour une négociation réussie.

### 2. Capturer une commande simple

1. Choisissez un bouton dont le résultat est facilement observable, par exemple une variation de volume sur une TV.
2. Démarrez l’écoute ; appuyez seulement après l’annonce de disponibilité.
3. Appuyez brièvement en visant le récepteur.
4. Vérifiez l’apparition de durées et d’une courbe, puis enregistrez la commande avec un nom explicite.

**Résultat attendu :** une seule capture récente, sans débordement signalé. Une pression effectuée avant le début de l’écoute ne doit pas être récupérée comme si elle venait d’avoir lieu.

### 3. Rejouer et vérifier l’appareil

1. Orientez votre LED IR vers l’appareil.
2. Choisissez la commande sauvegardée, une seule émission et la porteuse adaptée à votre matériel.
3. Lancez l’envoi et observez l’appareil.

**Résultat attendu :** la carte confirme la fin d’émission et l’appareil réagit. Si seule la confirmation logicielle apparaît, examinez la portée, la porteuse et la capture ; le dashboard n’a pas d’accusé de réception venant de l’appareil.

### 4. Valider plusieurs commandes et la persistance

1. Capturez deux commandes différentes, avec des noms distincts.
2. Sélectionnez et envoyez chacune ; vérifiez l’action correspondante.
3. Exportez la bibliothèque.
4. Débranchez puis rebranchez l’ESP32 et reconnectez-le.
5. Rejouez une commande déjà sauvegardée, sans nouvelle capture.
6. Rechargez le site et vérifiez que la bibliothèque est toujours présente.

**Résultat attendu :** les commandes restent disponibles car le navigateur conserve les données complètes ; chaque envoi transfère le signal sélectionné à l’ESP32.

### 5. Vérifier les interruptions

| Action | Résultat attendu |
| --- | --- |
| Lancer l’écoute et annuler | Retour à un état disponible ; pas de capture après annulation. |
| Lancer l’écoute sans appuyer | Fin de l’attente après le délai prévu. |
| Débrancher pendant l’attente | Statut déconnecté et opération terminée avec information lisible. |
| Rebrancher et reconnecter | Nouvelle négociation ; réception de nouveau utilisable. |
| Effectuer une capture après un envoi | Pas de récupération d’une ancienne émission de votre propre LED. |

### 6. Essayer un climatiseur

1. Réglez la télécommande sur un état précis et notez-le.
2. Choisissez une pause de fin de trame adaptée, par exemple 50 ms comme point de départ.
3. Capturez une pression et nommez le résultat selon l’état complet.
4. Rejouez et vérifiez **tous les réglages concernés**, pas uniquement la température.
5. En cas de message incomplet, essayez un réglage de pause plus long dans la plage prévue. Si plusieurs pressions sont réunies, raccourcissez-le et appuyez plus brièvement.

**Résultat attendu :** le préréglage est reproduit sur un appareil compatible. Des échecs sur certains modèles peuvent nécessiter une analyse du protocole et ne se corrigent pas nécessairement avec une simple répétition brute.

## Ce qui reste à mesurer avec le matériel

- Compatibilité avec vos télécommandes et leurs porteuses.
- Détection des trames complètes, notamment pour les climatiseurs.
- Portée et orientation de votre émetteur.
- Différence entre la commande originale et la réémission dans les cas de répétitions ou de bits alternants.
- Précision effective des durées, si vous souhaitez la quantifier avec un oscilloscope ou un analyseur logique.

Pour votre rapport de traitement du signal, vous pouvez conserver une capture originale, le tableau CSV et une observation de la réaction de l’appareil. Une mesure temporelle externe permettrait de comparer plus précisément les impulsions reçues et reproduites.
