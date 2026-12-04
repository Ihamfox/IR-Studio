> Mise à jour 1.1 : consultez `UPDATE-1.1.txt` à la racine du projet pour les nouveaux états de capture, le code hexadécimal et la procédure de mise à jour. Les sections historiques ci-dessous proviennent du pack initial.

# IR Studio

**Acquisition, visualisation et reproduction de signaux infrarouges avec un ESP32 et une interface web.**

Le site communique avec l’ESP32 par USB. La carte reçoit les signaux de votre télécommande, transmet leurs durées au navigateur et reproduit les commandes choisies avec votre émetteur infrarouge.

## Démarrage rapide

1. **Téléversez le nouveau firmware** `firmware/IRStudio/IRStudio.ino` sur l’ESP32. Le programme initial avec les lettres `R` et `S` doit être remplacé : le dashboard échange des messages JSON contenant les signaux complets.
2. **Fermez le moniteur série Arduino**, ainsi que tout autre logiciel utilisant le port de la carte.
3. **Ouvrez le site en HTTPS**, ou lancez `python start-local.py` et ouvrez `http://localhost:8000` dans Chrome sur votre PC.
4. Branchez la carte avec un **câble USB permettant le transfert de données**, puis cliquez sur **Connecter l’ESP32** et sélectionnez son port.
5. Lancez une réception, pointez la télécommande vers le récepteur et appuyez brièvement sur un bouton. Donnez un nom à la commande et enregistrez-la.
6. Orientez votre émetteur vers l’appareil, choisissez la commande sauvegardée et lancez l’envoi.

Vous pouvez d’abord explorer l’interface en **mode démonstration**. Les signaux de démonstration sont des exemples illustratifs ; ils ne constituent pas une bibliothèque de codes universels.

## Contenu du dossier

| Élément | Utilité |
| --- | --- |
| `site/` | Tous les fichiers du site à héberger. Aucune compilation nécessaire. |
| `firmware/IRStudio/` | Projet Arduino complet : sketch `.ino`, implémentation `.cpp` et fichiers `.h`. |
| `firmware/platformio.ini` | Configuration alternative pour PlatformIO. |
| `start-local.py` | Petit serveur local Python, sans dépendance supplémentaire. |
| `docs/FIRMWARE.md` | Installation détaillée et fonctionnement du firmware. |
| `docs/PROTOCOL.md` | Format des échanges entre navigateur et carte. |
| `docs/TESTS.md` | Vérifications logicielles et procédure d’essai sur le matériel. |
| `tests/` | Tests automatisés JavaScript et tests C++ des durées du firmware. |

## Installer le firmware

La configuration fournie vise un **ESP32 classique**, par exemple un ESP32 Dev Module / WROOM. Les variantes C3, S3 ou les cartes réservant certaines broches à la PSRAM peuvent demander une adaptation de la configuration et des broches.

### Avec Arduino IDE

La configuration de référence est :

| Composant | Version |
| --- | --- |
| Carte Arduino « esp32 by Espressif Systems » | `2.0.17` |
| Bibliothèque `IRremoteESP8266` | `2.8.6` |
| Bibliothèque `ArduinoJson` | `6.21.5` |

1. Installez le package de cartes ESP32 dans le gestionnaire de cartes. Si nécessaire, ajoutez l’URL officielle `https://espressif.github.io/arduino-esp32/package_esp32_index.json` dans les préférences de l’IDE.
2. Sélectionnez la version de référence indiquée ci-dessus. Les changements majeurs du cœur ESP32 peuvent modifier les API de minuterie utilisées par les bibliothèques IR.
3. Installez les deux bibliothèques dans le gestionnaire de bibliothèques en choisissant les versions indiquées.
4. Ouvrez `firmware/IRStudio/IRStudio.ino`. **Conservez tous les fichiers du dossier `IRStudio` ensemble**, notamment `IRStudio.cpp`, `IRStudio.h` et `SignalCodec.h` : le `.ino` seul ne contient pas tout le programme.
5. Choisissez la carte adaptée et le port USB, puis téléversez.
6. Fermez le moniteur série avant de connecter le navigateur.

Les broches reprennent votre prototype : **récepteur sur GPIO 16**, **émetteur sur GPIO 17**, **115200 bauds**. Pour les modifier, utilisez les constantes `kRxPin` et `kTxPin` dans `IRStudio.cpp`. Conservez le circuit émetteur et le récepteur qui fonctionnent déjà avec votre montage. La masse doit être commune. Vérifiez les tensions et le pilotage de la LED selon vos composants ; le programme ne remplace pas les résistances ou le transistor du montage.

### Avec PlatformIO

Ouvrez le dossier `firmware/` avec PlatformIO, puis lancez :

```sh
pio run
pio run --target upload
```

La configuration épingle la plateforme `espressif32@6.9.0` et la carte `esp32dev`. Adaptez la carte si nécessaire. PlatformIO télécharge les dépendances lors de la première compilation.

## Ouvrir et héberger le site

### Essai sur votre PC

Depuis le dossier du projet :

