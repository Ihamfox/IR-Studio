import { LIMITS, validateRaw, validateCaptureMetadata } from './signals.js';

const EVENTS = new Set(['ready', 'pong', 'arming', 'listening', 'capture_retry', 'captured', 'timeout', 'cancelled', 'sending', 'sent', 'error']);
const TERMINALS = {
  hello: new Set(['ready']),
  ping: new Set(['pong']),
  capture: new Set(['captured', 'timeout', 'cancelled']),
  cancel: new Set(['cancelled']),
  send: new Set(['sent']),
};

function failure(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause) error.cause = cause;
  return error;
}

function integer(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw failure('INVALID_ARGUMENT', `${label} doit être un entier entre ${min} et ${max}.`);
  }
  return value;
}

function emit(target, name, detail) {
  target.dispatchEvent(new CustomEvent(name, { detail }));
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function bounded(promise, milliseconds) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Délai dépassé.')), milliseconds); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Newline framing survives chunk boundaries, CRLF, oversized lines, and boot text. */
export class LineFramer {
  constructor(onLine, onOverflow = () => {}, maxLength = 32768) {
    this.onLine = onLine;
    this.onOverflow = onOverflow;
    this.maxLength = maxLength;
    this.buffer = '';
    this.discarding = false;
  }

  push(text) {
    let start = 0;
    while (start < text.length) {
      const newline = text.indexOf('\n', start);
      const end = newline === -1 ? text.length : newline;
      const fragment = text.slice(start, end);
      if (!this.discarding) {
        if (this.buffer.length + fragment.length > this.maxLength) {
          this.buffer = '';
          this.discarding = true;
          this.onOverflow();
        } else {
          this.buffer += fragment;
        }
      }
      if (newline === -1) break;
      if (!this.discarding) {
        const line = this.buffer.replace(/\r$/u, '');
        if (line.trim()) this.onLine(line);
      }
      this.buffer = '';
      this.discarding = false;
      start = newline + 1;
    }
  }
}

function validateReady(frame) {
  if (typeof frame.firmware !== 'string' || !frame.firmware || frame.firmware.length > 80) {
    throw failure('INCOMPATIBLE_FIRMWARE', 'Le firmware ne fournit pas une identification IR Studio valide.');
  }
  for (const [key, min, max] of [
    ['rxPin', 0, 48], ['txPin', 0, 48], ['baudRate', 115200, 115200],
    ['maxRawLength', 3, 2048], ['maxFrameUs', 1, 2000000],
    ['carrierMinKhz', 30, 60], ['carrierMaxKhz', 30, 60],
  ]) {
    if (!Number.isSafeInteger(frame[key]) || frame[key] < min || frame[key] > max) {
      throw failure('INCOMPATIBLE_FIRMWARE', `Les capacités du firmware sont incompatibles (${key}).`);
    }
  }
  if (frame.carrierMinKhz > frame.carrierMaxKhz) {
    throw failure('INCOMPATIBLE_FIRMWARE', 'La plage de porteuse annoncée par la carte est invalide.');
  }
  return frame;
}

function commandPayload(cmd, payload, readyInfo) {
  if (!TERMINALS[cmd]) throw failure('UNKNOWN_COMMAND', 'Commande série non reconnue.');
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw failure('INVALID_ARGUMENT', 'Les paramètres de commande sont invalides.');
  }
  if (cmd === 'capture') {
    const captureProfile = payload.captureProfile ?? 'tv';
    if (!['tv', 'ac'].includes(captureProfile)) throw failure('INVALID_ARGUMENT', 'Profil de capture non valide.');
    return {
      captureProfile,
      timeoutMs: integer(payload.timeoutMs ?? 15000, LIMITS.MIN_CAPTURE_TIMEOUT_MS, LIMITS.MAX_CAPTURE_TIMEOUT_MS, "Durée d'écoute"),
      captureGapMs: integer(payload.captureGapMs ?? (captureProfile === 'ac' ? 50 : 15), LIMITS.MIN_CAPTURE_GAP_MS, LIMITS.MAX_CAPTURE_GAP_MS, 'Seuil de fin de capture'),
      carrierKhz: integer(payload.carrierKhz ?? 38, readyInfo?.carrierMinKhz ?? 30, readyInfo?.carrierMaxKhz ?? 60, "Porteuse d'émission"),
    };
  }
  if (cmd === 'send') {
    if (payload.source === 'demo') throw failure('DEMO_SIGNAL', 'Un signal de démonstration ne peut pas être émis sur le matériel.');
    const raw = validateRaw(payload.raw);
    const repeatCount = integer(payload.repeatCount ?? 1, 1, LIMITS.MAX_REPEAT_COUNT, "Nombre d'émissions");
    const repeatGapMs = integer(payload.repeatGapMs ?? 40, LIMITS.MIN_REPEAT_GAP_MS, LIMITS.MAX_REPEAT_GAP_MS, 'Pause entre émissions');
    const durationUs = raw.reduce((sum, duration) => sum + duration, 0);
    if (raw.length > (readyInfo?.maxRawLength ?? LIMITS.MAX_RAW_LENGTH) || durationUs > (readyInfo?.maxFrameUs ?? LIMITS.MAX_FRAME_US)) {
      throw failure('SIGNAL_TOO_LONG', 'Ce signal dépasse la capacité annoncée par la carte.');
    }
    if (durationUs * repeatCount + (repeatCount - 1) * repeatGapMs * 1000 > LIMITS.MAX_TRANSMISSION_US) {
      throw failure('SIGNAL_TOO_LONG', 'La durée totale des émissions dépasse 10 secondes.');
    }
    return {
      raw,
      carrierKhz: integer(payload.carrierKhz ?? 38, readyInfo?.carrierMinKhz ?? 30, readyInfo?.carrierMaxKhz ?? 60, "Porteuse d'émission"),
      repeatCount,
      repeatGapMs,
    };
  }
  return {};
}

