> Mise à jour 1.1 : consultez `UPDATE-1.1.txt` à la racine du projet pour les nouveaux états de capture, le code hexadécimal et la procédure de mise à jour. Les sections historiques ci-dessous proviennent du pack initial.

# Firmware ESP32 — IR Studio

Ce firmware remplace le programme de démonstration `R` / `S`. Il communique avec le site par des messages JSON, mémorise temporairement une capture, puis transmet ses durées au navigateur. La bibliothèque permanente des commandes se trouve dans le navigateur ; le firmware peut réémettre une commande que le site lui renvoie, même après un redémarrage de la carte.

## Carte et versions de référence

La configuration fournie cible un **ESP32 classique**, par exemple un ESP32 DevKit avec un module ESP32-WROOM-32. Dans Arduino IDE, sélectionner **ESP32 Dev Module**. Une carte ESP32-C3, S2, S3 ou un module avec broches réservées nécessite une vérification de son brochage et de sa configuration.

| Élément | Version de référence |
|---|---|
| Arduino IDE | 2.x |
| Paquet de cartes `esp32` par Espressif Systems | **2.0.17** |
| Bibliothèque `IRremoteESP8266` | **2.8.6** |
| Bibliothèque `ArduinoJson` par Benoit Blanchon | **6.21.5** |
| Alternative PlatformIO : plateforme `espressif32` | **6.9.0** |
| Paquet framework PlatformIO compilé | **3.20017.241212+sha.dcc1105b** (cœur Arduino 2.0.17) |

Ces versions sont volontairement fixées ensemble. Ne remplacez pas automatiquement le cœur ESP32 2.x par 3.x : l’API des timers utilisée par cette version d’IRremoteESP8266 diffère. Le projet PlatformIO fixe les dépendances dans `firmware/platformio.ini`.

## Branchement conservé

| Fonction | Broche ESP32 |
|---|---|
| Sortie logique du récepteur IR | **GPIO 16** |
| Commande de l’émetteur IR | **GPIO 17** |
| Communication et alimentation PC | USB, **115200 baud** |

Conserver votre montage fonctionnel. Les constantes `kRxPin` et `kTxPin` dans `IRStudio.cpp` permettent de changer les broches si nécessaire. Respecter le brochage et l’alimentation du récepteur réellement utilisé, avec une masse commune. L’entrée de l’ESP32 est en logique 3,3 V. Une LED IR nécessite une résistance et un étage de commande adaptés à son courant ; le site ne remplace pas ce circuit. Sur certains modules ESP32 avec PSRAM, GPIO 16 et 17 sont réservés : vérifier la référence exacte de la carte avant de les employer.

## Téléverser avec Arduino IDE

1. Installer Arduino IDE, puis ouvrir les préférences. Ajouter cette URL officielle aux URL supplémentaires du gestionnaire de cartes :

   `https://espressif.github.io/arduino-esp32/package_esp32_index.json`

2. Dans le gestionnaire de cartes, installer **esp32 by Espressif Systems**, version **2.0.17**.
3. Dans le gestionnaire de bibliothèques, installer **IRremoteESP8266 2.8.6**, puis **ArduinoJson 6.21.5**.
4. Extraire l’archive du projet. Ouvrir `firmware/IRStudio/IRStudio.ino` en conservant **tous les autres fichiers du dossier IRStudio** : `IRStudio.cpp`, `IRStudio.h`, `SignalCodec.h`.
5. Sélectionner **ESP32 Dev Module** et le port de votre carte. Utiliser un câble USB de données.
6. Cliquer sur **Téléverser**. Si votre carte ne passe pas automatiquement en mode programmation, maintenir **BOOT** lorsque l’IDE attend la connexion, puis le relâcher lorsque l’écriture commence.
7. **Fermer le moniteur série et le traceur série** avant de cliquer sur Connecter dans le site : le port ne doit pas être occupé par un autre programme.

Le site réalise lui-même une négociation `hello` après l’ouverture du port. Une carte qui redémarre à l’ouverture du port peut mettre quelques secondes à répondre.

## Alternative PlatformIO

Depuis le dossier `firmware` :

```sh
pio run
pio run --target upload
```

PlatformIO détecte normalement le port. Si plusieurs cartes sont branchées, préciser `--upload-port COM5` sur Windows ou le port correspondant sur votre système. Fermer tout moniteur après le téléversement.

## Comportement et limites