```sh
python start-local.py
```

Sur Windows, la commande peut être :

```powershell
py start-local.py
```

Ouvrez ensuite **http://localhost:8000**. Arrêtez le serveur avec `Ctrl+C`.

Le serveur écoute uniquement sur le PC local. Il sert le contenu de `site/`, quel que soit le dossier depuis lequel vous avez lancé le script. Si le port 8000 est occupé :

```sh
python start-local.py --port 8080
```

Ne lancez pas le site en double-cliquant sur `index.html` : les modules JavaScript et les règles d’accès aux périphériques doivent être utilisés depuis une page correctement servie.

### Hébergement

Envoyez **le contenu de `site/`** vers votre hébergeur statique, en conservant les sous-dossiers. Le fichier `index.html` doit être à la racine du dossier que vous exposez. Le site peut également être servi dans un sous-dossier.

L’adresse publique doit utiliser **HTTPS**. Il n’y a aucun serveur applicatif, compte utilisateur, base de données distante ou clé API à configurer. Les fichiers de firmware et de documentation ne sont pas nécessaires au fonctionnement du site.

Ouvrez le dashboard dans un onglet normal. Si votre hébergeur impose une politique de permissions, elle doit autoriser le port série pour le site : `Permissions-Policy: serial=(self)`. Un aperçu intégré dans une iframe peut interdire l’accès au matériel même lorsque le site lui-même est correctement configuré.

Le navigateur demande explicitement quel port vous autorisez. L’hébergement du site ne donne pas automatiquement accès à votre carte à un serveur distant.

## Utiliser IR Studio

### Recevoir une commande

1. Connectez l’ESP32.
2. Choisissez les paramètres de réception. Une pause de fin de trame courte convient à de nombreuses télécommandes TV ; une pause plus longue peut être utile pour les trames de climatiseur composées de plusieurs parties.
3. Démarrez l’écoute. La carte efface son ancienne capture et attend un nouveau signal.
4. Appuyez brièvement sur le bouton de la télécommande en visant le récepteur.
5. Inspectez la courbe et nommez le signal, par exemple **TV salon — Volume +**.
6. Enregistrez-le dans la bibliothèque du navigateur.

La réception peut être annulée et s’arrête automatiquement après le délai choisi. Une capture dépassant la capacité prévue est signalée comme une erreur ; le firmware ne l’enregistre pas silencieusement en la tronquant.

### Envoyer une commande

1. Sélectionnez une commande réelle dans la bibliothèque.
2. Vérifiez la porteuse configurée, le nombre d’émissions et l’intervalle entre les émissions si vous les avez modifiés.
3. Orientez la LED infrarouge vers l’appareil et lancez l’envoi.

**« Signal transmis » signifie que la carte a terminé l’émission.** Le système ne reçoit pas d’accusé de réception de la TV ou du climatiseur. Vérifiez visuellement que l’appareil a exécuté l’action.

Le nombre d’émissions correspond au nombre total de répétitions de la séquence enregistrée. Par exemple, `1` envoie une fois et `3` envoie trois fois. Certains protocoles utilisent des trames de répétition particulières ou des bits alternants : rejouer une séquence brute n’implémente pas automatiquement toute leur logique.

### Bibliothèque et sauvegardes

Les commandes sont stockées dans le navigateur, pour l’adresse du site utilisée. Vous pouvez les nommer, les regrouper par appareil, les retrouver, les modifier et les supprimer.

Utilisez **Exporter** pour conserver un fichier JSON de sauvegarde, puis **Importer** pour le charger sur un autre PC ou une autre adresse du site. L’import vérifie le format et les limites des signaux avant de modifier la bibliothèque. Un fichier invalide ne doit pas produire une bibliothèque partiellement importée.

Un changement de domaine, de profil de navigateur ou l’effacement des données du site peut rendre votre bibliothèque locale indisponible. Le mode privé peut aussi supprimer ses données à la fermeture. **Exportez vos commandes avant ces changements.** La bibliothèque physique et la démonstration sont séparées ; les exemples ne sont pas présentés comme des captures de votre matériel.

### Observer le signal

La courbe représente une **enveloppe démodulée** : des périodes de présence d’infrarouge alternent avec des pauses. L’axe horizontal représente le temps. Vous pouvez inspecter les intervalles, zoomer et exporter les durées en CSV.

La fréquence de porteuse affichée est un **paramètre de réémission**. Le TSOP ne fournit pas la mesure directe des oscillations de la porteuse : une valeur de 38 kHz ne signifie pas que le dashboard a mesuré une porteuse à 38 kHz.

Lorsqu’un protocole est reconnu, son nom et les informations décodées peuvent être affichés. Une commande marquée `UNKNOWN` peut toujours contenir une séquence brute exploitable, sous réserve d’une capture complète et d’une réémission compatible.

## Cas particulier des climatiseurs

De nombreuses télécommandes de climatiseurs envoient **l’état complet** : marche/arrêt, température, mode et ventilation. Une capture peut donc correspondre à **Clim — Froid, 24 °C, ventilation automatique**, plutôt qu’à une opération abstraite « température + ».

