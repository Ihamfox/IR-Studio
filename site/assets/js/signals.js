/** Pure signal validation, analysis, and portable file format. Durations are in µs. */
export const LIMITS = Object.freeze({
  MAX_SIGNALS: 200,
  MIN_RAW_LENGTH: 3,
  MAX_RAW_LENGTH: 2048,
  MAX_INTERVAL_US: 130000,
  MAX_FRAME_US: 2000000,
  MIN_CARRIER_KHZ: 30,
  MAX_CARRIER_KHZ: 60,
  MAX_REPEAT_COUNT: 5,
  MIN_REPEAT_GAP_MS: 20,
  MAX_REPEAT_GAP_MS: 1000,
  MIN_CAPTURE_GAP_MS: 15,
  MAX_CAPTURE_GAP_MS: 100,
  MIN_CAPTURE_TIMEOUT_MS: 1000,
  MAX_CAPTURE_TIMEOUT_MS: 60000,
  MAX_TRANSMISSION_US: 10000000,
  MAX_IMPORT_BYTES: 5 * 1024 * 1024,
  MAX_NAME_LENGTH: 80,
});

function object(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} doit être un objet.`);
  }
}

function integer(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${label} doit être un entier entre ${min} et ${max}.`);
  }
  return value;
}

function text(value, max, label, allowEmpty = true) {
  if (typeof value !== 'string') throw new Error(`${label} doit être du texte.`);
  const cleaned = value.trim();
  if ((!allowEmpty && !cleaned) || cleaned.length > max || /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/u.test(cleaned)) {
    throw new Error(`${label} est vide, trop long ou contient des caractères non valides.`);
  }
  return cleaned;
}

function identifier(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/u.test(value)) {
    throw new Error('Identifiant de commande non valide.');
  }
  return value;
}

function date(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT/u.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new Error(`${label} n'est pas une date ISO valide.`);
  }
  return new Date(value).toISOString();
}

function newId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  if (globalThis.crypto?.getRandomValues) {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  return `ir-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
}

/** Return a new, validated timing array. No numeric string coercion or truncation. */
export function validateRaw(raw) {
  if (!Array.isArray(raw) || raw.length < LIMITS.MIN_RAW_LENGTH || raw.length > LIMITS.MAX_RAW_LENGTH) {
    throw new Error(`Le signal doit contenir de ${LIMITS.MIN_RAW_LENGTH} à ${LIMITS.MAX_RAW_LENGTH} intervalles.`);
  }
  const result = [];
  let total = 0;
  for (let index = 0; index < raw.length; index += 1) {
    const duration = integer(raw[index], 1, LIMITS.MAX_INTERVAL_US, `Durée de l'intervalle ${index + 1}`);
    total += duration;
    if (total > LIMITS.MAX_FRAME_US) throw new Error('La durée du signal dépasse 2 secondes.');
    result.push(duration);
  }
  return result;
}

/** Accept either a raw array or an object containing raw. High means an IR burst. */
export function signalStats(signalOrRaw) {
  const raw = validateRaw(Array.isArray(signalOrRaw) ? signalOrRaw : signalOrRaw?.raw);
  let markUs = 0;
  let spaceUs = 0;
  raw.forEach((duration, index) => {
    if (index % 2 === 0) markUs += duration;
    else spaceUs += duration;
  });
  return {
    durationUs: markUs + spaceUs,
    intervalCount: raw.length,
    markCount: Math.ceil(raw.length / 2),
    spaceCount: Math.floor(raw.length / 2),
    markUs,
    spaceUs,
    minUs: Math.min(...raw),
    maxUs: Math.max(...raw),
    burstFraction: markUs / (markUs + spaceUs),
  };
}

