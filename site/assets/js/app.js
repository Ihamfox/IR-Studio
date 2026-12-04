import { SerialConnection } from './serial.js';
import { LibraryStore } from './storage.js';
import { LIMITS, createSignal, validateSignal, signalStats, demoSignals, createExport, parseImport, mergeSignals, csvForSignal, formatHexCode } from './signals.js';
import { Waveform } from './waveform.js';

const $ = (id) => document.getElementById(id);
const connection = new SerialConnection();
const store = new LibraryStore();
const state = {
  demo: false, realSignals: [], demoSignals: demoSignals(), selectedId: null, draft: null,
  busy: null, tab: 'receive', logs: [], storageError: null, editingId: null,
  demoTimer: null, demoResolve: null, countdown: null, captureDeadline: 0, captureRetries: 0,
};
const titles = { dashboard: 'Tableau de bord', library: 'Bibliothèque', logs: 'Journal série', guide: 'Guide de connexion' };
let confirmResolve = null;
let currentPlottedId = null;
let currentPlottedRaw = null;
let displayedSendSettings = null;
let lastConnected = false;

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

function textElement(tag, value, className) {
  const element = document.createElement(tag);
  element.textContent = value;
  if (className) element.className = className;
  return element;
}

function buttonLabel(button, name, label) {
  button.replaceChildren(icon(name), textElement('span', label));
}

function deviceIcon(type) {
  const span = textElement('span', '', `device-icon ${type}`);
  span.append(icon(type === 'tv' ? 'tv' : type === 'ac' ? 'ac' : 'remote'));
  return span;
}

function library() { return state.demo ? state.demoSignals : state.realSignals; }
function activeSignal() { return state.draft?.id === state.selectedId ? state.draft : library().find((item) => item.id === state.selectedId) ?? null; }
function usable() { return state.demo || connection.isConnected; }
function operationBusy() { return Boolean(state.busy); }
function durationText(us) { return `${(us / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} ms`; }
function protocolText(signal) { return signal.protocol === 'UNKNOWN' ? 'Non identifié' : signal.protocol; }
function filename(name) { return name.normalize('NFKD').replace(/[\u0300-\u036f]/gu, '').replace(/[^a-z0-9_-]+/giu, '-').replace(/^-|-$/gu, '').slice(0, 70) || 'signal'; }

function announce(message) { $('sr-status').textContent = message; }

function toast(message, error = false, duration = 6500) {
  const item = textElement('div', '', `toast${error ? ' error' : ''}`);
  item.append(icon(error ? 'info' : 'check'), textElement('span', message));
  const close = textElement('button', '', 'toast-close');
  close.setAttribute('aria-label', 'Fermer la notification');
  close.append(icon('close'));
  close.addEventListener('click', () => item.remove());
  item.append(close);
  $('toast-region').append(item);
  while ($('toast-region').children.length > 4) $('toast-region').firstElementChild.remove();
  if (duration) setTimeout(() => item.remove(), duration);
}

function errorMessage(error) {
  const map = {
    CAPTURE_OVERFLOW: 'La capture dépasse la capacité du récepteur. Relâchez la touche plus tôt ou choisissez le profil TV.',
    OVERFLOW: 'La capture est incomplète : le tampon du récepteur a débordé. Aucune commande n’a été sauvegardée.',
    BUSY: 'Une opération est déjà en cours. Attendez sa fin ou annulez la réception.',
    INVALID_RAW: 'Les durées du signal ne sont pas valides. Refaites la capture.',
    INVALID_CAPTURE: 'La capture ou ses paramètres dépassent les limites prises en charge. Vérifiez le profil, la durée et la porteuse.',
    INVALID_SEND: 'Les réglages d’émission ou le tableau des durées ne sont pas valides.',
    INVALID_LENGTH: 'Une commande doit contenir de 3 à 2 048 intervalles.',
    INVALID_INTERVAL: 'Chaque durée doit être un entier strictement positif, exprimé en microsecondes.',
    TRANSMISSION_TOO_LONG: 'La durée totale dépasse 10 secondes. Réduisez le nombre d’émissions ou leur pause.',
    LINE_TOO_LONG: 'Le message série dépasse la capacité du firmware.',
  };
  return map[String(error?.code ?? '').toUpperCase()] || error?.message || 'Une erreur est survenue.';
}

function report(error) {
  const message = errorMessage(error);
  toast(message, true, 10000);
  addLog('INFO', 'error', message);
}

function addLog(direction, level, message) {
  const row = { at: new Date().toISOString(), direction, level, message: String(message), demo: state.demo };
  state.logs.push(row);
  if (state.logs.length > 200) state.logs.shift();
  renderLogs();
}