Nommez ces commandes comme des préréglages. Rejouer un signal ne permet pas d’inventer un autre état sans connaître le protocole correspondant. Une pause de fin de trame plus longue peut capturer les différentes parties d’un message, mais elle peut aussi réunir plusieurs répétitions. Testez le réglage sur votre télécommande.

## Dépannage

| Problème | À vérifier |
| --- | --- |
| Le navigateur n’offre pas l’accès au port série | Utilisez un navigateur de bureau prenant en charge Web Serial, par exemple Chrome, sur HTTPS ou localhost. Ouvrez le site dans un onglet normal. |
| Aucun port n’apparaît | Câble USB de données, carte correctement alimentée, port détecté par le système, pilote USB adapté à votre carte si nécessaire. |
| Port occupé / connexion refusée | Fermez le moniteur série Arduino, PlatformIO et les autres onglets déjà connectés. |
| Le port s’ouvre mais l’ESP32 n’est pas reconnu | Vérifiez que le nouveau firmware JSON est bien téléversé, et non l’ancien programme `R` / `S`. Consultez le journal. |
| La carte redémarre à la connexion | Certaines cartes se réinitialisent à l’ouverture du port. Attendez la fin de la synchronisation. |
| Aucun signal reçu | Broche du récepteur, alimentation, masse, orientation, distance et compatibilité de la porteuse avec le récepteur. Appuyez après le début de l’écoute. |
| Capture trop longue / débordement | Relâchez le bouton, réduisez la pause de fin de trame si vous capturez plusieurs répétitions. Certaines trames peuvent dépasser les limites du projet. |
| Transmission terminée, mais aucune réaction | Orientation et portée de la LED, montage émetteur, porteuse configurée, intégrité de la capture, nombre de répétitions et particularités du protocole. |
| La clim applique plusieurs réglages | Le message capturé représente probablement un état complet ; utilisez un nom de préréglage. |
| Commandes absentes sur un autre ordinateur | Importez votre sauvegarde JSON. Le stockage est local à chaque navigateur et à chaque origine. |
| Import ou sauvegarde refusé | Vérifiez le format du fichier, les limites et l’espace de stockage du navigateur. Exportez les données existantes avant de nettoyer le stockage. |

## Portée et limites

- Le matériel reproduit des commandes **infrarouges**. Il ne transforme pas les télécommandes Bluetooth ou radio en commandes IR.
- L’ESP32 assure les durées précises ; le navigateur transmet les données et affiche les résultats.
- Les signaux acceptés contiennent de 3 à 2048 intervalles, chacun de 1 à 130000 µs, pour une durée totale maximale de 2 secondes par séquence.
- La porteuse est réglable entre 30 et 60 kHz. Cela ne garantit pas que votre récepteur et votre émetteur fonctionnent de manière identique sur toute cette plage.
- La bibliothèque est limitée à 200 commandes. La taille maximale d’un fichier d’import est de 5 Mio.
- La reproduction brute couvre de nombreux cas, mais ne garantit pas tous les appareils ni toutes les règles de répétition d’un protocole.
- Les essais logiciels et les essais avec votre carte sont distincts. Consultez `docs/TESTS.md` pour les vérifications effectivement réalisées et la procédure matérielle.

## Vérifications réalisées

Le firmware a été **compilé avec succès pour l’ESP32 `esp32dev`** avec les versions de référence. Les modules JavaScript et le transport série simulé ont passé **22 tests automatisés**. Le parcours de bureau a également été essayé en mode démonstration : capture, sauvegarde, annulation, émission simulée, visualisation, recherche et gestion des commandes, export et réimport JSON. La mise en page et le dialogue de capture ont été inspectés à une largeur de téléphone.

La capture et la réémission avec **votre montage physique** restent à tester. `docs/TESTS.md` distingue les vérifications logicielles déjà réalisées et la procédure matérielle à suivre.

## Sources techniques

- [Web Serial — documentation MDN](https://developer.mozilla.org/en-US/docs/Web/API/Web_Serial_API)
- [Lire et écrire sur un port série — Chrome for Developers](https://developer.chrome.com/docs/capabilities/serial/)
- [Contextes sécurisés — MDN](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts)
- [IRremoteESP8266 — bibliothèque officielle](https://github.com/crankyoldgit/IRremoteESP8266)
- [IRremoteESP8266 — questions fréquentes et cas des climatiseurs](https://github.com/crankyoldgit/IRremoteESP8266/wiki/Frequently-Asked-Questions)
- [IRrecvDumpV2 — exemple officiel de capture](https://github.com/crankyoldgit/IRremoteESP8266/blob/v2.8.6/examples/IRrecvDumpV2/IRrecvDumpV2.ino)
- [Récepteurs TSOP382 / TSOP384 — documentation Vishay](https://www.vishay.com/docs/82491/tsop382.pdf)

Les exemples et les captures de démonstration servent à comprendre l’interface. Les commandes destinées à votre matériel doivent être acquises et validées avec vos propres appareils.