/** Validate and copy the canonical v1 command record. Unknown fields are discarded. */
export function validateSignal(candidate) {
  object(candidate, 'La commande');
  const raw = validateRaw(candidate.raw);
  const repeatCount = integer(candidate.repeatCount ?? 1, 1, LIMITS.MAX_REPEAT_COUNT, "Nombre d'émissions");
  const repeatGapMs = integer(candidate.repeatGapMs ?? 40, LIMITS.MIN_REPEAT_GAP_MS, LIMITS.MAX_REPEAT_GAP_MS, 'Pause entre émissions');
  const durationUs = raw.reduce((sum, duration) => sum + duration, 0);
  if (durationUs * repeatCount + (repeatCount - 1) * repeatGapMs * 1000 > LIMITS.MAX_TRANSMISSION_US) {
    throw new Error('La durée totale des émissions dépasse 10 secondes.');
  }
  if (!['tv', 'ac', 'other'].includes(candidate.deviceType)) throw new Error("Type d'appareil non valide.");
  if (!['hardware', 'demo'].includes(candidate.source)) throw new Error('Origine du signal manquante ou non valide.');
  const value = text(candidate.value ?? '', 1024, 'Code décodé');
  if (value && !/^(?:0x)?[0-9a-f]+$/iu.test(value)) throw new Error('Le code décodé doit être hexadécimal.');
  return {
    id: identifier(candidate.id),
    name: text(candidate.name, LIMITS.MAX_NAME_LENGTH, 'Nom de la commande', false),
    device: text(candidate.device, LIMITS.MAX_NAME_LENGTH, "Nom de l'appareil", false),
    deviceType: candidate.deviceType,
    raw,
    carrierKhz: integer(candidate.carrierKhz, LIMITS.MIN_CARRIER_KHZ, LIMITS.MAX_CARRIER_KHZ, "Porteuse d'émission"),
    repeatCount,
    repeatGapMs,
    captureGapMs: integer(candidate.captureGapMs ?? 50, LIMITS.MIN_CAPTURE_GAP_MS, LIMITS.MAX_CAPTURE_GAP_MS, 'Seuil de fin de capture'),
    protocol: text(candidate.protocol ?? 'UNKNOWN', 40, 'Protocole', false),
    bits: integer(candidate.bits ?? 0, 0, 16384, 'Nombre de bits'),
    value,
    description: text(candidate.description ?? '', 1000, 'Description'),
    createdAt: date(candidate.createdAt, 'Date de création'),
    updatedAt: date(candidate.updatedAt, 'Date de modification'),
    source: candidate.source,
    ...validateCaptureMetadata(candidate, raw),
  };
}

/** Convert a firmware capture and user labels into a saved command. */
export function createSignal(capture, fields = {}) {
  object(capture, 'La capture');
  object(fields, 'Les informations de la commande');
  if (capture.overflow === true) throw new Error('Capture incomplète : le tampon du récepteur a débordé.');
  if (capture.repeat === true) throw new Error('Une trame de répétition seule ne peut pas être sauvegardée.');
  if (capture.source === 'demo' && fields.source === 'hardware') {
    throw new Error('Une capture simulée ne peut pas devenir une capture matérielle.');
  }
  const now = new Date().toISOString();
  return validateSignal({
    id: fields.id ?? newId(),
    name: fields.name,
    device: fields.device,
    deviceType: fields.deviceType ?? 'other',
    raw: capture.raw,
    carrierKhz: fields.carrierKhz ?? capture.carrierKhz ?? 38,
    repeatCount: fields.repeatCount ?? 1,
    repeatGapMs: fields.repeatGapMs ?? 40,
    captureGapMs: fields.captureGapMs ?? capture.captureGapMs ?? (capture.captureProfile === 'ac' ? 50 : 15),
    protocol: capture.protocol ?? 'UNKNOWN',
    bits: capture.bits ?? 0,
    value: capture.value ?? '',
    description: fields.description ?? capture.description ?? '',
    createdAt: fields.createdAt ?? now,
    updatedAt: fields.updatedAt ?? now,
    source: fields.source ?? capture.source ?? 'hardware',
    ...validateCaptureMetadata(capture),
  });
}