function defaultTimeout(cmd, payload) {
  if (cmd === 'capture') return payload.timeoutMs + 5000;
  if (cmd === 'send') {
    const frameUs = payload.raw.reduce((sum, duration) => sum + duration, 0);
    return Math.ceil(frameUs * payload.repeatCount / 1000 + (payload.repeatCount - 1) * payload.repeatGapMs) + 4000;
  }
  return 2500;
}

/**
 * Web Serial transport for IR Studio firmware protocol v1.
 * Events: statechange {state,info}; message {v,event,...}; log {direction,level,message}.
 * request('capture') resolves captured, timeout, or cancelled. Error frames reject.
 * A send request is never retried: a missing acknowledgement is an unknown outcome.
 */
export class SerialConnection extends EventTarget {
  #serial;
  #port = null;
  #reader = null;
  #writer = null;
  #readTask = null;
  #closingPromise = null;
  #pending = new Map();
  #sequence = 0;
  #session = 0;
  #startupDelayMs;
  #handshakeTimeoutMs;
  #handshakeAttempts;
  #physicalDisconnect;

  constructor({ serialProvider = globalThis.navigator?.serial, startupDelayMs = 300, handshakeTimeoutMs = 1400, handshakeAttempts = 6 } = {}) {
    super();
    this.#serial = serialProvider;
    this.#startupDelayMs = startupDelayMs;
    this.#handshakeTimeoutMs = handshakeTimeoutMs;
    this.#handshakeAttempts = handshakeAttempts;
    this.state = 'disconnected';
    this.readyInfo = null;
    this.#physicalDisconnect = (event) => {
      if (event.target === this.#port || event.port === this.#port) {
        this.#transportLost(failure('DISCONNECTED', 'Le câble USB a été débranché.'), this.#session);
      }
    };
  }

  static get supported() {
    return Boolean(globalThis.navigator?.serial && globalThis.isSecureContext !== false);
  }

  get supported() { return Boolean(this.#serial?.requestPort); }
  get isConnected() { return this.state === 'connected'; }

  #setState(state) {
    this.state = state;
    emit(this, 'statechange', { state, info: this.readyInfo });
  }

  #log(direction, level, message) {
    emit(this, 'log', { direction, level, message });
  }

  async connect() {
    if (this.state !== 'disconnected') throw failure('BUSY', 'Une connexion est déjà ouverte ou en cours.');
    if (!this.supported) {
      throw failure('UNSUPPORTED', 'Web Serial est indisponible. Ouvrez ce site en HTTPS ou sur localhost dans un navigateur compatible, par exemple Chrome sur PC.');
    }
    this.#setState('connecting');
    const session = ++this.#session;
    let selectedPort;
    try {
      // Must happen before the first await so the browser retains the user's click.
      const selection = this.#serial.requestPort();
      selectedPort = await selection;
      if (session !== this.#session) throw failure('CANCELLED', 'Connexion annulée.');
      this.#port = selectedPort;
      await selectedPort.open({ baudRate: 115200, bufferSize: 32768 });
      if (session !== this.#session) throw failure('CANCELLED', 'Connexion annulée.');
      if (!selectedPort.readable || !selectedPort.writable) throw failure('SERIAL_UNAVAILABLE', 'Le port série ne propose pas de flux de lecture et écriture.');
      this.#writer = selectedPort.writable.getWriter();
      this.#serial.addEventListener?.('disconnect', this.#physicalDisconnect);
      this.#readTask = this.#readLoop(selectedPort, session);
      if (this.#startupDelayMs) await delay(this.#startupDelayMs);

      let ready;
      for (let attempt = 0; attempt < this.#handshakeAttempts; attempt += 1) {
        if (session !== this.#session) throw failure('DISCONNECTED', 'Connexion interrompue.');
        try {
          ready = await this.request('hello', {}, this.#handshakeTimeoutMs);
          validateReady(ready);
          break;
        } catch (error) {
          if (error.code !== 'REQUEST_TIMEOUT') throw error;
        }
      }
      if (!ready) {
        throw failure('FIRMWARE_NOT_FOUND', "Le firmware IR Studio n'a pas répondu. Téléversez le programme fourni et fermez le moniteur série Arduino, puis reconnectez la carte.");
      }
      if (session !== this.#session) throw failure('DISCONNECTED', 'Connexion interrompue.');
      this.readyInfo = { ...ready, usbInfo: selectedPort.getInfo?.() ?? {} };
      if (ready.status === 'sending') {
        throw failure('DEVICE_BUSY', "L'ESP32 termine déjà une émission. Attendez quelques secondes, puis reconnectez-vous.");
      }
      if (['arming', 'listening'].includes(ready.status)) {
        // A separately powered board may retain a capture after its browser closes.
        await this.request('cancel');
        if (session !== this.#session) throw failure('DISCONNECTED', 'Connexion interrompue.');
        this.readyInfo.status = 'idle';
        this.#log('system', 'info', 'La réception précédente a été arrêtée. Le récepteur est prêt.');
      }
      this.#setState('connected');
      this.#log('system', 'success', `ESP32 connecté · firmware ${ready.firmware} · 115200 bauds`);
      return this.readyInfo;
    } catch (cause) {
      const error = typeof cause.code === 'string' ? cause : failure(
        cause.name === 'NotFoundError' ? 'USER_CANCELLED' : 'CONNECTION_FAILED',
        cause.name === 'NotFoundError' ? 'Sélection du port annulée.' : `Connexion impossible : ${cause.message || 'port série indisponible'}`,
        cause,
      );
      // If selection/open finished after cancellation, close that acquired port too.
      if (selectedPort && selectedPort !== this.#port) {
        try { await bounded(selectedPort.close(), 1500); } catch { /* Already closed or never opened. */ }
      }
      // A delayed port picker/open from an old attempt must not close a new session.
      if (session === this.#session) await this.disconnect(error);
      throw error;
    }
  }

  async request(cmd, payload = {}, timeoutMs) {
    const handshaking = this.state === 'connecting' && (cmd === 'hello' || (cmd === 'cancel' && ['arming', 'listening'].includes(this.readyInfo?.status)));
    if (this.state !== 'connected' && !handshaking) {
      throw failure('NOT_CONNECTED', "Connectez d'abord l'ESP32.");
    }
    if (!this.#writer) throw failure('NOT_CONNECTED', 'Le flux série est fermé.');
    const parameters = commandPayload(cmd, payload, this.readyInfo);
    const deadline = timeoutMs === undefined ? defaultTimeout(cmd, parameters) : integer(timeoutMs, 1, 120000, 'Délai de réponse');
    // Decimal-only IDs keep the harmless hello handshake free of old R/S commands.
    const id = `q-${Date.now()}-${++this.#sequence}`;
    const frame = { v: 1, id, cmd, ...parameters };
    const session = this.#session;
    const response = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(failure('REQUEST_TIMEOUT', cmd === 'send'
          ? "La carte n'a pas confirmé l'émission. Son résultat est inconnu ; vérifiez l'appareil avant de renvoyer."
          : "La carte n'a pas répondu dans le délai prévu."));
      }, deadline);
      this.#pending.set(id, { cmd, resolve, reject, timer });
    });
    try {
      const written = this.#writer.write(new TextEncoder().encode(`${JSON.stringify(frame)}\n`));
      Promise.resolve(written).catch((cause) => {
        const error = failure('WRITE_FAILED', "L'envoi USB a été interrompu.", cause);
        this.#rejectPending(id, error);
        this.#transportLost(error, session);
      });
      this.#log('tx', 'info', JSON.stringify(frame));
    } catch (cause) {
      this.#rejectPending(id, failure('WRITE_FAILED', "Impossible d'écrire sur le port USB.", cause));
    }
    return response;
  }

  #rejectPending(id, error) {
    const pending = this.#pending.get(id);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.#pending.delete(id);
    pending.reject(error);
  }

  #resolvePending(id, frame) {
    const pending = this.#pending.get(id);
    if (!pending || !TERMINALS[pending.cmd].has(frame.event)) return;
    clearTimeout(pending.timer);
    this.#pending.delete(id);
    pending.resolve(frame);
  }

  #rejectAll(error) {
    for (const id of [...this.#pending.keys()]) this.#rejectPending(id, error);
  }

  #onLine(line) {
    let frame;
    try { frame = JSON.parse(line); } catch {
      this.#log('rx', 'info', line.slice(0, 300));
      return;
    }
    if (!frame || typeof frame !== 'object' || Array.isArray(frame)) return;
    if (frame.v !== 1) {
      if (typeof frame.id === 'string') this.#rejectPending(frame.id, failure('INCOMPATIBLE_FIRMWARE', 'La version du protocole de la carte est incompatible.'));
      this.#log('rx', 'warning', 'Message ignoré : version de protocole incompatible.');
      return;
    }
    if (!EVENTS.has(frame.event) || (frame.id !== undefined && (typeof frame.id !== 'string' || frame.id.length > 40))) {
      this.#log('rx', 'warning', 'Message série mal formé ignoré.');
      return;
    }
    try {
      if (frame.event === 'ready') validateReady(frame);
      if (['arming', 'listening', 'capture_retry'].includes(frame.event) && frame.timeoutMs !== undefined) {
        integer(frame.timeoutMs, 0, 60000, 'Temps restant');
      }
      if (frame.event === 'captured') {
        frame.raw = validateRaw(frame.raw);
        const duration = frame.raw.reduce((sum, part) => sum + part, 0);
        if (frame.overflow !== false || frame.repeat !== false || frame.durationUs !== duration) {
          throw failure('INVALID_RESPONSE', 'La carte a renvoyé une capture incomplète ou incohérente.');
        }
        integer(frame.carrierKhz, 30, 60, 'Porteuse');
        integer(frame.captureGapMs, 15, 100, 'Seuil de capture');
        Object.assign(frame, validateCaptureMetadata(frame));
      }
    } catch (cause) {
      const error = cause.code ? cause : failure('INVALID_RESPONSE', cause.message, cause);
      this.#rejectPending(frame.id, error);
      this.#log('rx', 'error', error.message);
      return;
    }
    if (frame.event === 'ready' && frame.id === undefined && this.state === 'connected') {
      this.#rejectAll(failure('DEVICE_RESET', "L'ESP32 a redémarré. Recommencez l'opération."));
      this.readyInfo = { ...frame, usbInfo: this.readyInfo?.usbInfo ?? {} };
      this.#log('system', 'warning', "L'ESP32 a redémarré ; les opérations en cours sont annulées.");
    }
    this.#log('rx', frame.event === 'error' ? 'error' : 'info', line);
    emit(this, 'message', frame);
    if (frame.event === 'error') {
      this.#rejectPending(frame.id, failure(typeof frame.code === 'string' ? frame.code : 'DEVICE_ERROR', typeof frame.message === 'string' ? frame.message : 'Erreur du firmware.'));
      return;
    }
    if (frame.event === 'cancelled' && typeof frame.captureId === 'string') {
      this.#resolvePending(frame.captureId, { ...frame, id: frame.captureId, cancelRequestId: frame.id });
    }
    this.#resolvePending(frame.id, frame);
  }

  async #readLoop(port, session) {
    const decoder = new TextDecoder();
    const framer = new LineFramer(
      (line) => { if (session === this.#session) this.#onLine(line); },
      () => this.#log('rx', 'warning', 'Message trop long ignoré ; reprise à la ligne suivante.'),
    );
    const reader = port.readable.getReader();
    this.#reader = reader;
    let cause;
    try {
      while (session === this.#session) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) framer.push(decoder.decode(value, { stream: true }));
      }
    } catch (error) {
      cause = error;
    } finally {
      try { reader.releaseLock(); } catch { /* A cancelled stream may already be unlocked. */ }
      if (this.#reader === reader) this.#reader = null;
      if (session === this.#session && this.state !== 'disconnecting' && this.state !== 'disconnected') {
        // Do not make teardown await the same read task from inside its finalizer.
        queueMicrotask(() => this.#transportLost(failure('DISCONNECTED', 'La connexion série a été interrompue.', cause), session));
      }
    }
  }

  #transportLost(error, session) {
    if (session !== this.#session || this.state === 'disconnecting' || this.state === 'disconnected') return;
    this.#log('system', 'error', error.message);
    void this.disconnect(error);
  }

  async disconnect(reason = failure('DISCONNECTED', 'Connexion USB fermée.')) {
    if (this.#closingPromise) return this.#closingPromise;
    if (this.state === 'disconnected' && !this.#port) return;
    ++this.#session;
    this.#setState('disconnecting');
    this.#rejectAll(reason);
    const reader = this.#reader;
    const writer = this.#writer;
    const readTask = this.#readTask;
    const port = this.#port;
    this.#writer = null;
    this.#serial?.removeEventListener?.('disconnect', this.#physicalDisconnect);
    this.#closingPromise = (async () => {
      if (reader) {
        try { await bounded(reader.cancel(), 1500); } catch { /* Unplugged streams may reject cancellation. */ }
      }
      if (writer) {
        try { await bounded(writer.abort(), 1500); } catch { /* Abort also unblocks pending USB writes. */ }
        try { writer.releaseLock(); } catch { /* Already released. */ }
      }
      if (readTask) {
        try { await bounded(readTask, 1500); } catch { /* The UI must remain usable after an unplug. */ }
      }
      if (port) {
        try { await bounded(port.close(), 1500); } catch {
          this.#log('system', 'warning', 'Le port USB a été retiré ou sa fermeture a été interrompue.');
        }
      }
      this.#reader = null;
      this.#readTask = null;
      this.#port = null;
      this.readyInfo = null;
      this.#setState('disconnected');
    })();
    try { await this.#closingPromise; } finally { this.#closingPromise = null; }
  }
}
