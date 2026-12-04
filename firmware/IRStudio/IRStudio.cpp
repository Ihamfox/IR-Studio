#include "IRStudio.h"
#include "SignalCodec.h"
#include "CaptureAnalysis.h"

#include <Arduino.h>
#include <ArduinoJson.h>
#include <IRremoteESP8266.h>
#include <IRrecv.h>
#include <IRsend.h>
#include <IRutils.h>
#include <driver/gpio.h>
#include <new>
#include <string.h>

namespace IRStudio {
namespace {
constexpr uint8_t kProtocolVersion = 1;
constexpr char kFirmwareVersion[] = "1.1.0";
constexpr uint16_t kRxPin = 16;
constexpr uint16_t kTxPin = 17;
constexpr uint32_t kBaudRate = 115200;
constexpr size_t kMaxIdLength = 40;
constexpr size_t kMaxLineBytes = 20000;
constexpr uint32_t kPartialLineTimeoutMs = 5000;
constexpr size_t kJsonCapacity = JSON_ARRAY_SIZE(kMaxRawLength) +
    JSON_OBJECT_SIZE(24) + 4096;

IRsend transmitter(kTxPin);
IRrecv* receiver = nullptr;
decode_results decoded;
uint8_t receiverGapMs = 15;
bool captureIsAc = false;
bool waitingForQuiet = false;
bool quietGuardAttached = false;
volatile bool quietGuardActive = false;
volatile bool quietLineHigh = false;
volatile uint32_t quietLastEdgeUs = 0;
portMUX_TYPE quietMux = portMUX_INITIALIZER_UNLOCKED;
uint16_t ignoredCaptures = 0;

DynamicJsonDocument requestDoc(kJsonCapacity);
char inputLine[kMaxLineBytes + 1];
size_t inputLength = 0;
bool discardLine = false;
uint32_t lastInputAt = 0;

uint32_t rawBuffer[kMaxRawLength];
uint16_t sendBuffer[kMaxExpandedLength];
size_t sendLength = 0;

bool capturing = false;
char captureId[kMaxIdLength + 1] = {};
uint32_t captureStartedAt = 0;
uint32_t captureTimeoutMs = 15000;
uint8_t captureCarrierKhz = 38;

bool sending = false;
char sendId[kMaxIdLength + 1] = {};
uint8_t sendCarrierKhz = 38;
uint8_t sendRepeatCount = 1;
uint8_t transmissionsDone = 0;
uint16_t sendGapMs = 40;
uint32_t lastTransmissionEndedAt = 0;
uint32_t sendTotalUs = 0;
char lastCompletedSendId[kMaxIdLength + 1] = {};

void writeJson(JsonDocument& document) {
  serializeJson(document, Serial);
  Serial.write('\n');
}

void initializeEvent(JsonDocument& document, const char* event,
                     const char* id = nullptr) {
  document["v"] = kProtocolVersion;
  document["event"] = event;
  if (id && *id) document["id"] = id;
}

void emitSimple(const char* event, const char* id) {
  StaticJsonDocument<256> message;
  initializeEvent(message, event, id);
  writeJson(message);
}

void emitError(const char* id, const char* code, const char* message) {
  StaticJsonDocument<512> response;
  initializeEvent(response, "error", id);
  response["code"] = code;
  response["message"] = message;
  writeJson(response);
}

void emitReady(const char* id = nullptr) {
  StaticJsonDocument<1024> response;
  initializeEvent(response, "ready", id);
  response["firmware"] = kFirmwareVersion;
  response["board"] = "ESP32";
  response["rxPin"] = kRxPin;
  response["txPin"] = kTxPin;
  response["baudRate"] = kBaudRate;
  response["maxRawLength"] = kMaxRawLength;
  response["maxFrameUs"] = kMaxFrameUs;
  response["maxIntervalUs"] = kMaxIntervalUs;
  response["maxTransmissionUs"] = kMaxTransmissionUs;
  response["maxLineBytes"] = kMaxLineBytes;
  response["captureBufferSize"] = kMaxRawLength + 1;
  response["carrierMinKhz"] = 30;
  response["carrierMaxKhz"] = 60;
  response["quietStartMs"] = kQuietStartUs / 1000;
  response["status"] = capturing ? (waitingForQuiet ? "arming" : "listening") :
      sending ? "sending" : "idle";
  JsonArray commands = response.createNestedArray("supports");
  commands.add("capture");
  commands.add("cancel");
  commands.add("send");
  commands.add("ping");
  writeJson(response);
}

bool readInteger(JsonObjectConst request, const char* key, uint32_t minimum,
                 uint32_t maximum, uint32_t fallback, uint32_t& result,
                 bool required = false) {
  if (!request.containsKey(key)) {
    if (required) return false;
    result = fallback;
    return true;
  }
  JsonVariantConst value = request[key];
  // Reject fractional numbers, negative values, booleans and numeric strings.
  if (!value.is<uint32_t>()) return false;
  result = value.as<uint32_t>();
  return result >= minimum && result <= maximum;
}

void IRAM_ATTR onQuietEdge() {
  portENTER_CRITICAL_ISR(&quietMux);
  if (quietGuardActive) {
    quietLastEdgeUs = micros();
    quietLineHigh = gpio_get_level(static_cast<gpio_num_t>(kRxPin)) != 0;
  }
  portEXIT_CRITICAL_ISR(&quietMux);
}

void stopQuietGuard() {
  portENTER_CRITICAL(&quietMux);
  quietGuardActive = false;
  portEXIT_CRITICAL(&quietMux);
  if (quietGuardAttached) {
    detachInterrupt(kRxPin);
    quietGuardAttached = false;
  }
  waitingForQuiet = false;
}

void pauseReceiver() {
  stopQuietGuard();
  if (receiver) receiver->pause();
}

bool configureReceiver(uint8_t gapMs) {
  // One enable per instance. Its destructor owns timer/ISR cleanup.
  if (receiver) return false;
  receiver = new (std::nothrow) IRrecv(kRxPin, kMaxRawLength + 1, gapMs, false);
  if (!receiver) return false;
  receiverGapMs = gapMs;
  receiver->setUnknownThreshold(6);
  receiver->enableIRIn();
  return true;
}

uint32_t captureRemainingMs() {
  return remainingCaptureMs(captureStartedAt, captureTimeoutMs, millis());
}

void emitCaptureState(const char* event) {
  StaticJsonDocument<512> response;
  initializeEvent(response, event, captureId);
  response["timeoutMs"] = captureRemainingMs();
  response["captureProfile"] = captureIsAc ? "ac" : "tv";
  response["captureGapMs"] = receiverGapMs;
  response["carrierKhz"] = captureCarrierKhz;
  if (waitingForQuiet) response["quietMs"] = kQuietStartUs / 1000;
  writeJson(response);
}

void beginQuietGuard() {
  pauseReceiver();
  if (receiver) {
    delete receiver;
    receiver = nullptr;
  }
  pinMode(kRxPin, INPUT);
  portENTER_CRITICAL(&quietMux);
  quietGuardActive = true;
  quietLastEdgeUs = micros();
  quietLineHigh = gpio_get_level(static_cast<gpio_num_t>(kRxPin)) != 0;
  portEXIT_CRITICAL(&quietMux);
  attachInterrupt(kRxPin, onQuietEdge, CHANGE);
  quietGuardAttached = true;
  portENTER_CRITICAL(&quietMux);
  quietLastEdgeUs = micros();
  quietLineHigh = gpio_get_level(static_cast<gpio_num_t>(kRxPin)) != 0;
  portEXIT_CRITICAL(&quietMux);
  waitingForQuiet = true;
  emitCaptureState("arming");
}

void handleCapture(JsonObjectConst request, const char* id) {
  if (capturing || sending) {
    emitError(id, "busy", "A capture or transmission is already active.");
    return;
  }

  bool isAc = false;
  if (request.containsKey("captureProfile")) {
    if (!request["captureProfile"].is<const char*>()) {
      emitError(id, "invalid_capture", "captureProfile must be tv or ac.");
      return;
    }
    JsonString profile = request["captureProfile"].as<JsonString>();
    if (profile.size() != 2 ||
        (strcmp(profile.c_str(), "tv") != 0 &&
         strcmp(profile.c_str(), "ac") != 0)) {
      emitError(id, "invalid_capture", "captureProfile must be tv or ac.");
      return;
    }
    isAc = strcmp(profile.c_str(), "ac") == 0;
  }

  uint32_t timeoutMs, gapMs, carrierKhz;
  if (!readInteger(request, "timeoutMs", 1000, 60000, 15000, timeoutMs) ||
      !readInteger(request, "captureGapMs", 15, 100, isAc ? 50 : 15, gapMs) ||
      !readInteger(request, "carrierKhz", 30, 60, 38, carrierKhz)) {
    emitError(id, "invalid_capture", "Invalid capture timeout, gap or carrier.");
    return;
  }

  strncpy(captureId, id, kMaxIdLength + 1);
  captureTimeoutMs = timeoutMs;
  captureCarrierKhz = static_cast<uint8_t>(carrierKhz);
  receiverGapMs = static_cast<uint8_t>(gapMs);
  captureIsAc = isAc;
  ignoredCaptures = 0;
  captureStartedAt = millis();
  capturing = true;
  beginQuietGuard();
}

void handleCancel(const char* id) {
  if (sending) {
    emitError(id, "busy", "An IR transmission cannot be cancelled mid-frame.");
    return;
  }
  StaticJsonDocument<384> response;
  initializeEvent(response, "cancelled", id);
  if (capturing) response["captureId"] = captureId;
  else response["captureId"] = nullptr;
  pauseReceiver();
  capturing = false;
  writeJson(response);
  captureId[0] = '\0';
}

void handleSend(JsonObjectConst request, const char* id) {
  if (capturing || sending) {
    emitError(id, "busy", "A capture or transmission is already active.");
    return;
  }
  if (strcmp(id, lastCompletedSendId) == 0) {
    emitError(id, "duplicate_id", "This transmission has already completed.");
    return;
  }
  uint32_t carrierKhz, repeatCount, repeatGapMs;
  if (!readInteger(request, "carrierKhz", 30, 60, 38, carrierKhz) ||
      !readInteger(request, "repeatCount", 1, 5, 1, repeatCount) ||
      !readInteger(request, "repeatGapMs", 20, 1000, 40, repeatGapMs) ||
      !request["raw"].is<JsonArrayConst>()) {
    emitError(id, "invalid_send", "Invalid carrier, repeat settings or raw array.");
    return;
  }
  JsonArrayConst raw = request["raw"].as<JsonArrayConst>();
  if (raw.size() < kMinRawLength || raw.size() > kMaxRawLength) {
    emitError(id, "invalid_length", "Raw data must contain 3 to 2048 intervals.");
    return;
  }
  size_t index = 0;
  for (JsonVariantConst interval : raw) {
    if (!interval.is<uint32_t>()) {
      emitError(id, "invalid_interval", "Each interval must be a positive integer.");
      return;
    }
    rawBuffer[index++] = interval.as<uint32_t>();
  }
  uint32_t frameUs = 0;
  RawStatus rawStatus = validateRaw(rawBuffer, raw.size(), frameUs);
  if (rawStatus != RawStatus::Ok) {
    emitError(id, "invalid_raw", "Intervals must be 1..130000 us; frame <= 2000000 us.");
    return;
  }
  if (!validTransmissionDuration(frameUs, static_cast<uint8_t>(repeatCount),
                                 static_cast<uint16_t>(repeatGapMs), sendTotalUs)) {
    emitError(id, "transmission_too_long", "Total transmission must not exceed 10 seconds.");
    return;
  }
  if (expandRaw(rawBuffer, raw.size(), sendBuffer, kMaxExpandedLength,
                sendLength) != RawStatus::Ok) {
    emitError(id, "invalid_raw", "Unable to expand raw durations for transmission.");
    return;
  }
  pauseReceiver();
  strncpy(sendId, id, kMaxIdLength + 1);
  sendCarrierKhz = static_cast<uint8_t>(carrierKhz);
  sendRepeatCount = static_cast<uint8_t>(repeatCount);
  sendGapMs = static_cast<uint16_t>(repeatGapMs);
  transmissionsDone = 0;
  sending = true;
  StaticJsonDocument<384> response;
  initializeEvent(response, "sending", id);
  response["repeatCount"] = sendRepeatCount;
  response["durationUs"] = sendTotalUs;
  writeJson(response);
}

void handleLine() {
  requestDoc.clear();
  const DeserializationError error = deserializeJson(requestDoc, inputLine,
      inputLength, DeserializationOption::NestingLimit(4));
  if (error || !requestDoc.is<JsonObject>()) {
    emitError(nullptr, "invalid_json", "Expected one JSON object per line.");
    return;
  }
  JsonObjectConst request = requestDoc.as<JsonObjectConst>();
  char id[kMaxIdLength + 1] = {};
  if (!request["id"].is<const char*>()) {
    emitError(nullptr, "invalid_id", "A nonempty request id of at most 40 characters is required.");
    return;
  }
  JsonString jsonId = request["id"].as<JsonString>();
  if (jsonId.size() == 0 || jsonId.size() > kMaxIdLength ||
      strlen(jsonId.c_str()) != jsonId.size()) {
    emitError(nullptr, "invalid_id", "A nonempty request id of at most 40 characters is required.");
    return;
  }
  memcpy(id, jsonId.c_str(), jsonId.size());
  if (!request["v"].is<uint8_t>() || request["v"].as<uint8_t>() != kProtocolVersion) {
    emitError(id, "unsupported_version", "This firmware requires protocol v=1.");
    return;
  }
  if (!request["cmd"].is<const char*>()) {
    emitError(id, "invalid_command", "A command string is required.");
    return;
  }
  JsonString commandString = request["cmd"].as<JsonString>();
  if (strlen(commandString.c_str()) != commandString.size()) {
    emitError(id, "invalid_command", "Invalid command string.");
    return;
  }
  const char* command = commandString.c_str();
  if (strcmp(command, "hello") == 0) emitReady(id);
  else if (strcmp(command, "ping") == 0) emitSimple("pong", id);
  else if (strcmp(command, "capture") == 0) handleCapture(request, id);
  else if (strcmp(command, "cancel") == 0) handleCancel(id);
  else if (strcmp(command, "send") == 0) handleSend(request, id);
  else emitError(id, "unknown_command", "Supported commands: hello, ping, capture, cancel, send.");
}

void serviceSerial() {
  // Bound work per loop so receiving serial bytes cannot starve IR decoding.
  size_t processed = 0;
  while (Serial.available() && processed++ < 1024) {
    const char character = static_cast<char>(Serial.read());
    lastInputAt = millis();
    if (character == '\n') {
      if (!discardLine && inputLength > 0) {
        inputLine[inputLength] = '\0';
        handleLine();
      }
      inputLength = 0;
      discardLine = false;
    } else if (!discardLine) {
      if (inputLength >= kMaxLineBytes) {
        inputLength = 0;
        discardLine = true;
        emitError(nullptr, "line_too_long", "Serial message exceeds 20000 bytes.");
      } else inputLine[inputLength++] = character;
    }
  }
  if ((inputLength || discardLine) &&
      static_cast<uint32_t>(millis() - lastInputAt) >= kPartialLineTimeoutMs) {
    inputLength = 0;
    discardLine = false;
    emitError(nullptr, "line_timeout", "Incomplete serial message discarded after 5 seconds.");
  }
}

void finishCaptureError(const char* code, const char* message) {
  pauseReceiver();
  capturing = false;
  emitError(captureId, code, message);
  captureId[0] = '\0';
}

void retryCapture(const char* reason, const char* message) {
  ++ignoredCaptures;
  StaticJsonDocument<512> response;
  initializeEvent(response, "capture_retry", captureId);
  response["reason"] = reason;
  response["message"] = message;
  response["ignoredCaptures"] = ignoredCaptures;
  response["timeoutMs"] = captureRemainingMs();
  writeJson(response);
  // Retrying does not extend the original capture deadline.
  beginQuietGuard();
}

void serviceQuietGuard() {
  bool high;
  uint32_t lastEdge;
  portENTER_CRITICAL(&quietMux);
  high = quietLineHigh;
  lastEdge = quietLastEdgeUs;
  portEXIT_CRITICAL(&quietMux);

  if (!quietStartReady(high, lastEdge, micros()) ||
      gpio_get_level(static_cast<gpio_num_t>(kRxPin)) == 0) return;

  stopQuietGuard();
  if (!configureReceiver(receiverGapMs)) {
    finishCaptureError("out_of_memory", "Unable to allocate the IR capture buffer.");
    return;
  }

  // A mark beginning during ISR handoff must not become a partial first mark.
  if (gpio_get_level(static_cast<gpio_num_t>(kRxPin)) == 0) {
    beginQuietGuard();
    return;
  }
  emitCaptureState("listening");
}

void serviceCapture() {
  if (!capturing) return;

  if (captureRemainingMs() == 0) {
    pauseReceiver();
    capturing = false;
    emitSimple("timeout", captureId);
    captureId[0] = '\0';
    return;
  }
  if (waitingForQuiet) {
    serviceQuietGuard();
    return;
  }
  if (!receiver) {
    finishCaptureError("receiver_unavailable", "The IR receiver could not be armed.");
    return;
  }
  if (!receiver->decode(&decoded)) return;
  if (decoded.overflow) {
    finishCaptureError("capture_overflow",
        "Capture buffer is full; shorten the press or capture gap.");
    return;
  }
  if (decoded.rawlen < kMinRawLength + 1) {
    receiver->resume();
    return;
  }

  const size_t acquiredLength = decoded.rawlen - 1;
  if (acquiredLength > kMaxRawLength) {
    finishCaptureError("capture_overflow",
        "Capture exceeds the maximum supported length.");
    return;
  }

  for (size_t i = 0; i < acquiredLength; ++i)
    rawBuffer[i] = static_cast<uint32_t>(decoded.rawbuf[i + 1]) * kRawTick;

  uint32_t acquiredDurationUs = 0;
  if (validateRaw(rawBuffer, acquiredLength, acquiredDurationUs) != RawStatus::Ok) {
    finishCaptureError("invalid_capture",
        "Captured timings are outside supported limits.");
    return;
  }

  uint32_t acquiredMaxSpaceUs = 0;
  for (size_t i = 1; i < acquiredLength; i += 2)
    if (rawBuffer[i] > acquiredMaxSpaceUs) acquiredMaxSpaceUs = rawBuffer[i];

  const bool sourceRepeat = decoded.repeat;
  size_t selectedStart = 0;
  size_t length = acquiredLength;
  String protocol = typeToString(decoded.decode_type, false);
  uint16_t bits = decoded.decode_type == UNKNOWN ? 0 : decoded.bits;
  String value = decoded.decode_type == UNKNOWN
      ? String() : resultToHexidecimal(&decoded);
  bool selectedNec = false;

  // AC and other recognized protocols keep their complete measured sequences.
  if (!captureIsAc &&
      (decoded.decode_type == UNKNOWN || decoded.decode_type == NEC)) {
    const NecCapture candidate = inspectNecCapture(rawBuffer, acquiredLength);

    if (candidate.kind == NecCaptureKind::Complete) {
      decode_results verified = decoded;
      // Verify using the library's supported public API and original timings.
      if (candidate.start / 2 <= UINT8_MAX &&
          receiver->decode(&verified, nullptr,
              static_cast<uint8_t>(candidate.start / 2)) &&
          verified.decode_type == NEC && !verified.repeat &&
          verified.bits == 32 && verified.value == candidate.value) {
        selectedStart = candidate.start;
        length = kNecFrameIntervals;
        protocol = "NEC";
        bits = 32;
        char code[11];
        snprintf(code, sizeof(code), "0x%08lX",
            static_cast<unsigned long>(candidate.value));
        value = code;
        selectedNec = true;
      }
    } else if (candidate.kind == NecCaptureKind::Ambiguous) {
      retryCapture("multiple_commands",
          "Different NEC commands were captured together. Release the remote "
          "and press one button when listening.");
      return;
    } else if (candidate.kind == NecCaptureKind::RepeatOnly) {
      const bool onlyRepeat = candidate.start == 0 && acquiredLength == 3;
      retryCapture(onlyRepeat ? "repeat_only" : "incomplete_nec",
          "No complete NEC command found. Release the button, wait for "
          "listening, then press again.");
      return;
    }
  }

  // Some protocols flag complete payload-bearing frames as repeats.
  // Only a repeat with zero payload bits is inherently unusable on its own.
  if (!selectedNec && isPayloadFreeRepeat(decoded.repeat, decoded.bits)) {
    retryCapture("repeat_only",
        "Repeat without a complete payload. Release the button and press "
        "again when listening.");
    return;
  }

  uint32_t durationUs = 0;
  if (validateRaw(rawBuffer + selectedStart, length, durationUs) != RawStatus::Ok) {
    finishCaptureError("invalid_capture",
        "The selected frame is outside supported limits.");
    return;
  }

  pauseReceiver();
  capturing = false;
  StaticJsonDocument<1536> response;
  initializeEvent(response, "captured", captureId);
  response["carrierKhz"] = captureCarrierKhz;
  response["captureGapMs"] = receiverGapMs;
  response["captureProfile"] = captureIsAc ? "ac" : "tv";
  response["protocol"] = protocol;
  response["bits"] = bits;
  if (value.length()) response["value"] = value;
  response["repeat"] = false;
  response["overflow"] = false;
  response["durationUs"] = durationUs;
  response["sourceRepeat"] = sourceRepeat;
  response["acquiredIntervalCount"] = acquiredLength;
  response["acquiredDurationUs"] = acquiredDurationUs;
  response["acquiredMaxSpaceUs"] = acquiredMaxSpaceUs;
  response["selectedStartIndex"] = selectedStart;
  response["normalized"] = selectedStart != 0 || length != acquiredLength;

  String header;
  serializeJson(response, header);
  header.remove(header.length() - 1);
  Serial.print(header);
  Serial.print(F(",\"raw\":["));
  for (size_t i = 0; i < length; ++i) {
    if (i) Serial.write(',');
    Serial.print(rawBuffer[selectedStart + i]);
    if ((i & 63) == 0) yield();
  }
  Serial.println(F("]}"));
  captureId[0] = '\0';
}

void serviceTransmission() {
  if (!sending) return;
  if (transmissionsDone > 0 &&
      static_cast<uint32_t>(millis() - lastTransmissionEndedAt) < sendGapMs)
    return;
  // One frame is emitted atomically by IRremoteESP8266. The main loop runs
  // between frames; a capture cannot run while the emitter is active.
  transmitter.sendRaw(sendBuffer, static_cast<uint16_t>(sendLength),
                      sendCarrierKhz);
  lastTransmissionEndedAt = millis();
  ++transmissionsDone;
  if (transmissionsDone < sendRepeatCount) return;
  StaticJsonDocument<384> response;
  initializeEvent(response, "sent", sendId);
  response["repeatCount"] = sendRepeatCount;
  response["durationUs"] = sendTotalUs;
  writeJson(response);
  strncpy(lastCompletedSendId, sendId, kMaxIdLength + 1);
  sending = false;
  sendId[0] = '\0';
}
}  // namespace

void begin() {
  Serial.setRxBufferSize(32768);
  Serial.begin(kBaudRate);
  transmitter.begin();
  pinMode(kRxPin, INPUT);
  // No receiver interrupt exists until the first requested capture.
  emitReady();
}

void tick() {
  serviceSerial();
  serviceCapture();
  serviceTransmission();
  delay(1);
}
}  // namespace IRStudio
