'use strict';

const ENDPOINTS = [
  { id: 'cloudflare', name: 'Cloudflare Edge', region: 'Public CDN endpoint', initial: 'C', url: 'https://www.cloudflare.com/favicon.ico' },
  { id: 'google', name: 'Google Edge', region: 'Public CDN endpoint', initial: 'G', url: 'https://www.google.com/favicon.ico' },
  { id: 'microsoft', name: 'Microsoft Edge', region: 'Public CDN endpoint', initial: 'M', url: 'https://www.microsoft.com/favicon.ico' }
];
const GAMES = [
  { id: 'fortnite', name: 'Fortnite', mark: 'FN' },
  { id: 'valorant', name: 'VALORANT', mark: 'V' },
  { id: 'roblox', name: 'Roblox', mark: 'R' },
  { id: 'cs2', name: 'Counter-Strike 2', mark: 'CS2' },
  { id: 'apex', name: 'Apex Legends', mark: 'A' },
  { id: 'cod', name: 'Call of Duty', mark: 'COD' }
];
const HISTORY_LIMIT = 20;
const STORAGE_KEY = 'pingboost-profile-v1';
const state = {
  running: false,
  scanning: false,
  sampleInFlight: false,
  timer: null,
  requestId: 0,
  history: [],
  samples: [],
  failures: 0,
  attempts: 0,
  routeResults: new Map(),
  selectedGame: 'fortnite',
  region: 'Auto',
  toastTimer: null
};

const $ = (selector) => document.querySelector(selector);
const elements = {
  boost: $('#boost-button'), buttonText: $('#boost-button-text'), ping: $('#ping-value'), jitter: $('#jitter-value'), loss: $('#loss-value'),
  stability: $('#stability-value'), pingCaption: $('#ping-caption'), lossCaption: $('#loss-caption'), stabilityCaption: $('#stability-caption'),
  jitterBar: $('#jitter-bar'), stabilityBar: $('#stability-bar'), pingSpark: $('#ping-spark'), chartLine: $('#chart-line'), chartArea: $('#chart-area'),
  chartPoint: $('#chart-point'), chartCurrent: $('#chart-current'), lastUpdated: $('#last-updated'), connection: $('#connection-label'),
  connectionBadge: $('.online-badge'), sidebarStatus: $('#sidebar-status-text'), routeList: $('#route-list'), recommendation: $('#recommendation-text'),
  scan: $('#scan-routes'), scanText: $('#scan-routes-text'), gameSelector: $('#game-selector'), region: $('#region-select'), profileText: $('#profile-text'),
  toast: $('#toast'), lossDots: $('#loss-dots')
};

function loadProfile() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    if (GAMES.some((game) => game.id === saved.game)) state.selectedGame = saved.game;
    if ([...elements.region.options].some((option) => option.value === saved.region)) state.region = saved.region;
  } catch (error) {
    console.warn('Saved PingBoost profile could not be read.', error);
  }
  elements.region.value = state.region;
}

function saveProfile() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ game: state.selectedGame, region: state.region }));
  } catch (error) {
    showToast('Your browser could not save this profile. It will remain selected until you close this tab.');
    console.warn('PingBoost profile could not be saved.', error);
  }
}

function renderGames() {
  elements.gameSelector.innerHTML = GAMES.map((game) => `<button class="game-option${game.id === state.selectedGame ? ' selected' : ''}" type="button" role="option" aria-selected="${game.id === state.selectedGame}" data-game="${game.id}"><span class="game-logo" aria-hidden="true">${game.mark}</span><span class="game-label">${game.name}</span></button>`).join('');
  const game = GAMES.find((item) => item.id === state.selectedGame);
  elements.profileText.textContent = `${game.name} · ${state.region} region preference · monitoring profile saved locally`;
}

function probe(endpoint) {
  return new Promise((resolve) => {
    const image = new Image();
    const started = performance.now();
    const timeout = window.setTimeout(() => {
      image.onload = null;
      image.onerror = null;
      image.src = '';
      resolve({ id: endpoint.id, ok: false, elapsed: null });
    }, 8000);
    image.onload = () => {
      window.clearTimeout(timeout);
      resolve({ id: endpoint.id, ok: true, elapsed: performance.now() - started });
    };
    image.onerror = () => {
      window.clearTimeout(timeout);
      resolve({ id: endpoint.id, ok: false, elapsed: null });
    };
    image.src = `${endpoint.url}${endpoint.url.includes('?') ? '&' : '?'}pingboost=${Date.now()}-${Math.random().toString(36).slice(2)}`;
  });
}

function standardDeviation(values) {
  if (values.length < 2) return null;
  const average = values.reduce((sum, value) => sum + value, 0) / values.length;
  return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / values.length);
}

