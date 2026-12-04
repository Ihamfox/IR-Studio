import test from 'node:test';
import assert from 'node:assert/strict';
import { SerialConnection, LineFramer } from '../site/assets/js/serial.js';

const READY = {
  v: 1, event: 'ready', firmware: '1.0.0', rxPin: 16, txPin: 17, baudRate: 115200,
  maxRawLength: 2048, maxFrameUs: 2000000, carrierMinKhz: 30, carrierMaxKhz: 60,
};

class FakePort {
  constructor(handler) {
    this.handler = handler;
    this.writes = [];
    this.closed = false;
  }
  async open(options) {
    this.options = options;
    this.readable = new ReadableStream({ start: (controller) => { this.controller = controller; } });
    this.writable = new WritableStream({ write: (chunk) => {
      const message = JSON.parse(new TextDecoder().decode(chunk));
      this.writes.push(message);
      this.handler(message, this);
    } });
  }
  getInfo() { return { usbVendorId: 0x10c4 }; }
  frame(frame) { this.text(`${JSON.stringify(frame)}\n`); }
  text(text) { this.controller.enqueue(new TextEncoder().encode(text)); }
  unplug() { this.controller.error(new Error('USB removed')); }
  async close() { this.closed = true; }
}

class FakeSerial extends EventTarget {
  constructor(port) { super(); this.port = port; this.asked = false; }
  async requestPort() { this.asked = true; return this.port; }
}

function connection(handler) {
  const port = new FakePort((message, target) => {
    if (message.cmd === 'hello') target.frame({ ...READY, id: message.id });
    else handler?.(message, target);
  });
  const provider = new FakeSerial(port);
  const serial = new SerialConnection({ serialProvider: provider, startupDelayMs: 0, handshakeTimeoutMs: 30, handshakeAttempts: 2 });
  return { serial, port, provider };
}

test('line framing reassembles chunks and CRLF, then resynchronizes oversized input', () => {
  const lines = [];
  let overflows = 0;
  const framer = new LineFramer((line) => lines.push(line), () => { overflows += 1; }, 20);
  framer.push('{"event":');
  framer.push('"pong"}\r');
  framer.push('\n\nboot text\n');
  framer.push('x'.repeat(35));
  framer.push('discard this\nvalid\n');
  assert.deepEqual(lines, ['{"event":"pong"}', 'boot text', 'valid']);
  assert.equal(overflows, 1);
});

test('connect requests permission synchronously and validates the handshake', async () => {
  const { serial, port, provider } = connection();
  const states = [];
  serial.addEventListener('statechange', ({ detail }) => states.push(detail.state));
  const pending = serial.connect();
  assert.equal(provider.asked, true);
  const ready = await pending;
  assert.equal(ready.firmware, '1.0.0');
  assert.equal(serial.state, 'connected');
  assert.equal(port.options.baudRate, 115200);
  assert.equal(/[rs]/iu.test(JSON.stringify(port.writes[0])), false, 'hello must not trigger the old character R/S sketch');
  await serial.disconnect();
  assert.equal(port.closed, true);
  assert.deepEqual(states, ['connecting', 'connected', 'disconnecting', 'disconnected']);
});

test('capture ignores boot text and listening ack until full multi-chunk data arrives', async () => {
  const observed = [];
  const { serial } = connection((request, port) => {
    if (request.cmd === 'capture') {
      port.text('boot message\r\n');
      port.frame({ v: 1, id: request.id, event: 'listening' });
      const response = `${JSON.stringify({ v: 1, id: request.id, event: 'captured', raw: [9000, 70000, 560], durationUs: 79560, carrierKhz: 38, captureGapMs: 100, overflow: false, repeat: false, protocol: 'UNKNOWN', bits: 0 })}\r\n`;
      port.text(response.slice(0, 31));
      port.text(response.slice(31, 120));
      port.text(response.slice(120));
    }
  });
  serial.addEventListener('message', ({ detail }) => observed.push(detail.event));
  await serial.connect();
  const result = await serial.request('capture', { captureGapMs: 100 });
  assert.equal(result.event, 'captured');
  assert.deepEqual(result.raw, [9000, 70000, 560]);
  assert.deepEqual(observed, ['ready', 'listening', 'captured']);
  await serial.disconnect();
});

test('cancellation resolves both the cancel request and its outstanding capture', async () => {
  let captureId;
  const { serial } = connection((request, port) => {
    if (request.cmd === 'capture') {
      captureId = request.id;
      port.frame({ v: 1, id: request.id, event: 'listening' });
    }
    if (request.cmd === 'cancel') port.frame({ v: 1, id: request.id, event: 'cancelled', captureId });
  });
  await serial.connect();
  const capture = serial.request('capture');
  const cancel = serial.request('cancel');
  const [captured, cancelled] = await Promise.all([capture, cancel]);
  assert.equal(captured.event, 'cancelled');
  assert.equal(captured.id, captureId);
  assert.equal(cancelled.captureId, captureId);
  await serial.disconnect();
});

