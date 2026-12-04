> Mise à jour 1.1 : consultez `UPDATE-1.1.txt` à la racine du projet pour les nouveaux états de capture, le code hexadécimal et la procédure de mise à jour. Les sections historiques ci-dessous proviennent du pack initial.

# Protocole USB — IR Studio v1

## Transport et conventions

- Liaison série à **115200 bauds**, 8 bits de données, sans parité, 1 bit de stop.
- Texte UTF-8, **un objet JSON par ligne**, terminé par `\n`. Le lecteur du navigateur accepte également `\r\n`.
- Chaque requête contient `v: 1`, un `id` textuel non vide de 40 octets au maximum et un champ `cmd`. Le navigateur génère des identifiants ASCII.
- Chaque réponse contient `v: 1`, un champ `event` et, lorsqu’elle répond à une requête, son `id`.
- La carte peut annoncer son démarrage avec `event: "ready"` sans identifiant de requête. L’interface vérifie ensuite une réponse à sa propre requête `hello` avant de déclarer la connexion utilisable.
- Les trames série peuvent arriver en plusieurs morceaux ou plusieurs lignes peuvent arriver ensemble. Une lecture USB ne correspond pas nécessairement à un message complet.
- Aucun envoi IR n’est déclenché à la connexion. Le navigateur ne réessaie jamais automatiquement une commande d’émission.

Les commandes historiques `R` et `S` du prototype ne font pas partie de ce protocole.

## Types et limites

Les nombres indiqués comme entiers doivent réellement être des nombres JSON entiers. Les chaînes numériques, les valeurs négatives, les fractions et les champs hors limites sont refusés.

| Champ | Type et limites | Signification |
| --- | --- | --- |
| `v` | Entier, valeur `1` | Version du protocole. |
| `id` | Chaîne ASCII de 1 à 40 caractères | Identifiant généré par le navigateur pour une requête. |
| `raw` | Tableau de 3 à 2048 entiers | Durées alternées de salves et de pauses, en µs. |
| Élément de `raw` | Entier de 1 à 130000 | Durée d’un intervalle. |
| Somme de `raw` | Au plus 2000000 µs | Durée d’une séquence complète. |
| `carrierKhz` | Entier de 30 à 60, défaut `38` | Porteuse configurée pour la réémission. |
| `timeoutMs` | Entier de 1000 à 60000, défaut `15000` | Durée maximale d’attente d’une capture. |
| `captureGapMs` | Entier de 15 à 100, défaut `50` | Silence déterminant la fin d’une trame. |
| `repeatCount` | Entier de 1 à 5, défaut `1` | Nombre total d’émissions de la séquence. |
| `repeatGapMs` | Entier de 20 à 1000, défaut `40` | Pause entre deux émissions complètes. |
| Durée d’envoi totale | Au plus 10000000 µs | Séquences répétées et pauses intermédiaires comprises. |
| Ligne de requête | Au plus 20000 octets | Objet JSON complet, hors fin de ligne. |

La première durée de `raw` est une **salve IR** ; la deuxième est une **pause** ; l’alternance continue. La pause précédant la réception du message n’est pas incluse. Les zéros de durée ne font pas partie du format externe.

La durée totale d’une émission répétée est :

```text
sum(raw) × repeatCount + repeatGapMs × 1000 × (repeatCount − 1)
```

Les salves ou pauses de plus de 65535 µs restent entières dans ce protocole. Le firmware les transforme seulement au moment de l’émission pour respecter le type `uint16_t` de `sendRaw`, avec des séparateurs de durée nulle internes préservant la durée et l’alternance.

## Connexion : `hello`

Requête :

```json
{"v":1,"id":"hello_1","cmd":"hello"}
```

Réponse :

```json
{"v":1,"id":"hello_1","event":"ready","firmware":"1.0.0","rxPin":16,"txPin":17,"baudRate":115200,"maxRawLength":2048,"maxFrameUs":2000000,"carrierMinKhz":30,"carrierMaxKhz":60}
```

La carte peut inclure des métadonnées supplémentaires. Le navigateur ne doit pas confondre une ligne de démarrage ESP32 ou une ancienne sortie de débogage avec une réponse valide.

Certaines cartes redémarrent lors de l’ouverture du port USB. La connexion attend donc une négociation valide dans un délai borné ; seule la commande `hello` est réessayée pendant cette synchronisation.

## Vérification : `ping`

```json
{"v":1,"id":"ping_1","cmd":"ping"}
```

```json
{"v":1,"id":"ping_1","event":"pong"}
```

Cette commande ne lance aucune acquisition et aucune émission.

## Acquisition : `capture`

```json
{"v":1,"id":"capture_1","cmd":"capture","timeoutMs":15000,"captureGapMs":50,"carrierKhz":38}
```

La carte réarme le récepteur et accuse réception :

```json
{"v":1,"id":"capture_1","event":"listening","timeoutMs":15000,"captureGapMs":50,"carrierKhz":38}
```

Puis elle envoie un événement terminal : `captured`, `timeout`, ou `error`. La réception doit se terminer après cet événement. Les trames reconnues comme de simples répétitions sont ignorées pour attendre un message complet.