function validateList(signals) {
  if (!Array.isArray(signals) || signals.length > LIMITS.MAX_SIGNALS) {
    throw new Error(`La bibliothèque accepte au maximum ${LIMITS.MAX_SIGNALS} commandes.`);
  }
  const ids = new Set();
  return signals.map((candidate) => {
    const signal = validateSignal(candidate);
    if (ids.has(signal.id)) throw new Error('Le fichier contient plusieurs commandes avec le même identifiant.');
    ids.add(signal.id);
    return signal;
  });
}

/** Return an object; the caller chooses JSON formatting and download naming. */
export function createExport(signals) {
  return {
    format: 'ir-studio',
    version: 1,
    exportedAt: new Date().toISOString(),
    signals: validateList(signals),
  };
}

/** Validate the entire import before returning any records. */
export function parseImport(input) {
  if (typeof input !== 'string') throw new Error('Le fichier importé doit être du JSON.');
  if (input.length > LIMITS.MAX_IMPORT_BYTES || new TextEncoder().encode(input).byteLength > LIMITS.MAX_IMPORT_BYTES) {
    throw new Error('Le fichier importé dépasse 5 Mo.');
  }
  let data;
  try {
    data = JSON.parse(input.replace(/^\uFEFF/u, ''));
  } catch {
    throw new Error('Le fichier ne contient pas un JSON valide.');
  }
  object(data, 'Le fichier');
  if (data.format !== 'ir-studio' || data.version !== 1) {
    throw new Error('Ce fichier doit être un export IR Studio au format version 1.');
  }
  return validateList(data.signals);
}

/** Keep existing records; skip identical IDs/content and assign fresh IDs on conflict. */
export function mergeSignals(existing, incoming) {
  const merged = validateList(existing);
  const additions = validateList(incoming);
  const byId = new Map(merged.map((signal) => [signal.id, signal]));
  for (const signal of additions) {
    const conflict = byId.get(signal.id);
    if (conflict && JSON.stringify(conflict) === JSON.stringify(signal)) continue;
    if (conflict) {
      do { signal.id = newId(); } while (byId.has(signal.id));
    }
    if (merged.length >= LIMITS.MAX_SIGNALS) {
      throw new Error(`L'import dépasserait la limite de ${LIMITS.MAX_SIGNALS} commandes. Aucune commande n'a été importée.`);
    }
    merged.push(signal);
    byId.set(signal.id, signal);
  }
  return merged;
}

/** Numeric-only CSV keeps spreadsheet import safe; no user-controlled formula cells. */
export function csvForSignal(signal) {
  const raw = validateRaw(signal.raw);
  let start = 0;
  const rows = ['interval,kind,start_us,duration_us,end_us'];
  raw.forEach((duration, index) => {
    rows.push(`${index + 1},${index % 2 === 0 ? 'mark' : 'space'},${start},${duration},${start + duration}`);
    start += duration;
  });
  return `\uFEFF${rows.join('\r\n')}\r\n`;
}

function necIllustration(word) {
  const raw = [9000, 4500];
  for (let bit = 0; bit < 32; bit += 1) raw.push(560, ((word >>> bit) & 1) ? 1690 : 560);
  raw.push(560);
  return raw;
}

/** Illustrative data only. These are not claimed to control any particular device. */
export function demoSignals() {
  const now = new Date().toISOString();
  const examples = [
    { id: 'demo-tv-power', name: 'Marche / arrêt', device: 'Téléviseur · Démo', deviceType: 'tv', raw: necIllustration(0x20df10ef), protocol: 'NEC', bits: 32, value: '0x20DF10EF', captureGapMs: 15 },
    { id: 'demo-tv-volume', name: 'Volume +', device: 'Téléviseur · Démo', deviceType: 'tv', raw: necIllustration(0x20df40bf), protocol: 'NEC', bits: 32, value: '0x20DF40BF', captureGapMs: 15 },
    { id: 'demo-ac-cooling', name: 'Fraîcheur · 24 °C', device: 'Climatiseur · Démo', deviceType: 'ac', raw: [3400, 1700, ...Array.from({ length: 112 }, (_, bit) => [420, bit % 3 === 0 ? 1250 : 420]).flat(), 420], protocol: 'UNKNOWN', bits: 0, value: '', captureGapMs: 50 },
  ];
  return examples.map((example) => validateSignal({
    ...example,
    carrierKhz: 38,
    repeatCount: 1,
    repeatGapMs: 40,
    description: 'Signal synthétique de démonstration. Aucun appareil réel associé.',
    createdAt: now,
    updatedAt: now,
    source: 'demo',
  }));
}


