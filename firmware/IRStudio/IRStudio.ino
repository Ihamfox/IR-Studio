// IR Studio — USB infrared learning/replay dashboard firmware.
// Open this sketch WITH the other files in this folder.
// Supported baseline: ESP32 Arduino 2.0.17, IRremoteESP8266 2.8.6,
// ArduinoJson 6.21.5. See ../../docs/FIRMWARE.md.
#include "IRStudio.h"

void setup() { IRStudio::begin(); }
void loop() { IRStudio::tick(); }