function renderLogs() {
  const list = $('log-list');
  const nearEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 65;
  list.replaceChildren();
  for (const row of state.logs) {
    const li = textElement('li', '', `${row.level === 'error' ? 'error' : ''}${row.demo ? ' demo' : ''}`);
    const time = textElement('time', new Date(row.at).toLocaleTimeString('fr-FR'));
    time.dateTime = row.at;
    const prefix = row.demo ? 'DÉMO' : row.direction.toUpperCase();
    const message = row.message.length > 550 ? `${row.message.slice(0, 550)}… [trame complète dans l’export]` : row.message;
    li.append(time, textElement('span', prefix, 'log-direction'), textElement('span', message, 'log-message'));
    list.append(li);
  }
  $('log-empty').hidden = state.logs.length > 0;
  $('log-count').textContent = `${state.logs.length} événement${state.logs.length > 1 ? 's' : ''}`;
  $('download-log-button').disabled = !state.logs.length;
  $('clear-log-button').disabled = !state.logs.length;
  if (nearEnd) list.scrollTop = list.scrollHeight;
}

function download(content, name, type = 'application/json;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url; link.download = name;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function confirmAction(title, message, accept = 'Confirmer', danger = false) {
  if (confirmResolve) return Promise.resolve(false);
  $('confirm-title').textContent = title;
  $('confirm-description').textContent = message;
  $('confirm-accept').textContent = accept;
  $('confirm-accept').className = `button ${danger ? 'button-danger' : 'button-primary'}`;
  $('confirm-dialog').showModal();
  $('confirm-cancel').focus();
  return new Promise((resolve) => { confirmResolve = resolve; });
}

function resolveConfirm(value) {
  const resolve = confirmResolve;
  confirmResolve = null;
  $('confirm-dialog').close();
  resolve?.(value);
}

function commitLibrary(next) {
  const validated = next.map((item) => validateSignal(item));
  if (validated.length > LIMITS.MAX_SIGNALS) throw new Error('La bibliothèque est limitée à 200 commandes. Exportez une sauvegarde avant de supprimer des commandes.');
  if (state.demo) state.demoSignals = validated;
  else {
    if (state.storageError) throw new Error('La bibliothèque enregistrée est illisible. Utilisez « Exporter tout » pour récupérer son contenu avant de réinitialiser les données du site.');
    store.save(validated);
    state.realSignals = validated;
  }
  render();
}

function selectSignal(id, navigate = false) {
  state.selectedId = id;
  render();
  if (navigate) { setTab('send'); location.hash = 'dashboard'; }
}

function selectedLabel() {
  const selected = activeSignal();
  return selected ? `${selected.device} · ${selected.name}` : '';
}

function renderRecent() {
  const list = $('recent-list');
  list.replaceChildren();
  const records = [...library()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 4);
  if (!records.length) {
    const empty = textElement('div', '', 'small-empty');
    const mark = textElement('span', '', 'empty-icon'); mark.append(icon('remote'));
    empty.append(mark, textElement('strong', 'Votre première commande vous attend.'), textElement('p', 'Recevez un signal, donnez-lui un nom et retrouvez-le ici.'));
    list.append(empty);
  }
  for (const signal of records) {
    const button = textElement('button', '', `recent-item${signal.id === state.selectedId ? ' selected' : ''}`);
    button.disabled = operationBusy();
    button.setAttribute('aria-label', `Sélectionner ${signal.name}, ${signal.device}`);
    button.setAttribute('aria-pressed', String(signal.id === state.selectedId));
    const text = textElement('span', '', 'recent-label');
    text.append(textElement('strong', signal.name), textElement('small', `${signal.device} · ${signal.protocol === 'UNKNOWN' ? 'RAW' : signal.protocol}`));
    button.append(deviceIcon(signal.deviceType), text, icon('chevron'));
    button.addEventListener('click', () => selectSignal(signal.id));
    list.append(button);
  }
  $('recent-count').textContent = library().length;
}