function setConnectionStatus(online) {
  elements.connection.textContent = online ? 'CONNECTION AVAILABLE' : 'NETWORK UNAVAILABLE';
  elements.connectionBadge.classList.toggle('offline', !online);
  elements.sidebarStatus.textContent = online ? 'Browser is online' : 'Browser reports offline';
}

function updateMetrics(result) {
  state.attempts += 1;
  if (result.ok) {
    state.samples.push(result.elapsed);
    state.history.push(result.elapsed);
    if (state.history.length > HISTORY_LIMIT) state.history.shift();
  } else {
    state.failures += 1;
    state.history.push(null);
    if (state.history.length > HISTORY_LIMIT) state.history.shift();
  }
  const current = result.ok ? result.elapsed : null;
  const recent = state.samples.slice(-12);
  const jitter = standardDeviation(recent);
  const lossRate = state.attempts ? (state.failures / state.attempts) * 100 : null;
  const roundedPing = current === null ? null : Math.round(current);
  const roundedJitter = jitter === null ? null : Math.round(jitter * 10) / 10;
  const stability = recent.length < 2 ? null : Math.max(0, Math.min(100, Math.round(100 - (lossRate * 1.6) - (jitter * 1.2))));

  elements.ping.textContent = roundedPing === null ? '—' : roundedPing;
  elements.chartCurrent.innerHTML = roundedPing === null ? '—' : `${roundedPing}<small> ms</small>`;
  elements.pingCaption.textContent = roundedPing === null ? 'Probe did not respond' : 'Browser-to-edge response';
  elements.jitter.textContent = roundedJitter === null ? '—' : roundedJitter;
  elements.loss.textContent = `${Math.round(lossRate)}%`;
  elements.lossCaption.textContent = `${state.failures} failed of ${state.attempts} HTTP probes`;
  elements.stability.textContent = stability === null ? '—' : `${stability}%`;
  elements.stabilityCaption.textContent = stability === null ? 'Need more measurements' : stability >= 90 ? 'Consistent recent probes' : stability >= 70 ? 'Some variation detected' : 'Unstable or failed probes';
  elements.stabilityBar.style.width = `${stability || 0}%`;
  elements.jitterBar.style.width = `${jitter === null ? 0 : Math.min(100, jitter)}%`;
  elements.lastUpdated.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
  setConnectionStatus(navigator.onLine);
  drawHistory();
  drawLossDots();
}

function drawHistory() {
  const width = 700;
  const height = 190;
  const valid = state.history.filter((value) => value !== null);
  if (!valid.length) {
    elements.chartLine.setAttribute('d', '');
    elements.chartArea.setAttribute('d', '');
    elements.chartPoint.setAttribute('r', '0');
    elements.pingSpark.setAttribute('d', 'M0 24 L120 24');
    return;
  }
  const max = Math.max(100, Math.ceil(Math.max(...valid) / 50) * 50);
  const points = state.history.map((value, index) => {
    const x = state.history.length < 2 ? width : (index / (state.history.length - 1)) * width;
    const y = value === null ? null : height - Math.min(value, max) / max * (height - 12) - 6;
    return { x, y };
  });
  let line = '';
  let active = false;
  for (const point of points) {
    if (point.y === null) { active = false; continue; }
    line += `${active ? ' L' : ' M'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`;
    active = true;
  }
  const first = points.find((point) => point.y !== null);
  const last = [...points].reverse().find((point) => point.y !== null);
  elements.chartLine.setAttribute('d', line.trim());
  elements.chartArea.setAttribute('d', `${line.trim()} L${last.x.toFixed(1)} ${height} L${first.x.toFixed(1)} ${height} Z`);
  elements.chartPoint.setAttribute('cx', last.x.toFixed(1));
  elements.chartPoint.setAttribute('cy', last.y.toFixed(1));
  elements.chartPoint.setAttribute('r', '4');
  const sparkPoints = valid.slice(-8);
  const sparkMax = Math.max(100, ...sparkPoints);
  const spark = sparkPoints.map((value, index) => `${index ? 'L' : 'M'}${(index / Math.max(1, sparkPoints.length - 1) * 120).toFixed(1)} ${(20 - value / sparkMax * 16).toFixed(1)}`).join(' ');
  elements.pingSpark.setAttribute('d', spark || 'M0 24 L120 24');
}

function drawLossDots() {
  const count = Math.min(10, Math.max(5, state.attempts));
  const recent = state.history.slice(-count);
  elements.lossDots.innerHTML = Array.from({ length: 10 }, (_, index) => {
    const valueIndex = recent.length - 10 + index;
    const failed = valueIndex >= 0 && recent[valueIndex] === null;
    return `<i class="${failed ? 'failed' : ''}"></i>`;
  }).join('');
}

async function runSample() {
  if (!state.running || state.sampleInFlight) return;
  state.sampleInFlight = true;
  const requestId = ++state.requestId;
  try {
    const result = await probe(ENDPOINTS[0]);
    if (requestId === state.requestId && state.running) updateMetrics(result);
  } finally {
    state.sampleInFlight = false;
  }
}