test('firmware capture timeout is a terminal result, while error frames reject', async () => {
  const { serial } = connection((request, port) => {
    if (request.cmd === 'capture') port.frame({ v: 1, id: request.id, event: 'timeout' });
    else port.frame({ v: 1, id: request.id, event: 'error', code: 'BUSY', message: 'Une capture est active.' });
  });
  await serial.connect();
  assert.equal((await serial.request('capture')).event, 'timeout');
  await assert.rejects(serial.request('ping'), { code: 'BUSY' });
  await serial.disconnect();
});

test('send waits for sent acknowledgement and is not retried on silence', async () => {
  const { serial, port } = connection((request, target) => {
    if (request.cmd === 'send') target.frame({ v: 1, id: request.id, event: 'sending' });
  });
  await serial.connect();
  await assert.rejects(serial.request('send', { raw: [9000, 4500, 560] }, 30), { code: 'REQUEST_TIMEOUT' });
  assert.equal(port.writes.filter((request) => request.cmd === 'send').length, 1);
  await assert.rejects(serial.request('send', { raw: [1, 2, 3], source: 'demo' }), { code: 'DEMO_SIGNAL' });
  assert.equal(port.writes.filter((request) => request.cmd === 'send').length, 1);
  await serial.disconnect();
});

test('unplug rejects the pending operation and releases the port', async () => {
  const { serial, port } = connection();
  await serial.connect();
  const capture = serial.request('capture');
  const rejected = assert.rejects(capture, { code: 'DISCONNECTED' });
  port.unplug();
  await rejected;
  await serial.disconnect();
  assert.equal(serial.state, 'disconnected');
  assert.equal(port.closed, true);
});

test('unexpected board restart invalidates active work without resending anything', async () => {
  const { serial, port } = connection();
  await serial.connect();
  const pending = serial.request('capture');
  const rejected = assert.rejects(pending, { code: 'DEVICE_RESET' });
  port.frame(READY);
  await rejected;
  assert.equal(serial.isConnected, true);
  assert.equal(port.writes.filter((request) => request.cmd === 'capture').length, 1);
  await serial.disconnect();
});

test('an old or incompatible firmware is refused and the port closes', async () => {
  const port = new FakePort((request, target) => {
    target.frame({ v: 2, id: request.id, event: 'ready' });
  });
  const serial = new SerialConnection({ serialProvider: new FakeSerial(port), startupDelayMs: 0, handshakeTimeoutMs: 20 });
  await assert.rejects(serial.connect(), { code: 'INCOMPATIBLE_FIRMWARE' });
  assert.equal(serial.state, 'disconnected');
  assert.equal(port.closed, true);
});

test('browser port-picker cancellation has a predictable user-facing error code', async () => {
  const serial = new SerialConnection({ serialProvider: { requestPort: async () => { throw new DOMException('No device selected', 'NotFoundError'); } } });
  await assert.rejects(serial.connect(), { code: 'USER_CANCELLED' });
  assert.equal(serial.state, 'disconnected');
});

test('reconnecting to a listening board cancels the orphaned capture before becoming ready', async () => {
  const port = new FakePort((request, target) => {
    if (request.cmd === 'hello') target.frame({ ...READY, id: request.id, status: 'listening' });
    if (request.cmd === 'cancel') target.frame({ v: 1, id: request.id, event: 'cancelled', captureId: 'previous-capture' });
  });
  const serial = new SerialConnection({ serialProvider: new FakeSerial(port), startupDelayMs: 0, handshakeTimeoutMs: 30 });
  await serial.connect();
  assert.deepEqual(port.writes.map((request) => request.cmd), ['hello', 'cancel']);
  assert.equal(serial.readyInfo.status, 'idle');
  assert.equal(serial.isConnected, true);
  await serial.disconnect();
});

test('reconnecting to a transmitting board never cancels or repeats its emission', async () => {
  const port = new FakePort((request, target) => {
    target.frame({ ...READY, id: request.id, status: 'sending' });
  });
  const serial = new SerialConnection({ serialProvider: new FakeSerial(port), startupDelayMs: 0, handshakeTimeoutMs: 30 });
  await assert.rejects(serial.connect(), { code: 'DEVICE_BUSY' });
  assert.deepEqual(port.writes.map((request) => request.cmd), ['hello']);
  assert.equal(serial.state, 'disconnected');
  assert.equal(port.closed, true);
});

test('a cancelled slow connection cannot tear down a newer successful connection', async () => {
  let releaseOpen;
  let markOpening;
  const opened = new Promise((resolve) => { markOpening = resolve; });
  const gate = new Promise((resolve) => { releaseOpen = resolve; });
  const oldPort = new FakePort(() => {});
  const originalOpen = oldPort.open.bind(oldPort);
  oldPort.open = async (options) => { await originalOpen(options); markOpening(); await gate; };
  const newPort = new FakePort((request, target) => target.frame({ ...READY, id: request.id }));
  let selections = 0;
  const provider = new EventTarget();
  provider.requestPort = async () => (++selections === 1 ? oldPort : newPort);
  const serial = new SerialConnection({ serialProvider: provider, startupDelayMs: 0, handshakeTimeoutMs: 30 });
  const first = serial.connect();
  const cancelled = assert.rejects(first, { code: 'CANCELLED' });
  await opened;
  await serial.disconnect();
  await serial.connect();
  releaseOpen();
  await cancelled;
  assert.equal(serial.isConnected, true);
  assert.equal(newPort.closed, false);
  await serial.disconnect();
});