function renderLibrary() {
  const filter = $('device-filter');
  const oldFilter = filter.value;
  filter.replaceChildren(new Option('Tous les appareils', ''));
  [...new Set(library().map((s) => s.device))].sort((a, b) => a.localeCompare(b, 'fr')).forEach((name) => filter.add(new Option(name, name)));
  if ([...filter.options].some((item) => item.value === oldFilter)) filter.value = oldFilter;
  const query = $('library-search').value.trim().toLocaleLowerCase('fr');
  const records = library().filter((s) => (!filter.value || s.device === filter.value) && `${s.name} ${s.device} ${s.protocol}`.toLocaleLowerCase('fr').includes(query)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  $('library-count').textContent = `${records.length} commande${records.length > 1 ? 's' : ''}`;
  const body = $('library-table'); body.replaceChildren();
  for (const signal of records) {
    const row = document.createElement('tr');
    const mainCell = document.createElement('td');
    const main = textElement('button', '', 'table-command');
    main.disabled = operationBusy();
    main.setAttribute('aria-label', `Examiner ${signal.name}`);
    const label = document.createElement('span');
    label.append(textElement('strong', signal.name), textElement('small', signal.source === 'demo' ? 'Exemple simulé' : new Date(signal.createdAt).toLocaleDateString('fr-FR')));
    main.append(deviceIcon(signal.deviceType), label);
    main.addEventListener('click', () => { selectSignal(signal.id); location.hash = 'dashboard'; });
    mainCell.append(main);
    const device = textElement('td', signal.device);
    const protocol = document.createElement('td'); protocol.append(textElement('span', signal.protocol === 'UNKNOWN' ? 'RAW' : signal.protocol, 'table-protocol'));
    const duration = textElement('td', durationText(signalStats(signal).durationUs));
    const actionsCell = document.createElement('td');
    const actions = textElement('div', '', 'table-actions');
    for (const [name, title, handler, cls] of [
      ['send', `Préparer l’émission de ${signal.name}`, () => selectSignal(signal.id, true), ' send-action'],
      ['edit', `Modifier ${signal.name}`, () => openSignalDialog(signal), ''],
      ['trash', `Supprimer ${signal.name}`, () => deleteSignal(signal), ''],
    ]) {
      const btn = textElement('button', '', `icon-button${cls}`);
      btn.title = title; btn.setAttribute('aria-label', title); btn.disabled = operationBusy();
      btn.append(icon(name)); btn.addEventListener('click', handler); actions.append(btn);
    }
    actionsCell.append(actions);row.append(mainCell, device, protocol, duration, actionsCell);body.append(row);
  }
  $('library-empty').hidden = Boolean(records.length);
  if (!records.length) {
    $('library-empty').querySelector('h2').textContent = library().length ? 'Aucune commande ne correspond.' : 'Votre collection commence ici.';
    $('library-empty').querySelector('p').textContent = library().length ? 'Essayez un autre nom ou choisissez tous les appareils.' : 'Apprenez une touche de votre télécommande ou importez un fichier IR Studio.';
    $('empty-capture-button').hidden = Boolean(library().length);
  }
  $('export-button').disabled = !library().length && !(!state.demo && state.storageError);
}

const waveform = new Waveform($('waveform'), $('wave-tooltip'), ({ start, end, total, zoom }) => {
  $('wave-range-label').textContent = total ? `${(start / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} – ${(end / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} ms` : 'Temps en millisecondes';
  $('wave-pan').disabled = !total || zoom === 1;
});

function renderSelected() {
  const selected = activeSignal();
  $('send-select').replaceChildren(new Option('Sélectionnez une commande', ''));
  if (state.draft) $('send-select').add(new Option(`Capture non sauvegardée · ${state.draft.protocol}`, state.draft.id));
  for (const signal of library()) $('send-select').add(new Option(`${signal.device} — ${signal.name}`, signal.id));
  $('send-select').value = selected?.id ?? '';
  $('send-description').textContent = selected ? `${selectedLabel()} · ${durationText(signalStats(selected).durationUs)} · ${selected.protocol === 'UNKNOWN' ? 'protocole non identifié, réémission brute' : selected.protocol}${selected.bits ? ` · ${selected.bits} bits` : ''}` : 'Choisissez une commande de votre bibliothèque ou capturez un nouveau signal.';
  const settingsKey = selected ? `${selected.id}|${selected.carrierKhz}|${selected.repeatCount}|${selected.repeatGapMs}` : null;
  if (selected && settingsKey !== displayedSendSettings) {
    $('send-carrier').value = selected.carrierKhz;
    $('send-repeat').value = selected.repeatCount;
    $('send-gap').value = selected.repeatGapMs;
  }
  displayedSendSettings = settingsKey;
  const stats = selected ? signalStats(selected) : null;
  $('stat-duration').textContent = stats ? durationText(stats.durationUs) : '—';
  $('stat-intervals').textContent = stats ? stats.intervalCount.toLocaleString('fr-FR') : '—';
  $('stat-protocol').textContent = selected ? protocolText(selected) : '—';
  const hexCode = formatHexCode(selected);
  $('stat-hex').textContent = hexCode || (selected ? 'Non décodé' : '—');
  $('stat-hex-bits').textContent =
    hexCode && selected?.bits ? `${selected.bits} bits` : '';

  $('stat-carrier').textContent = selected ? `${selected.carrierKhz} kHz` : '—';
  $('waveform-subtitle').textContent = selected ? selectedLabel() : 'Sélectionnez une commande pour explorer son enveloppe démodulée.';
  const badge = $('signal-source-badge');
  badge.hidden = !selected;
  badge.className = `pill${selected?.source === 'demo' ? ' demo' : ''}`;
  badge.textContent = selected?.source === 'demo' ? 'SIMULÉ' : selected?.id === state.draft?.id ? 'NON SAUVEGARDÉ' : 'CAPTURÉ';
  $('raw-button').disabled = !selected;
  $('csv-button').disabled = !selected;
  $('save-capture-button').hidden = !selected || selected.id !== state.draft?.id;
  $('save-capture-button').disabled = operationBusy();
  $('waveform-empty').hidden = Boolean(selected);
  $('waveform-demo-button').hidden = state.demo;
  if (currentPlottedId !== selected?.id || currentPlottedRaw !== selected?.raw) {
    waveform.setSignal(selected?.raw);
    $('wave-pan').value = '0';
    currentPlottedId = selected?.id;
    currentPlottedRaw = selected?.raw;
  }
}

function renderStatus() {
  const connecting = connection.state === 'connecting' || connection.state === 'disconnecting';
  const connected = connection.isConnected;
  const listening = state.busy === 'receiving' || state.busy === 'arming';
  $('demo-banner').hidden = !state.demo;
  buttonLabel($('demo-button'), state.demo ? 'close' : 'play', state.demo ? 'Quitter la démo' : 'Explorer la démo');
  $('demo-button').disabled = operationBusy() || connecting;
  $('exit-demo-button').disabled = operationBusy();
  buttonLabel($('connect-button'), 'usb', connecting ? 'Connexion…' : connected ? 'Déconnecter' : 'Connecter l’ESP32');
  $('connect-button').disabled = connecting || operationBusy();
  $('connect-button').className = `button ${connected ? 'button-outline' : 'button-primary'}`;
  const conn = state.demo ? 'Simulation' : connected ? 'Connectée' : connecting ? 'Connexion…' : 'Déconnectée';
  $('metric-connection').textContent = conn;
  $('metric-baud').textContent = state.demo ? 'Aucun échange avec le matériel' : '115 200 bauds · connexion locale';
  $('sidebar-status').textContent = state.demo ? 'Démonstration, sans matériel' : connected ? `Firmware ${connection.readyInfo.firmware} connecté` : connecting ? 'Ouverture du port USB…' : 'En attente de connexion';
  $('sidebar-dot').className = `status-dot${state.demo ? ' demo' : connected ? ' online' : connecting ? ' busy' : ''}`;
  if (connection.readyInfo) {
    const pins = document.querySelectorAll('.board-pins b');
    pins[0].textContent = connection.readyInfo.rxPin; pins[1].textContent = connection.readyInfo.txPin;
    document.querySelector('.receiver-tag').textContent = `Récepteur IR · GPIO ${connection.readyInfo.rxPin}`;
  }
  const status = state.busy === 'sending' ? 'Émission…' : listening ? (state.busy === 'arming' ? 'Préparation…' : 'En écoute') : state.demo ? 'Démo active' : connected ? 'Prêt' : 'En attente';
  $('operation-status').textContent = status;
  $('operation-status').className = `pill${operationBusy() ? ' busy' : state.demo ? ' demo' : connected ? ' success' : ''}`;
  $('receive-title').textContent = state.busy === 'arming' ? 'Préparation de la réception.' : listening ? 'À vous de jouer.' : 'Une touche, un nouveau signal.';
  $('receive-description').textContent = state.busy === 'arming' ? 'Relâchez la touche et attendez « En écoute » avant un appui bref.' : listening ? 'Appuyez brièvement sur une touche en visant le récepteur infrarouge.' : 'Lancez la réception, puis appuyez brièvement sur la télécommande dirigée vers le capteur.';
  $('receive-visual').classList.toggle('listening', listening);
  $('receive-button').hidden = listening;
  $('cancel-button').hidden = !listening;
  $('cancel-button').disabled = false;
  $('receive-button').disabled = !usable() || operationBusy() || connecting;
  $('receive-hint').replaceChildren(textElement('span', '', `status-dot${usable() ? ' online' : ''}`), document.createTextNode(state.demo ? 'Capture simulée · aucun matériel' : connected ? 'Votre récepteur est prêt.' : 'Connectez votre ESP32 pour commencer.'));
  $('capture-progress').hidden = !listening;
  $('capture-action-hint').textContent =
    state.busy === 'arming' ? 'Relâchez la touche' : 'Appuyez brièvement';

  for (const id of ['capture-profile', 'capture-timeout', 'capture-carrier', 'send-select', 'send-carrier', 'send-repeat', 'send-gap']) $(id).disabled = operationBusy();
  for (const id of ['quick-import-button', 'import-button', 'new-capture-button', 'empty-capture-button']) $(id).disabled = operationBusy();
  $('tab-receive').disabled = operationBusy(); $('tab-send').disabled = operationBusy();
  $('send-button').disabled = !usable() || operationBusy() || !activeSignal();
  buttonLabel($('send-button'), 'send', state.busy === 'sending' ? 'Émission en cours…' : state.demo ? 'Simuler l’émission' : 'Émettre le signal');
  $('send-hint').textContent = state.demo ? 'Simulation uniquement' : `Émetteur IR · GPIO ${connection.readyInfo?.txPin ?? 17}`;
  if (!state.demo && !SerialConnection.supported) {
    $('support-banner').hidden = false;
    $('support-message').textContent = !window.isSecureContext ? 'La connexion USB nécessite HTTPS ou localhost. Vous pouvez explorer la démo sur cette page.' : 'Ce navigateur ne propose pas Web Serial. Utilisez Chrome ou Edge sur ordinateur pour connecter la carte.';
  } else if (!state.demo && (document.permissionsPolicy ?? document.featurePolicy)?.allowsFeature && !(document.permissionsPolicy ?? document.featurePolicy).allowsFeature('serial')) {
    $('support-banner').hidden = false;
    $('support-message').textContent = 'L’accès série est bloqué dans ce cadre. Ouvrez le site dans son propre onglet pour connecter l’ESP32.';
  } else $('support-banner').hidden = true;
}

function render() {
  $('metric-commands').textContent = library().length;
  $('nav-count').textContent = library().length;
  $('metric-devices').textContent = new Set(library().map((item) => item.device)).size;
  $('metric-commands-caption').textContent = state.demo ? 'Exemples simulés' : library().length ? 'Conservées dans ce navigateur' : 'Prêtes à être apprises';
  renderRecent(); renderLibrary(); renderSelected(); renderStatus();
}

function setTab(tab) {
  if (operationBusy() && state.tab !== tab) return;
  state.tab = tab;
  for (const name of ['receive', 'send']) {
    const active = name === tab;
    $(`tab-${name}`).classList.toggle('active', active);
    $(`tab-${name}`).setAttribute('aria-selected', String(active));
    $(`tab-${name}`).tabIndex = active ? 0 : -1;
    $(`panel-${name}`).hidden = !active;
  }
}

function navigate() {
  const view = location.hash.slice(1) || 'dashboard';
  const actual = Object.hasOwn(titles, view) ? view : 'dashboard';
  for (const key of Object.keys(titles)) $(`view-${key}`).hidden = key !== actual;
  for (const link of document.querySelectorAll('[data-view]')) {
    const active = link.dataset.view === actual;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  $('breadcrumb-current').textContent = titles[actual];
  document.title = `${titles[actual]} — IR Studio`;
  window.scrollTo({ top: 0, behavior: 'instant' });
  if (actual === 'dashboard') requestAnimationFrame(() => waveform.draw());
}

function resetMode(demo) {
  state.demo = demo;
  state.draft = null;
  state.selectedId = library()[0]?.id ?? null;
  $('library-search').value = '';
  $('device-filter').value = '';
  setTab('receive');
  render();
  addLog('INFO', 'info', demo ? 'Mode démonstration activé. Les événements suivants sont simulés.' : 'Mode matériel activé. Bibliothèque réelle chargée.');
}

async function toggleDemo() {
  if (operationBusy()) return;
  if (state.draft && !await confirmAction('Quitter la capture ?', 'Cette capture n’est pas sauvegardée. Changer de mode la supprimera.', 'Changer de mode')) return;
  if (connection.isConnected) await connection.disconnect();
  resetMode(!state.demo);
}

async function connect() {
  if (operationBusy()) return;
  try {
    if (connection.isConnected) {
      if (state.busy === 'receiving') await cancelCapture();
      await connection.disconnect();
      toast('La liaison USB est fermée. Vos commandes restent sauvegardées.');
    } else {
      // Keep requestPort in this click's activation; no dialog or await before it.
      if (state.demo) resetMode(false);
      await connection.connect();
      toast('ESP32 connecté. Vous pouvez recevoir et émettre des signaux.');
    }
  } catch (error) { if (!['CANCELLED', 'USER_CANCELLED', 'PORT_SELECTION_CANCELLED'].includes(error.code)) report(error); }
  renderStatus();
}

function startCountdown(timeoutMs) {
  clearInterval(state.countdown);
  state.captureDeadline = Date.now() + timeoutMs;
  $('capture-progress-bar').max = timeoutMs;
  const tick = () => {
    const left = Math.max(0, state.captureDeadline - Date.now());
    $('capture-countdown').textContent = `${state.busy === 'arming' ? 'Préparation' : 'En écoute'} · ${Math.ceil(left / 1000)} s`;
    $('capture-progress-bar').value = timeoutMs - left;
  };
  tick();state.countdown = setInterval(tick, 150);
}

function clearOperation() {
  state.busy = null;
  clearInterval(state.countdown);state.countdown = null;
  clearTimeout(state.demoTimer);state.demoTimer = null;state.demoResolve = null;
  render();
}

async function startCapture() {
  if (!usable() || operationBusy()) return;
  if (state.draft && !await confirmAction('Remplacer la capture ?', 'Le signal non sauvegardé sera remplacé par la prochaine capture.', 'Nouvelle capture')) return;
  const timeoutMs = Number($('capture-timeout').value);
  const captureGapMs = Number($('capture-profile').value);
  const captureProfile = captureGapMs === 15 ? 'tv' : 'ac';
  const carrierKhz = Number($('capture-carrier').value);
  if (!$('capture-carrier').reportValidity()) return;
  const captureIsDemo = state.demo;
  state.captureRetries = 0;
  state.busy = captureIsDemo ? 'receiving' : 'arming';
  render();
  let terminal;
  try {
    if (captureIsDemo) {
      startCountdown(timeoutMs);
      addLog('DEMO', 'info', 'Réception simulée en cours.');
      terminal = await new Promise((resolve) => {
        state.demoResolve = resolve;
        state.demoTimer = setTimeout(() => resolve({ ...demoSignals()[0], event: 'captured', carrierKhz, captureGapMs, source: 'demo' }), 2200);
      });
    } else terminal = await connection.request('capture', { timeoutMs, captureGapMs, captureProfile, carrierKhz });
    if (terminal.event === 'captured') {
      const captured = createSignal(terminal, {
        name: 'Nouvelle commande', device: captureIsDemo ? 'Appareil · Démo' : 'Mon appareil',
        deviceType: captureGapMs === 15 ? 'tv' : 'ac', source: captureIsDemo ? 'demo' : 'hardware',
      });
      state.draft = captured;
      state.selectedId = captured.id;
      clearOperation();
      announce('Signal capturé. Donnez un nom à la commande pour la sauvegarder.');
      addLog(captureIsDemo ? 'DEMO' : 'INFO', 'info', `Capture reçue : ${captured.raw.length} intervalles, ${durationText(signalStats(captured).durationUs)}.`);
      openSignalDialog(captured, true);
    } else if (terminal.event === 'timeout') {
      toast(state.captureRetries ? 'Aucune commande complète reçue. Relâchez la touche, relancez la réception et appuyez après « En écoute ».' : 'Aucun signal reçu dans le délai prévu. Vérifiez le capteur, puis réessayez.', true);
    } else if (terminal.event === 'cancelled') toast('Réception annulée.');
  } catch (error) { report(error); }
  finally { clearOperation(); }
}

async function cancelCapture() {
  if (state.busy !== 'receiving' && state.busy !== 'arming') return;
  $('cancel-button').disabled = true;
  try {
    if (state.demo) {
      clearTimeout(state.demoTimer);
      state.demoResolve?.({ event: 'cancelled' });
    } else await connection.request('cancel');
  } catch (error) { report(error); clearOperation(); }
}

async function sendSignal() {
  if (!usable() || operationBusy() || !activeSignal()) return;
  if (!$('send-carrier').reportValidity() || !$('send-gap').reportValidity()) return;
  try {
    const original = activeSignal();
    const signal = validateSignal({ ...original, carrierKhz: Number($('send-carrier').value), repeatCount: Number($('send-repeat').value), repeatGapMs: Number($('send-gap').value), updatedAt: new Date().toISOString() });
    if (signal.source === 'demo' && !state.demo) throw new Error('Un exemple simulé ne peut pas être envoyé à votre matériel.');
    if (signal.id === state.draft?.id) state.draft = signal;
    else commitLibrary(library().map((item) => item.id === signal.id ? signal : item));
    state.busy = 'sending';render();
    if (state.demo) {
      addLog('DEMO', 'info', `Émission simulée de « ${signal.name} » (${signal.repeatCount} fois).`);
      await new Promise((resolve) => setTimeout(resolve, 700));
      toast('Simulation terminée. Aucun signal n’a été émis sur le matériel.');
    } else {
      await connection.request('send', signal);
      toast(`Signal transmis : ${signal.name} · ${signal.repeatCount} émission${signal.repeatCount > 1 ? 's' : ''}.`);
    }
  } catch (error) { report(error); }
  finally { clearOperation(); }
}

function openSignalDialog(signal = state.draft, isNew = false) {
  if (!signal || operationBusy()) return;
  const draft = isNew || signal.id === state.draft?.id;
  state.editingId = signal.id;
  $('signal-dialog-title').textContent = draft ? 'Donnez-lui une place.' : 'Modifier la commande';
  $('signal-dialog-eyebrow').textContent = draft ? (state.demo ? 'CAPTURE SIMULÉE' : 'SIGNAL CAPTURÉ') : 'VOTRE BIBLIOTHÈQUE';
  $('signal-dialog-description').textContent = draft ? 'Un nom clair pour retrouver cette commande en un instant.' : 'Modifiez les informations de cette commande.';
  $('signal-name').value = draft && signal.name === 'Nouvelle commande' ? '' : signal.name;
  $('signal-device').value = draft && ['Mon appareil', 'Appareil · Démo'].includes(signal.device) ? '' : signal.device;
  $('signal-device-type').value = signal.deviceType;
  $('signal-notes').value = signal.description;
  $('device-suggestions').replaceChildren();
  [...new Set(library().map((item) => item.device))].forEach((device) => $('device-suggestions').append(new Option(device, device)));
  const stats = signalStats(signal);
  $('signal-dialog-stats').replaceChildren(...[protocolText(signal), `${stats.intervalCount} intervalles`, durationText(stats.durationUs), `${signal.carrierKhz} kHz configurés`].map((value) => textElement('span', value)));
  $('signal-form-error').hidden = true;
  $('signal-dialog').showModal();
  $('signal-name').focus();
}

function saveSignal(event) {
  event.preventDefault();
  const original = state.draft?.id === state.editingId ? state.draft : library().find((item) => item.id === state.editingId);
  if (!original) return;
  try {
    const signal = validateSignal({ ...original, name: $('signal-name').value.trim(), device: $('signal-device').value.trim(), deviceType: $('signal-device-type').value, description: $('signal-notes').value.trim(), updatedAt: new Date().toISOString() });
    const next = library().some((item) => item.id === signal.id) ? library().map((item) => item.id === signal.id ? signal : item) : [...library(), signal];
    commitLibrary(next);
    if (signal.id === state.draft?.id) state.draft = null;
    state.selectedId = signal.id;
    $('signal-dialog').close();
    render();
    toast(state.demo ? 'Commande ajoutée à la bibliothèque de démonstration.' : 'Commande sauvegardée dans votre bibliothèque.');
  } catch (error) { $('signal-form-error').textContent = errorMessage(error); $('signal-form-error').hidden = false; }
}

async function deleteSignal(signal) {
  if (operationBusy()) return;
  if (!await confirmAction('Supprimer cette commande ?', `« ${signal.name} » sera retirée de la bibliothèque. Une sauvegarde JSON permet de la réimporter.`, 'Supprimer', true)) return;
  try {
    commitLibrary(library().filter((item) => item.id !== signal.id));
    if (state.selectedId === signal.id) state.selectedId = library()[0]?.id ?? state.draft?.id ?? null;
    render();toast('Commande supprimée.');
  } catch (error) { report(error); }
}

async function importFile(file) {
  if (!file || operationBusy()) return;
  try {
    if (file.size > LIMITS.MAX_IMPORT_BYTES) throw new Error('Le fichier dépasse la limite de 5 Mo.');
    const incoming = parseImport(await file.text());
    if (!incoming.length) throw new Error('Ce fichier ne contient aucune commande.');
    if (!state.demo && incoming.some((item) => item.source === 'demo')) throw new Error('Ce fichier contient des exemples de démonstration. Activez la démo pour les importer. Votre bibliothèque réelle accepte les captures matérielles.');
    if (state.demo && incoming.some((item) => item.source !== 'demo')) throw new Error('Quittez la démonstration pour importer vos vraies commandes.');
    const preview = mergeSignals(library(), incoming);
    let added = preview.length - library().length;
    if (!added) { toast('Ces commandes sont déjà présentes dans la bibliothèque.'); return; }
    if (!await confirmAction('Importer les commandes ?', `${added} commande${added > 1 ? 's seront ajoutées' : ' sera ajoutée'}. Les commandes existantes seront conservées.`, 'Importer')) return;
    const next = mergeSignals(library(), incoming);
    added = next.length - library().length;
    commitLibrary(next);
    state.selectedId ??= next[0]?.id ?? null;
    render();toast(`${added} commande${added > 1 ? 's' : ''} importée${added > 1 ? 's' : ''}.`);
  } catch (error) { report(error); }
  finally { $('import-file').value = ''; }
}

function exportLibrary() {
  try {
    if (!state.demo && state.storageError) {
      download(store.storage.getItem(store.key) ?? '', 'ir-studio-recuperation.json');
      toast('Copie du stockage téléchargée. Gardez-la avant de réinitialiser les données du site.');
      return;
    }
    download(JSON.stringify(createExport(library()), null, 2), `ir-studio-${state.demo ? 'demo-' : ''}${new Date().toISOString().slice(0, 10)}.json`);
    toast('Sauvegarde JSON téléchargée.');
  } catch (error) { report(error); }
}

function exportCSV() {
  const signal = activeSignal();
  if (!signal) return;
  download(csvForSignal(signal), `${filename(signal.device)}-${filename(signal.name)}.csv`, 'text/csv;charset=utf-8');
}

function openRaw() {
  const signal = activeSignal(); if (!signal) return;
  const lines = [];
  for (let i = 0; i < signal.raw.length; i += 12) lines.push(`  ${signal.raw.slice(i, i + 12).join(', ')}`);
  $('raw-text').value = `[\n${lines.join(',\n')}\n]`;
  $('raw-dialog').showModal();
}

function newCapturePage() { location.hash = 'dashboard'; setTab('receive'); requestAnimationFrame(() => $('tab-receive').focus()); }

connection.addEventListener('statechange', ({ detail }) => {
  if (lastConnected && detail.state === 'disconnected') {
    announce('Liaison USB fermée.');
    addLog('INFO', 'info', 'Liaison USB fermée. Les commandes sauvegardées sont conservées.');
  }
  lastConnected = detail.state === 'connected';
  renderStatus();
});
connection.addEventListener('log', ({ detail }) => addLog(detail.direction, detail.level, detail.message));
connection.addEventListener('message', ({ detail }) => {
  if (!['arming', 'receiving'].includes(state.busy)) return;
  if (detail.event === 'arming' || detail.event === 'capture_retry') {
    if (detail.event === 'capture_retry') state.captureRetries += 1;
    state.busy = 'arming';
    const remaining = detail.timeoutMs ??
      Math.max(0, state.captureDeadline - Date.now());
    startCountdown(remaining);
    renderStatus();
    announce('Relâchez la touche et attendez la reprise de l’écoute.');
  } else if (detail.event === 'listening') {
    state.busy = 'receiving';
    startCountdown(detail.timeoutMs ?? Number($('capture-timeout').value));
    renderStatus();
    announce('En écoute. Appuyez brièvement sur une touche.');
  }
});

$('connect-button').addEventListener('click', connect);
for (const id of ['demo-button', 'exit-demo-button', 'waveform-demo-button']) $(id).addEventListener('click', toggleDemo);
$('tab-receive').addEventListener('click', () => setTab('receive'));
$('tab-send').addEventListener('click', () => setTab('send'));
document.querySelector('.mode-tabs').addEventListener('keydown', (event) => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || operationBusy()) return;
  event.preventDefault();const tab = event.key === 'Home' ? 'receive' : event.key === 'End' ? 'send' : state.tab === 'receive' ? 'send' : 'receive';setTab(tab);$(`tab-${tab}`).focus();
});
$('receive-button').addEventListener('click', startCapture);
$('cancel-button').addEventListener('click', cancelCapture);
$('send-button').addEventListener('click', sendSignal);
$('send-select').addEventListener('change', () => selectSignal($('send-select').value || null));
$('signal-form').addEventListener('submit', saveSignal);
$('save-capture-button').addEventListener('click', () => openSignalDialog(state.draft, true));
$('library-search').addEventListener('input', renderLibrary);
$('device-filter').addEventListener('change', renderLibrary);
for (const id of ['new-capture-button', 'empty-capture-button']) $(id).addEventListener('click', newCapturePage);
for (const id of ['quick-import-button', 'import-button']) $(id).addEventListener('click', () => $('import-file').click());
$('import-file').addEventListener('change', () => importFile($('import-file').files[0]));
$('export-button').addEventListener('click', exportLibrary);
$('raw-button').addEventListener('click', openRaw);
for (const id of ['csv-button', 'raw-csv-button']) $(id).addEventListener('click', exportCSV);
$('copy-raw-button').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('raw-text').value);toast('Tableau copié.'); }
  catch { $('raw-text').select();toast('La copie automatique est indisponible. Le tableau est sélectionné : utilisez Ctrl+C ou Cmd+C.'); }
});
for (const button of document.querySelectorAll('[data-zoom]')) button.addEventListener('click', () => {
  const zoom = Number(button.dataset.zoom);
  for (const other of document.querySelectorAll('[data-zoom]')) { const active = other === button;other.classList.toggle('active', active);other.setAttribute('aria-pressed', String(active)); }
  waveform.setZoom(zoom);
});
$('wave-pan').addEventListener('input', () => waveform.setPan(Number($('wave-pan').value) / 1000));
for (const button of document.querySelectorAll('[data-close-dialog]')) button.addEventListener('click', () => {
  if (button.dataset.closeDialog === 'confirm-dialog') resolveConfirm(false);
  else $(button.dataset.closeDialog).close();
});
$('confirm-accept').addEventListener('click', () => resolveConfirm(true));
$('confirm-cancel').addEventListener('click', () => resolveConfirm(false));
$('confirm-dialog').addEventListener('cancel', (event) => { event.preventDefault();resolveConfirm(false); });
$('clear-log-button').addEventListener('click', () => { state.logs = [];renderLogs(); });
$('download-log-button').addEventListener('click', () => download(state.logs.map((row) => `${row.at} [${row.demo ? 'DEMO/' : ''}${row.direction}] ${row.level.toUpperCase()} ${row.message}`).join('\n'), 'ir-studio-journal.txt', 'text/plain;charset=utf-8'));
window.addEventListener('hashchange', navigate);
window.addEventListener('beforeunload', (event) => {
  if (operationBusy() || state.draft) { event.preventDefault();event.returnValue = ''; }
});
window.addEventListener('storage', (event) => {
  if (event.key !== store.key) return;
  try {
    state.realSignals = store.load();state.storageError = null;
    if (!state.demo && !operationBusy()) {
      if (!activeSignal()) state.selectedId = state.realSignals[0]?.id ?? null;
      render();toast('Bibliothèque mise à jour depuis un autre onglet.');
    }
  } catch (error) { state.storageError = error;report(error); }
});

try { state.realSignals = store.load();state.selectedId = state.realSignals[0]?.id ?? null; }
catch (error) { if (error.code === 'STORAGE_INVALID') state.storageError = error;setTimeout(() => report(error), 100); }
render();renderLogs();navigate();