async function scanRoutes() {
  if (state.scanning) return;
  state.scanning = true;
  elements.scan.classList.add('spinning');
  elements.scan.disabled = true;
  elements.recommendation.textContent = 'Measuring response times to public endpoints…';
  renderRoutes();
  const results = await Promise.all(ENDPOINTS.map(async (endpoint) => {
    const attempts = await Promise.all([probe(endpoint), probe(endpoint), probe(endpoint)]);
    const successful = attempts.filter((result) => result.ok).map((result) => result.elapsed);
    const mean = successful.length ? successful.reduce((sum, value) => sum + value, 0) / successful.length : null;
    const variation = standardDeviation(successful);
    const result = { id: endpoint.id, mean, variation, successes: successful.length, total: attempts.length };
    state.routeResults.set(endpoint.id, result);
    return result;
  }));
  const eligible = results.filter((result) => result.mean !== null && result.successes >= 2);
  eligible.sort((a, b) => (a.mean + (a.variation || 0)) - (b.mean + (b.variation || 0)));
  const recommendation = eligible[0];
  if (recommendation) {
    const endpoint = ENDPOINTS.find((item) => item.id === recommendation.id);
    elements.recommendation.textContent = `${endpoint.name} had the lowest response-plus-variation score with at least 2 of 3 successful probes. This is a measurement only; your game route is unchanged.`;
  } else {
    elements.recommendation.textContent = 'No endpoint returned enough successful probes. Check your connection or browser access and try again.';
  }
  renderRoutes(recommendation && recommendation.id);
  state.scanning = false;
  elements.scan.classList.remove('spinning');
  elements.scan.disabled = false;
}

function renderRoutes(bestId) {
  elements.routeList.innerHTML = ENDPOINTS.map((endpoint) => {
    const result = state.routeResults.get(endpoint.id);
    const available = result && result.mean !== null;
    const isBest = bestId === endpoint.id;
    let status;
    if (!result) status = '<span class="route-unavailable">Not measured</span>';
    else if (!available) status = '<span class="route-unavailable">No response</span>';
    else status = `<span class="route-time">${Math.round(result.mean)}<small>ms avg</small></span>${isBest ? '<div class="route-best">BEST SCORE</div>' : ''}`;
    return `<div class="route-row"><span class="route-symbol">${endpoint.initial}</span><span><span class="route-name">${endpoint.name}</span><span class="route-region">${endpoint.region}</span></span><span class="route-status">${status}</span></div>`;
  }).join('');
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add('show');
  window.clearTimeout(state.toastTimer);
  state.toastTimer = window.setTimeout(() => elements.toast.classList.remove('show'), 4200);
}

async function startCheck() {
  if (state.running) {
    state.running = false;
    window.clearInterval(state.timer);
    elements.boost.disabled = true;
    elements.buttonText.textContent = 'Stopping…';
    await new Promise((resolve) => window.setTimeout(resolve, 120));
    elements.boost.disabled = false;
    elements.buttonText.textContent = 'Start live check';
    elements.boost.querySelector('.button-icon').textContent = '▶';
    elements.sidebarStatus.textContent = 'Live check stopped';
    return;
  }
  state.running = true;
  elements.buttonText.textContent = 'Stop live check';
  elements.boost.querySelector('.button-icon').textContent = '■';
  elements.sidebarStatus.textContent = 'Measuring every 3 seconds';
  showToast('Live HTTP measurements started. No network settings or routes are changed.');
  await runSample();
  if (state.running) state.timer = window.setInterval(runSample, 3000);
}

function setup() {
  loadProfile();
  renderGames();
  renderRoutes();
  elements.boost.addEventListener('click', startCheck);
  elements.scan.addEventListener('click', scanRoutes);
  elements.scanText.addEventListener('click', scanRoutes);
  elements.gameSelector.addEventListener('click', (event) => {
    const button = event.target.closest('[data-game]');
    if (!button) return;
    state.selectedGame = button.dataset.game;
    saveProfile();
    renderGames();
    showToast('Monitoring profile updated. Game traffic is not redirected or modified.');
  });
  elements.region.addEventListener('change', () => {
    state.region = elements.region.value;
    saveProfile();
    renderGames();
  });
  $('#menu-toggle').addEventListener('click', () => $('#sidebar').classList.toggle('open'));
  document.querySelectorAll('.nav-link').forEach((link) => link.addEventListener('click', () => $('#sidebar').classList.remove('open')));
  window.addEventListener('online', () => setConnectionStatus(true));
  window.addEventListener('offline', () => setConnectionStatus(false));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.running) elements.sidebarStatus.textContent = 'Live check paused by browser';
    else if (state.running) elements.sidebarStatus.textContent = 'Measuring every 3 seconds';
  });
  setConnectionStatus(navigator.onLine);
  renderRoutes();
}

setup();