// Keep hexadecimal values as strings: no 64-bit or 128-bit precision loss.
export function formatHexCode(signal) {
  if (!signal || typeof signal.protocol !== 'string' ||
      !signal.protocol.trim() ||
      ['UNKNOWN', 'RAW'].includes(signal.protocol.trim().toUpperCase())) return '';
  if (!Number.isSafeInteger(signal.bits) || signal.bits <= 0 ||
      signal.bits > 16384 || typeof signal.value !== 'string') return '';
  const value = signal.value.trim();
  if (!/^(?:0x)?[0-9a-f]+$/iu.test(value)) return '';
  const digits = value.replace(/^0x/iu, '')
    .replace(/^0+(?=.)/u, '').toUpperCase();
  return '0x' + digits.padStart(Math.ceil(signal.bits / 4), '0');
}

export function validateCaptureMetadata(candidate, rawInput = candidate.raw) {
  const raw = validateRaw(rawInput);
  const durationUs = raw.reduce((sum, part) => sum + part, 0);
  const maxSpaceUs = Math.max(...raw.filter((_, index) => index % 2 === 1));
  const metadata = {};
  if (candidate.captureProfile !== undefined) {
    if (!['tv', 'ac'].includes(candidate.captureProfile))
      throw new Error('Profil de capture non valide.');
    metadata.captureProfile = candidate.captureProfile;
  }
  if (candidate.sourceRepeat !== undefined) {
    if (typeof candidate.sourceRepeat !== 'boolean')
      throw new Error('Indicateur de répétition non valide.');
    metadata.sourceRepeat = candidate.sourceRepeat;
  }
  const keys = [
    'acquiredIntervalCount', 'acquiredDurationUs', 'selectedStartIndex', 'normalized'
  ];
  if (keys.some((key) => candidate[key] !== undefined)) {
    if (!keys.every((key) => candidate[key] !== undefined))
      throw new Error('Métadonnées de capture incomplètes.');
    metadata.acquiredIntervalCount = integer(candidate.acquiredIntervalCount,
      raw.length, LIMITS.MAX_RAW_LENGTH, 'Intervalles acquis');
    metadata.acquiredDurationUs = integer(candidate.acquiredDurationUs,
      durationUs, LIMITS.MAX_FRAME_US, 'Durée acquise');
    metadata.selectedStartIndex = integer(candidate.selectedStartIndex,
      0, metadata.acquiredIntervalCount - raw.length, 'Début de sélection');
    if (metadata.selectedStartIndex % 2 !== 0)
      throw new Error('La sélection doit commencer sur une salve.');
    if (typeof candidate.normalized !== 'boolean')
      throw new Error('Indicateur de sélection non valide.');
    metadata.normalized = candidate.normalized;
    if (!metadata.normalized &&
        (metadata.selectedStartIndex !== 0 ||
         metadata.acquiredIntervalCount !== raw.length ||
         metadata.acquiredDurationUs !== durationUs))
      throw new Error('Métadonnées de capture incohérentes.');
  }
  if (candidate.acquiredMaxSpaceUs !== undefined) {
    metadata.acquiredMaxSpaceUs = integer(candidate.acquiredMaxSpaceUs,
      1, LIMITS.MAX_INTERVAL_US, 'Silence maximal acquis');
    if (metadata.acquiredMaxSpaceUs < maxSpaceUs ||
        metadata.acquiredMaxSpaceUs > (metadata.acquiredDurationUs ?? durationUs) ||
        (metadata.normalized === false &&
         metadata.acquiredMaxSpaceUs !== maxSpaceUs))
      throw new Error('Silence maximal incohérent.');
  }
  return metadata;
}