Exemple de résultat **artificiel**, destiné uniquement à illustrer le format :

```json
{"v":1,"id":"capture_1","event":"captured","raw":[9000,4500,560,560,560,1690,560],"carrierKhz":38,"captureGapMs":50,"protocol":"UNKNOWN","bits":0,"value":"","description":"","repeat":false,"overflow":false,"durationUs":17430}
```

Les champs `value` et `description` peuvent être absents ou vides. Une valeur décodée est une **chaîne**, notamment pour préserver les grands codes hexadécimaux que JavaScript ne pourrait pas représenter exactement comme nombres ordinaires.

`carrierKhz` reprend le réglage demandé. Il ne s’agit pas d’une mesure de fréquence. `durationUs` correspond à la somme des durées transmises. Les métadonnées de protocole sont informatives ; la réémission utilise les durées brutes.

Sans signal reçu avant le délai :

```json
{"v":1,"id":"capture_1","event":"timeout"}
```

Une capture incomplète ou débordant la capacité est signalée par une erreur. Un événement `captured` normal n’annonce jamais une capture volontairement tronquée.

## Annulation : `cancel`

L’annulation possède son propre identifiant :

```json
{"v":1,"id":"cancel_1","cmd":"cancel"}
```

```json
{"v":1,"id":"cancel_1","event":"cancelled","captureId":"capture_1"}
```

`captureId` indique la capture annulée. Sa valeur est `null` lorsqu’aucune capture n’était active. Le navigateur termine aussi la requête de capture correspondante lorsqu’il reçoit cette réponse.

Cette commande annule l’attente d’une réception. Elle ne constitue pas une interruption d’urgence d’un appel `sendRaw` déjà en cours.

## Émission : `send`

Exemple **artificiel** utilisant la même courte séquence de démonstration du format :

```json
{"v":1,"id":"send_1","cmd":"send","raw":[9000,4500,560,560,560,1690,560],"carrierKhz":38,"repeatCount":1,"repeatGapMs":40}
```

La carte valide l’intégralité de la demande avant d’émettre :

```json
{"v":1,"id":"send_1","event":"sending"}
```

Puis elle confirme la fin :

```json
{"v":1,"id":"send_1","event":"sent","repeatCount":1,"durationUs":17430}
```

`durationUs` correspond à la durée programmée complète, pauses intermédiaires comprises. Ce champ n’est pas une mesure à l’oscilloscope du temps réel d’exécution.

Le récepteur est désactivé pendant l’émission. `sent` signifie que l’émission a été exécutée par la carte, sans confirmer la réaction de l’appareil cible.

## Erreurs

```json
{"v":1,"id":"send_2","event":"error","code":"invalid_raw","message":"Intervals must be 1..130000 us; frame <= 2000000 us."}
```

Les codes exacts sont définis dans le firmware. Le navigateur doit accepter un code d’erreur supplémentaire sans planter et afficher un message utile. L’identifiant peut être absent lorsque la requête n’a pas pu être lue suffisamment pour en extraire un.

Situations à traiter :

- JSON incomplet ou invalide, version non prise en charge, commande inconnue.
- Ligne trop longue, suivie d’une resynchronisation à la prochaine fin de ligne.
- Identifiant manquant ou invalide.
- Arguments de mauvais type ou dépassant les limites.
- Nouvelle capture ou émission demandée alors qu’une opération incompatible est active.
- Débordement du récepteur ou signal dépassant les limites d’export.
- Déconnexion USB, interruption de lecture ou absence de réponse.

Les délais du navigateur s’ajoutent aux limites du firmware pour éviter qu’un bouton reste bloqué après une liaison interrompue. Un délai d’attente expiré sur un envoi n’autorise pas à renvoyer automatiquement le signal, car la première émission a pu avoir lieu.

## Fichier d’export de la bibliothèque

L’export du site utilise une enveloppe distincte des messages série :

```json
{
  "format": "ir-studio",
  "version": 1,
  "exportedAt": "2026-12-03T19:00:00.000Z",
  "signals": []
}
```

Chaque signal conserve notamment un identifiant, un nom, un appareil, un type d’appareil (`tv`, `ac` ou `other`), les durées, les réglages de réémission, les métadonnées de décodage, des dates et une origine (`hardware` ou `demo`).

Les noms d’appareils et de commandes sont limités à 80 caractères. La bibliothèque comporte au maximum 200 commandes et l’import accepte au maximum 5 Mio. L’importation valide tous les signaux avant de modifier la bibliothèque. Les exemples d’origine `demo` ne doivent pas être pris pour des acquisitions matérielles.

## Références

- [Web Serial](https://developer.mozilla.org/en-US/docs/Web/API/Web_Serial_API)
- [Exemple de communication série dans Chrome](https://developer.chrome.com/docs/capabilities/serial/)
- [IRremoteESP8266 2.8.6](https://github.com/crankyoldgit/IRremoteESP8266/tree/v2.8.6)
- [ArduinoJson 6 — documentation](https://arduinojson.org/v6/doc/)