- Le récepteur reste en pause hors d’une capture demandée. Chaque nouvelle capture réarme une mémoire vierge ; une ancienne trame reçue au repos ne peut pas devenir votre nouvelle commande.
- Le délai d’écoute est compris entre **1 et 60 secondes**. Il est distinct du délai de fin de trame `captureGapMs` (**15 à 100 ms**).
- La capture et l’émission sont exclusives. Une capture peut être annulée. Une émission ne se coupe pas au milieu d’une trame.
- Une capture conserve jusqu’à **2048 durées**, en microsecondes. Les durées sont positives, au plus **130000 µs** chacune, pour une trame de **2 secondes** au maximum. Une capture hors limites produit une erreur ; elle n’est jamais tronquée volontairement.
- Les trames de répétition identifiées comme telles sont ignorées pendant l’apprentissage. Presser brièvement un bouton après le début de l’écoute pour enregistrer sa trame complète.
- `repeatCount` indique le nombre **total** de transmissions, de 1 à 5. Il répète la trame complète, avec un intervalle réglable de 20 à 1000 ms. La durée totale calculée ne doit pas dépasser 10 secondes. Ce réglage ne génère pas automatiquement les trames de répétition propres à chaque protocole.
- Une durée supérieure à 65535 µs est conservée intégralement. Pour l’API d’émission à 16 bits, le firmware la découpe en interne en segments de même polarité, séparés par des durées nulles. Ces zéros techniques ne figurent pas dans les captures enregistrées.
- `sent` confirme que la fonction d’émission est terminée. La carte n’a pas de retour de la télévision ou de la climatisation confirmant l’exécution.
- Les commandes sont exécutées uniquement sur demande du site. Un redémarrage ne déclenche aucune émission.

### Porteuse et représentation du signal

La porteuse de **38 kHz** est une valeur de départ configurable de 30 à 60 kHz. Elle n’est **pas mesurée** par ce montage. Un récepteur TSOP courant fournit l’enveloppe démodulée des rafales IR ; il ne livre ni l’amplitude lumineuse analogique ni la porteuse à mesurer. Le graphique représente des durées de rafales et de silences. La référence exacte du récepteur détermine aussi les fréquences auxquelles il est sensible.

### Téléviseur et climatiseur

Pour un téléviseur, essayer une fin de trame de **15 ms**, puis augmenter si la capture paraît incomplète. Pour un climatiseur, commencer par **50 ms** ; certains messages comportent plusieurs sections séparées par des silences. Un délai de **100 ms** peut aider pour une trame longue, mais peut aussi réunir plusieurs répétitions dans une seule capture.

Une commande de climatiseur représente souvent un **état complet** : marche, froid, température, ventilation. Donner à la capture un nom explicite, par exemple « Froid 24 °C · ventilation auto ». La répétition brute restitue cet état ; elle ne crée pas un réglage de température universel.

Le décodage reconnu est fourni comme information complémentaire. Pour une trame non reconnue, `protocol` vaut `UNKNOWN`, `bits` vaut 0 et aucune fausse valeur décodée n’est annoncée. La réémission repose toujours sur les durées brutes. Les télécommandes Bluetooth ou radio ne sont pas compatibles avec ce montage IR.

## Vérification manuelle minimale

1. Connecter la carte depuis le site et vérifier GPIO 16 / 17, puis le message de connexion.
2. Démarrer une réception et attendre le statut d’écoute avant d’appuyer sur la télécommande.
3. Vérifier une capture non vide, lui attribuer un nom et l’enregistrer.
4. Pointer l’émetteur vers l’appareil, lancer une émission et vérifier l’action réelle.
5. Débrancher puis rebrancher la carte. La commande sauvegardée doit toujours être disponible dans le même navigateur et sur la même adresse du site.
6. Essayer l’annulation d’une capture, son expiration sans appui et le débranchement pendant l’écoute.

## Sources techniques

- [IRremoteESP8266 2.8.6 — source du récepteur](https://github.com/crankyoldgit/IRremoteESP8266/blob/v2.8.6/src/IRrecv.cpp)
- [IRremoteESP8266 2.8.6 — conversion des durées longues](https://github.com/crankyoldgit/IRremoteESP8266/blob/v2.8.6/src/IRutils.cpp)
- [IRrecvDumpV2 — taille de capture et délai de fin de trame](https://github.com/crankyoldgit/IRremoteESP8266/blob/v2.8.6/examples/IRrecvDumpV2/IRrecvDumpV2.ino)
- [FAQ IRremoteESP8266 — commandes de climatisation](https://github.com/crankyoldgit/IRremoteESP8266/wiki/Frequently-Asked-Questions)
- [Installation Arduino ESP32](https://docs.espressif.com/projects/arduino-esp32/en/latest/installing.html)
- [Récepteurs TSOP382 / TSOP384 — sortie démodulée](https://www.vishay.com/docs/82491/tsop382.pdf)
