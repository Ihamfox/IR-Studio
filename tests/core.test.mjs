import test from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS, validateRaw, validateSignal, createSignal, signalStats, createExport, parseImport, mergeSignals, csvForSignal, demoSignals } from '../site/assets/js/signals.js';
import { LibraryStore } from '../site/assets/js/storage.js';

function command(overrides = {}) {
  return createSignal({ raw: [9000, 4500, 560, 70000, 560], carrierKhz: 38, protocol: 'UNKNOWN', bits: 0 }, {
    name: 'Commande', device: 'Téléviseur', deviceType: 'tv', ...overrides,
  });
}

test('raw timings retain long gaps without uint16 truncation and sum exactly', () => {
  const raw = [9000, 4500, 560, 70000, 560];
  assert.deepEqual(validateRaw(raw), raw);
  const stats = signalStats(raw);
  assert.equal(stats.durationUs, 84620);
  assert.equal(stats.markCount, 3);
  assert.equal(stats.spaceCount, 2);
  assert.equal(stats.maxUs, 70000);
  assert.equal(stats.markUs + stats.spaceUs, stats.durationUs);
});

test('unsafe, partial, or oversized captures are rejected', () => {
  for (const raw of [[1, 2], [1, 0, 1], [1, -2, 1], [1, 2.5, 1], [1, '2', 1], [1, NaN, 1], [1, 130001, 1], new Array(4)]) {
    assert.throws(() => validateRaw(raw));
  }
  assert.throws(() => validateRaw(Array(2049).fill(1)));
  assert.throws(() => validateRaw(Array(16).fill(130000)), /2 secondes/);
  assert.throws(() => createSignal({ raw: [1, 2, 3], overflow: true }, { name: 'A', device: 'B' }), /incomplète/);
  assert.throws(() => createSignal({ raw: [1, 2, 3], repeat: true }, { name: 'A', device: 'B' }), /répétition/);
});

test('portable export/import preserves exact timings and strips unknown properties', () => {
  const source = command({ name: '<img src=x onerror=alert(1)>', id: 'safe-id' });
  const exported = createExport([source]);
  const json = JSON.stringify(exported).replace('"id":"safe-id"', '"id":"safe-id","__proto__":{"polluted":true},"unwanted":"ignored"');
  const restored = parseImport(json);
  assert.deepEqual(restored, [source]);
  assert.equal(Object.hasOwn(restored[0], '__proto__'), false);
  assert.equal({}.polluted, undefined);
  assert.equal(restored[0].name, source.name); // Renderers must use textContent.
  assert.deepEqual(parseImport(`\uFEFF${JSON.stringify(exported)}`), [source]);
});

test('malformed imports fail atomically and enforce file/record/version limits', () => {
  const good = command();
  const data = createExport([good]);
  for (const altered of [
    { ...data, version: 2 },
    { ...data, format: 'other' },
    { ...data, signals: [good, { ...good, id: 'broken', raw: [1, 0, 1] }] },
    { ...data, signals: [good, good] },
    { ...data, signals: [{ ...good, source: 'invented' }] },
    { ...data, signals: [{ ...good, carrierKhz: '38' }] },
  ]) assert.throws(() => parseImport(JSON.stringify(altered)));
  assert.throws(() => parseImport('not json'), /JSON valide/);
  assert.throws(() => parseImport(' '.repeat(LIMITS.MAX_IMPORT_BYTES + 1)), /5 Mo/);
  assert.throws(() => createExport(Array.from({ length: 201 }, (_, i) => ({ ...good, id: `item-${i}` }))));
});

test('import merge preserves existing records and gives colliding edits fresh IDs', () => {
  const existing = command({ id: 'shared', name: 'Original' });
  const incoming = { ...existing, name: 'Changed' };
  assert.deepEqual(mergeSignals([existing], [existing]), [existing]);
  const merged = mergeSignals([existing], [incoming]);
  assert.equal(merged.length, 2);
  assert.deepEqual(merged[0], existing);
  assert.notEqual(merged[1].id, incoming.id);
  assert.equal(incoming.id, 'shared');
  assert.equal(merged[1].name, 'Changed');
  const full = Array.from({ length: 200 }, (_, i) => ({ ...existing, id: `item-${i}` }));
  assert.throws(() => mergeSignals(full, [incoming]), /Aucune commande/);
  assert.equal(full.length, 200);
});

test('transmission bounds include all repeats and the inter-frame gaps', () => {
  const fullFrame = [130000, 130000, 130000, 130000, 130000, 130000, 130000, 130000, 130000, 130000, 130000, 130000, 130000, 130000, 130000, 50000];
  assert.equal(signalStats(fullFrame).durationUs, 2000000);
  const signal = command();
  assert.throws(() => validateSignal({ ...signal, raw: fullFrame, repeatCount: 5, repeatGapMs: 20 }), /10 secondes/);
  assert.equal(validateSignal({ ...signal, raw: fullFrame, repeatCount: 4, repeatGapMs: 20 }).repeatCount, 4);
});

test('CSV contains exact numeric interval boundaries', () => {
  const csv = csvForSignal({ raw: [9000, 4500, 560] });
  assert.match(csv, /1,mark,0,9000,9000\r\n2,space,9000,4500,13500\r\n3,mark,13500,560,14060/);
});

test('storage remains unchanged on validation and quota failures; demo stays separate', () => {
  const map = new Map();
  const storage = { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => map.set(key, value) };
  const store = new LibraryStore(storage);
  assert.deepEqual(store.load(), []);
  const signal = command();
  store.save([signal]);
  const before = [...map.values()][0];
  assert.deepEqual(store.load(), [signal]);
  assert.throws(() => store.save([{ ...signal, raw: [0, 1, 2] }]));
  assert.equal([...map.values()][0], before);
  assert.throws(() => store.save(demoSignals()), { code: 'DEMO_SIGNAL' });
  assert.equal([...map.values()][0], before);
  storage.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };
  assert.throws(() => store.save([]), { code: 'STORAGE_WRITE_FAILED' });
  assert.equal([...map.values()][0], before);
  assert.throws(() => new LibraryStore(null).load(), { code: 'STORAGE_UNAVAILABLE' });
});

test('synthetic examples are consistently identified as demo and valid', () => {
  const samples = demoSignals();
  assert.equal(samples.length, 3);
  for (const sample of samples) {
    assert.equal(validateSignal(sample).source, 'demo');
    assert.match(sample.description, /synthétique/);
  }
  assert.throws(() => createSignal(samples[0], { name: 'A', device: 'B', source: 'hardware' }), /simulée/);
  assert.equal(createSignal(samples[0], { name: 'A', device: 'B' }).source, 'demo');
});
