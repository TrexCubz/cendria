'use strict';

const DISCORD_INVITE = 'https://discord.gg/abFSgGwrT';
const state = {
  page: 'overview',
  user: null,
  csrfToken: '',
  verificationToken: '',
  resetToken: '',
  policy: null,
  policyAccepted: false,
  holdings: [],
  watchlist: [],
  conversations: [],
  reports: [],
  announcements: [],
  quoteData: {},
  preferences: {},
  activeConversation: 0,
  toastTimer: 0
};

const navItems = [
  ['overview', 'Overview', '◫'], ['assistant', 'AI Assistant', '✦'], ['markets', 'Markets', '⌁'],
  ['research', 'Research', '⌕'], ['portfolio', 'Portfolio', '◌'], ['savings', 'Savings', '＋'],
  ['calculators', 'Calculators', '∑'], ['reports', 'Reports', '▤'], ['community', 'Community', '◎'], ['settings', 'Settings', '⚙'], ['admin', 'Developer tools', '⌘']
];
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}
async function apiRequest(path, options = {}) {
  const method = options.method || 'GET';
  if (method !== 'GET' && !state.csrfToken) {
    const tokenResponse = await fetch('/api/csrf');
    const tokenData = await tokenResponse.json();
    if (!tokenResponse.ok) throw new Error(tokenData.error?.message || 'Unable to initialize request security.');
    state.csrfToken = tokenData.csrfToken;
  }
  const headers = { Accept: 'application/json', ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(method === 'GET' ? {} : { 'X-CSRF-Token': state.csrfToken }), ...options.headers };
  const request = async () => {
    try {
      return await fetch(path, { method, headers, credentials: 'same-origin', body: options.body === undefined ? undefined : JSON.stringify(options.body), signal: AbortSignal.timeout(20000) });
    } catch (error) {
      if (error.name === 'TimeoutError' || error.name === 'AbortError') throw new Error(`Cendria request ${path} did not respond within 20 seconds. Check the local server and try again.`);
      throw error;
    }
  };
  let response = await request();
  let data = await response.json().catch(() => ({}));
  if (response.status === 403 && data.error?.code === 'csrf_invalid') {
    const tokenResponse = await fetch('/api/csrf'); const tokenData = await tokenResponse.json();
    if (!tokenResponse.ok) throw new Error(tokenData.error?.message || 'Unable to refresh request security.');
    state.csrfToken = tokenData.csrfToken; headers['X-CSRF-Token'] = state.csrfToken;
    response = await request(); data = await response.json().catch(() => ({}));
  }
  if (!response.ok) {
    if (response.status === 401) showAuth();
    if (response.status === 428 && data.policy) { state.policy = data.policy; state.policyAccepted = false; showTerms(); }
    throw new Error(data.error?.message || `Request failed (${response.status}).`);
  }
  return data;
}
function parseJsonOrText(value) {
  try { return JSON.parse(value); } catch { return value; }
}
function money(value) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(Number(value) || 0);
}
function toast(message) {
  const node = document.querySelector('#toast');
  if (!node) return;
  node.textContent = message;
  node.classList.add('visible');
  window.clearTimeout(state.toastTimer);
  state.toastTimer = window.setTimeout(() => node.classList.remove('visible'), 3600);
}
function showAuthFeedback(message, preview) {
  const node = document.querySelector('#auth-feedback');
  node.replaceChildren(document.createTextNode(message));
  if (!preview?.url) return;
  let linkUrl;
  try { linkUrl = new URL(preview.url, location.origin); } catch { return; }
  if (linkUrl.origin !== location.origin) return;
  node.append(document.createElement('br'));
  const link = document.createElement('a');
  link.href = linkUrl.href;
  link.className = 'quiet-button';
  link.textContent = `Open local development link (expires in ${Math.round(preview.expiresInSeconds / 60)} minutes)`;
  node.append(link);
}
function showAuth() {
  state.user = null; state.csrfToken = ''; state.policy = null; state.policyAccepted = false;
  state.holdings = []; state.watchlist = []; state.conversations = []; state.reports = []; state.announcements = []; state.preferences = {}; state.quoteData = {};
  state.discordStatus = null; state.services = null; state.activeConversation = 0;
  state.page = 'overview'; history.replaceState(null, '', location.pathname);
  document.querySelector('#page-content').replaceChildren();
  document.querySelector('#auth-gate').hidden = false;
  document.querySelector('#terms-gate').hidden = true;
  document.body.classList.add('locked');
  updateAccountUi();
}
function showTerms() {
  document.querySelector('#auth-gate').hidden = true;
  if (!state.user || state.policyAccepted) {
    document.querySelector('#terms-gate').hidden = true;
    document.body.classList.remove('locked');
    return;
  }
  document.querySelector('#policy-version-label').textContent = `VERSION ${state.policy.version}`;
  document.querySelector('#policy-document').textContent = state.policy.body;
  document.querySelector('#terms-checkbox').checked = false;
  document.querySelector('#accept-terms').disabled = true;
  document.querySelector('#terms-gate').hidden = false;
  document.body.classList.add('locked');
}
async function acceptTerms() {
  if (!document.querySelector('#terms-checkbox').checked || !state.policy) { toast('Review and actively accept the current Terms of Service.'); return; }
  try {
    await apiRequest('/api/terms/accept', { method: 'POST', body: { version: state.policy.version, accepted: true } });
    state.policyAccepted = true;
    await loadAccountData();
    updateAccountUi();
    showTerms();
    renderPage();
  } catch (error) { toast(error.message); }
}
async function loadAccountData() {
  const [portfolio, reports, conversations, watchlist, account, announcements] = await Promise.all([
    apiRequest('/api/portfolio'), apiRequest('/api/reports'), apiRequest('/api/conversations'), apiRequest('/api/watchlist'), apiRequest('/api/account'), apiRequest('/api/announcements')
  ]);
  state.holdings = portfolio.holdings;
  state.reports = reports.reports.map((report) => ({ ...report, content: typeof report.content === 'string' ? parseJsonOrText(report.content) : report.content, sources: Array.isArray(report.sources) ? report.sources : parseJsonOrText(report.sources || '[]') }));
  state.conversations = conversations.conversations.map((conversation) => ({ ...conversation, messages: [] }));
  state.watchlist = watchlist.symbols.map((item) => item.symbol);
  state.preferences = account.preferences || {};
  state.announcements = announcements.announcements;
  state.discordStatus = { statusUnavailable: true };
  state.services = {};
  apiRequest('/api/discord/status').then((status) => {
    state.discordStatus = status;
    if (state.page === 'settings') renderPage();
  }).catch((error) => {
    console.error('Discord status could not be loaded:', error);
    state.discordStatus = { statusUnavailable: true };
    if (state.page === 'settings') renderPage();
  });
  apiRequest('/api/health').then((health) => {
    state.services = health.services;
    if (state.page === 'settings') renderPage();
  }).catch((error) => console.error('Service health could not be loaded:', error));
  if (!state.conversations.length) {
    const conversation = await apiRequest('/api/conversations', { method: 'POST', body: { title: 'New conversation' } });
    state.conversations = [{ ...conversation, messages: [] }];
  }
  state.activeConversation = Math.min(state.activeConversation, state.conversations.length - 1);
  await loadConversation(state.activeConversation);
}
async function loadConversation(index) {
  const conversation = state.conversations[index];
  if (!conversation) return;
  const data = await apiRequest(`/api/conversations/${encodeURIComponent(conversation.id)}`);
  conversation.messages = data.messages.map((message) => ({ id: message.id, role: message.role, text: message.content, time: new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }));
}
async function boot() {
  try {
    const token = await fetch('/api/csrf').then((response) => response.json());
    state.csrfToken = token.csrfToken;
    const session = await apiRequest('/api/auth/session');
    if (!session.user) { updateAccountUi(); showAuth(); return; }
    state.csrfToken = session.csrfToken || state.csrfToken;
    state.user = session.user;
    state.policy = session.policy;
    state.policyAccepted = session.accepted;
    if (!state.policy) state.policy = await apiRequest('/api/policy');
    if (state.policyAccepted) await loadAccountData();
    updateAccountUi();
    showTerms();
    renderPage();
  } catch (error) {
    showAuth();
    toast(`Could not connect to Cendria services: ${error.message}`);
  } finally { document.body.style.visibility = 'visible'; }
}
function updateAccountUi() {
  document.querySelector('.account-pill').innerHTML = `<i></i> ${escapeHtml(state.user ? state.user.email : 'SIGNED OUT')}`;
  document.querySelector('.side-version').innerHTML = `CENDRIA <span>${escapeHtml(state.user?.role || 'ACCOUNT')}</span>`;
  document.querySelector('.service-status small').textContent = state.user ? 'Secure account connected' : 'Sign in required';
  const adminLink = document.querySelector('[data-page="admin"]');
  if (adminLink) adminLink.hidden = !['founder','co-developer'].includes(state.user?.role);
}
function renderShell() {
  document.body.innerHTML = `
    <div class="app-shell">
      <aside class="sidebar" id="sidebar">
        <a class="brand" href="#overview" aria-label="Cendria home"><span class="brand-mark">C</span><span class="brand-name">cendria<small>INVEST. RESEARCH. GROW.</small></span></a>
        <div class="side-caption">WORKSPACE</div>
        <nav class="main-nav" aria-label="Main navigation">${navItems.map(([id, label, icon]) => `<a class="nav-link${id === state.page ? ' active' : ''}" href="#${id}" data-page="${id}"${id === 'admin' && !['founder','co-developer'].includes(state.user?.role) ? ' hidden' : ''}><span class="nav-icon">${icon}</span>${label}</a>`).join('')}</nav>
        <div class="sidebar-bottom"><div class="service-status"><i></i><span><b>Cendria service</b><small>Checking account…</small></span></div><div class="side-credits"><b>noscopejoe</b> — Founder<br><b>TrexCubz</b> — Co-Developer</div><div class="side-version">CENDRIA <span>SECURE</span></div></div>
      </aside>
      <main class="main-content">
        <header class="topbar"><button class="mobile-menu" id="menu-toggle" aria-label="Toggle navigation">☰</button><div class="breadcrumb">Workspace <span>/</span> <b id="breadcrumb-page">Overview</b></div><div class="topbar-right"><label class="global-search"><span>⌕</span><input id="global-search" type="search" placeholder="Search Cendria" aria-label="Search Cendria"><kbd>⌘ K</kbd></label><button class="top-icon" data-action="notifications" aria-label="Notifications">♧</button><span class="account-pill"><i></i> SIGNED OUT</span><button class="avatar" data-page="settings" aria-label="Open settings">C</button><button class="quiet-button" data-action="sign-out">Sign out</button></div></header>
        <div id="page-content"></div>
        <footer class="app-footer"><span>Cendria <i>·</i> Invest. Research. Grow.</span><span>Financial information is educational, not investment advice. Verify all data before acting.</span></footer>
      </main>
    </div>
    <div class="modal-backdrop" id="auth-gate" hidden><section class="terms-modal auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title"><div class="terms-brand"><span class="brand-mark">C</span><div><b>CENDRIA</b><small>INVEST. RESEARCH. GROW.</small></div></div><div class="terms-intro"><span class="eyebrow">YOUR PRIVATE FINANCIAL WORKSPACE</span><h1 id="auth-title">Sign in to Cendria</h1><p>Create an account or sign in. Email verification is required to protect your account.</p></div><div class="auth-tabs"><button class="auth-tab selected" data-auth-mode="login">Sign in</button><button class="auth-tab" data-auth-mode="register">Create account</button></div><form id="auth-form" class="auth-form"><label id="display-name-field" hidden>Display name<input name="displayName" maxlength="60" autocomplete="name"></label><label id="email-field">Email address<input name="email" type="email" maxlength="254" required autocomplete="email"></label><label id="password-field">Password<input name="password" type="password" minlength="12" maxlength="128" required autocomplete="current-password"><small>At least 12 characters.</small></label><button class="button primary" id="auth-submit" type="submit">Sign in <span>→</span></button><button class="quiet-button" id="forgot-password" type="button">Forgot password?</button><button class="quiet-button" id="resend-verification" type="button" hidden>Resend verification email</button><button class="button secondary" id="confirm-verification" type="button" hidden>Verify email address</button><p class="auth-feedback" id="auth-feedback" role="status"></p></form></section></div>
    <div class="modal-backdrop" id="terms-gate" hidden><section class="terms-modal" role="dialog" aria-modal="true" aria-labelledby="terms-title"><div class="terms-brand"><span class="brand-mark">C</span><div><b>CENDRIA</b><small>INVEST. RESEARCH. GROW.</small></div></div><div class="terms-intro"><span class="eyebrow">A MOMENT BEFORE YOU BEGIN</span><h1 id="terms-title">Terms of Service</h1><p>Please review the current policy. Acceptance is required before entering Cendria.</p></div><div class="terms-scroll" id="terms-scroll"><div class="policy-meta"><span id="policy-version-label">CURRENT VERSION</span><span>POLICY MAINTAINED BY THE FOUNDER</span></div><pre class="policy-document" id="policy-document"></pre></div><div class="terms-actions"><label class="accept-row"><input id="terms-checkbox" type="checkbox"><span>I have read and agree to the current Terms of Service, including the ownership and developer policy.</span></label><div class="terms-buttons"><button class="button secondary" data-action="decline-terms">Decline and sign out</button><button class="button primary" id="accept-terms" disabled>Accept and Continue <span>→</span></button></div><p class="device-note">Acceptance is recorded with your account ID, policy version, and timestamp.</p></div></section></div>
    <div class="toast" id="toast" role="status" aria-live="polite"></div>`;
}

function pageHeading(kicker, title, description, action = '') {
  return `<section class="page-heading"><div><p class="eyebrow">${kicker}</p><h1>${title}</h1><p>${description}</p></div>${action}</section>`;
}
function emptyState(icon, title, detail, action = '') {
  return `<div class="empty-state"><span class="empty-icon">${icon}</span><h3>${title}</h3><p>${detail}</p>${action}</div>`;
}
function renderOverview() {
  const value = state.holdings.reduce((sum, item) => sum + item.quantity * (item.currentPrice !== null ? item.currentPrice : item.purchasePrice), 0);
  const cost = state.holdings.reduce((sum, item) => sum + item.quantity * item.purchasePrice, 0);
  const pnl = value - cost;
  const hasHoldings = state.holdings.length > 0;
  const marketConfigured = state.services?.marketData === 'configured';
  const marketRows = Object.entries(state.quoteData).map(([symbol, quote]) => `<div class="setting-row"><span><b>${escapeHtml(symbol)}</b><small>Delayed · ${escapeHtml(quote.provider)} · ${escapeHtml(quote.dataTimestamp)}</small></span><strong>${money(quote.price)}</strong></div>`).join('');
  const marketContent = marketRows || emptyState('⌁', marketConfigured ? 'No quotes fetched yet' : 'Market data unavailable', marketConfigured ? 'Fetch a quote from your watchlist to see its provider timestamp here.' : 'Configure a licensed market data provider to view timestamped prices.', '<button class="quiet-button" data-page="markets">View market status →</button>');
  return `${pageHeading('YOUR FINANCIAL WORKSPACE', 'A clearer view of your finances.', 'Track your own entries, explore tools, and review verified provider data.', '<button class="button secondary" data-page="settings">Account settings <span>→</span></button>')}
    <section class="hero-panel"><div class="hero-copy"><span class="hero-kicker"><i></i> CENDRIA WORKSPACE</span><h2>Make thoughtful<br><span>financial decisions.</span></h2><p>Your workspace is ready. Connect verified data sources to unlock timestamped research and delayed market information.</p><button class="button primary" data-page="assistant">Ask Cendria AI <span>→</span></button></div><div class="hero-orbit" aria-hidden="true"><div class="orbit-ring ring-a"></div><div class="orbit-ring ring-b"></div><div class="orbit-ring ring-c"></div><div class="orbit-core">C</div><i class="orbit-node node-a"></i><i class="orbit-node node-b"></i><i class="orbit-node node-c"></i></div></section>
    <section class="metric-grid"><article class="metric-card"><div class="metric-label">TRACKED VALUE <span>↗</span></div><strong>${hasHoldings ? money(value) : '—'}</strong><small>${hasHoldings ? `${state.holdings.length} private, user-entered position${state.holdings.length === 1 ? '' : 's'}` : 'Add a holding to start tracking'}</small></article><article class="metric-card"><div class="metric-label">UNREALISED P&amp;L <span>⌁</span></div><strong class="${pnl >= 0 ? 'positive' : 'negative'}">${hasHoldings ? money(pnl) : '—'}</strong><small>${hasHoldings ? 'Based on prices you entered' : 'No portfolio data yet'}</small></article><article class="metric-card"><div class="metric-label">SAVINGS PROJECTION <span>＋</span></div><strong id="overview-savings">—</strong><small>Calculate an estimate with your inputs</small></article><article class="metric-card"><div class="metric-label">MARKET DATA <span>◎</span></div><strong class="data-offline">${marketConfigured ? 'Provider ready' : 'Unavailable'}</strong><small>${marketConfigured ? 'Quotes are fetched on demand' : 'No provider credentials configured'}</small></article></section>
    <div class="dashboard-grid"><section class="card performance-card"><div class="card-head"><div><span class="section-overline">PORTFOLIO</span><h3>Performance</h3></div><button class="quiet-button" data-page="portfolio">Manage holdings <span>→</span></button></div><div class="performance-chart"><div class="chart-gridlines"><i></i><i></i><i></i><i></i></div><div class="chart-placeholder"><span>Historical performance is unavailable</span><small>No verified portfolio price history has been loaded</small></div><svg viewBox="0 0 720 180" preserveAspectRatio="none" aria-hidden="true"><path d="M0 150H720M0 105H720M0 60H720M0 15H720" class="gridline"/></svg></div><div class="chart-axis"><span>Historical chart unavailable</span><span>Price history not provided</span></div></section><section class="card market-card"><div class="card-head"><div><span class="section-overline">MARKET PULSE</span><h3>Markets at a glance</h3></div><span class="status-chip">${marketConfigured ? 'PROVIDER CONFIGURED' : 'NOT CONNECTED'}</span></div>${marketContent}</section></div>
    <div class="dashboard-grid lower-grid"><section class="card"><div class="card-head"><div><span class="section-overline">RESEARCH</span><h3>Recent reports</h3></div><button class="quiet-button" data-page="reports">Report library →</button></div>${state.reports.length ? renderReportRows() : emptyState('▤', 'No reports yet', 'Reports will appear here after a research provider is configured.')}</section><section class="card"><div class="card-head"><div><span class="section-overline">CENDRIA AI</span><h3>Research assistant</h3></div><span class="status-chip">${state.services?.ai === 'configured' ? 'CONFIGURED' : 'NOT CONFIGURED'}</span></div><p class="muted-copy">The shared AI endpoint is indicated as configured only when server credentials are present. Reachability is confirmed only when a request succeeds.</p><button class="button secondary full-button" data-page="assistant">Open AI Assistant <span>→</span></button></section></div>`;
}
function renderReportRows() {
  return `<div class="report-list">${state.reports.slice().reverse().map((report, index) => `<button class="report-row" data-report="${state.reports.length - 1 - index}"><span class="report-icon">▤</span><span><b>${escapeHtml(report.title)}</b><small>Saved ${escapeHtml(new Date(report.createdAt).toLocaleDateString())} · ${escapeHtml(report.status || 'provider_data')}</small></span><span>→</span></button>`).join('')}</div>`;
}
function openReport(index) {
  const report = state.reports[index]; if (!report) return;
  const modal = document.createElement('div'); modal.className = 'modal-backdrop'; modal.id = 'report-modal';
  const detail = typeof report.content === 'object' && report.content ? Object.entries(report.content).map(([key,value]) => `<div class="report-detail-row"><b>${escapeHtml(key.replace(/([A-Z])/g,' $1'))}</b><span>${escapeHtml(value === null || value === undefined ? 'Not provided' : String(value))}</span></div>`).join('') : `<p>${escapeHtml(String(report.content || report.status || 'No report content stored.'))}</p>`;
  const sources = Array.isArray(report.sources) ? report.sources.filter((source)=>source&&typeof source.url==='string'&&source.url.startsWith('https://')).map((source)=>`<li><a href="${escapeHtml(source.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(source.name || source.url)}</a> · ${escapeHtml(source.retrievedAt || '')}</li>`).join('') : '';
  modal.innerHTML = `<article class="card report-modal" role="dialog" aria-modal="true"><div class="card-head"><div><span class="section-overline">${escapeHtml(report.status || 'REPORT')}</span><h2>${escapeHtml(report.title)}</h2><p class="muted-copy">Generated ${escapeHtml(new Date(report.createdAt).toLocaleString())} · Verify source data independently.</p></div><button class="modal-close" data-action="close-modal" aria-label="Close">×</button></div><div class="report-details">${detail}</div><h3>Sources</h3><ul>${sources || '<li>Source links were not provided.</li>'}</ul><button class="button secondary" data-action="print-report">Print / save PDF</button></article>`;
  document.body.append(modal);
}
function renderAssistant() {
  const conversation = state.conversations[state.activeConversation] || state.conversations[0];
  const serviceConfigured = state.services?.ai === 'configured';
  return `${pageHeading('CENDRIA AI', 'A research assistant, not a black box.', 'Messages use the private shared AI service only when it is configured and reachable. Website messages are never published to Discord.', '<a class="button secondary" href="' + DISCORD_INVITE + '" target="_blank" rel="noopener noreferrer">Join Discord <span>↗</span></a>')}
    <div class="assistant-layout">
      <aside class="conversation-sidebar">
        <button class="button secondary full-button" data-action="new-conversation">＋ New conversation</button>
        <p class="section-overline">PRIVATE ACCOUNT HISTORY</p>
        ${state.conversations.map((item, index) => `<button class="conversation-item${index === state.activeConversation ? ' selected' : ''}" data-conversation="${index}">${escapeHtml(item.title || 'New conversation')}</button>`).join('')}
        <div class="privacy-callout">Conversations are private to your account. Website messages are never published in Discord.</div>
      </aside>
      <section class="card chat-card">
        <div class="chat-head"><div><span class="section-overline">CENDRIA AI</span><h3>Financial research assistant</h3></div><span class="status-chip">${serviceConfigured ? 'CONFIGURED · NOT HEALTH-CHECKED' : 'SERVICE NOT CONFIGURED'}</span></div>
        <div class="chat-messages" id="chat-messages">${conversation.messages.length ? conversation.messages.map((message) => `<article class="chat-message ${message.role}"><span class="message-avatar">${message.role === 'user' ? 'Y' : 'C'}</span><div><p>${escapeHtml(message.text).replace(/\n/g, '<br>')}</p><time>${escapeHtml(message.time)}</time></div></article>`).join('') : `<div class="chat-welcome"><span class="ai-mark">✦</span><h2>What would you like to understand?</h2><p>Your conversation is private to your account. The assistant responds only when the shared Cendria AI service is configured and reachable.</p><div class="suggestion-grid">${['Analyse Apple stock', 'Compare NVIDIA and AMD', 'Explain investment risk', 'Calculate compound interest'].map((question) => `<button data-suggestion="${escapeHtml(question)}">${escapeHtml(question)} <span>↗</span></button>`).join('')}</div></div>`}</div>
        <form class="chat-composer" id="chat-form"><textarea id="chat-input" rows="2" placeholder="Ask a financial question…" aria-label="Message Cendria AI"></textarea><div><span>Messages are sent only to the configured private Cendria AI service.</span><button class="button primary" type="submit">Send to Cendria AI <span>↑</span></button></div></form>
      </section>
    </div>`;
}
function renderMarkets() {
  const configured = state.services?.marketData === 'configured';
  return `${pageHeading('MARKETS', 'Market data, with provenance.', configured ? 'Fetch quotes on demand from the configured provider. Quotes are delayed and include the provider timestamp.' : 'No licensed market-data provider is configured. No prices are invented or described as live.', `<span class="status-chip">${configured ? 'ALPHA VANTAGE CONFIGURED' : 'PROVIDER UNAVAILABLE'}</span>`)}<div class="feature-grid"><section class="card wide-card"><div class="card-head"><div><span class="section-overline">INDICES &amp; MOVERS</span><h3>Market overview</h3></div><span class="status-chip">${configured ? 'FETCH QUOTES FROM YOUR WATCHLIST' : 'UNAVAILABLE'}</span></div>${emptyState('⌁', configured ? 'Quotes are fetched individually' : 'No verified quotes available', configured ? 'Use Refresh quote on a watchlist symbol. Each quote displays its source and latest trading date.' : 'Configure a licensed provider key on the server to enable on-demand quotes.')}</section><section class="card"><span class="section-overline">WATCHLIST</span><h3>Your symbols</h3><form id="watchlist-form" class="inline-form"><input name="symbol" maxlength="12" placeholder="Ticker (e.g. AAPL)" aria-label="Ticker symbol" required><button class="button primary" type="submit">Add</button></form><p class="muted-copy">Watchlist symbols are private to your account. Quotes are not investment recommendations.</p><div id="watchlist-items"></div></section><section class="card"><span class="section-overline">FINANCIAL NEWS</span><h3>News feed</h3>${emptyState('▤', 'No licensed news provider configured', 'Headlines and original source links will appear when a provider is configured.')}</section></div>`;
}
function renderResearch() {
  return `${pageHeading('RESEARCH', 'Go beyond the headline.', 'Review a provider-backed company overview with source and retrieval timestamp.', `<span class="status-chip">${state.services?.marketData === 'configured' ? 'PROVIDER CONFIGURED' : 'PROVIDER NOT CONFIGURED'}</span>`)}<section class="card research-form-card"><span class="section-overline">NEW RESEARCH REQUEST</span><h3>What would you like to investigate?</h3><form id="research-form" class="research-form"><label for="research-query">Public-company ticker symbol</label><div><input id="research-query" name="query" maxlength="12" placeholder="e.g. AAPL" required><button class="button primary" type="submit">Generate sourced overview <span>→</span></button></div></form><p class="muted-copy">Uses the configured financial provider's company overview. A missing provider or symbol produces an explicit error, never fabricated findings.</p></section><div class="feature-grid research-categories">${[['▤','Company fundamentals','Revenue, filings, ratios and earnings'],['⌁','Market developments','Timestamped events and market context'],['◈','Risk assessment','Limitations and risk factors with sources']].map(([icon,title,description]) => `<article class="card mini-feature"><span>${icon}</span><h3>${title}</h3><p>${description}</p><small>Unavailable until sources are connected</small></article>`).join('')}</div>`;
}
function renderPortfolio() {
  const total = state.holdings.reduce((sum, item) => sum + item.quantity * (item.currentPrice !== null ? item.currentPrice : item.purchasePrice), 0);
  const cost = state.holdings.reduce((sum, item) => sum + item.quantity * item.purchasePrice, 0);
  return `${pageHeading('PORTFOLIO', 'Your holdings, your inputs.', 'This private-on-device tracker does not connect to brokerage accounts or execute trades.', '<span class="status-chip">LOCAL · USER ENTERED</span>')}<div class="portfolio-summary"><article class="card"><span class="section-overline">TRACKED VALUE</span><strong>${money(total)}</strong><small>Current value uses your entered price, or purchase price if blank.</small></article><article class="card"><span class="section-overline">COST BASIS</span><strong>${money(cost)}</strong><small>Quantity × purchase price</small></article><article class="card"><span class="section-overline">UNREALISED RETURN</span><strong class="${total - cost >= 0 ? 'positive' : 'negative'}">${money(total - cost)}</strong><small>${cost ? `${((total - cost) / cost * 100).toFixed(2)}% based on your entries` : 'No holdings entered'}</small></article></div><section class="card holdings-card"><div class="card-head"><div><span class="section-overline">HOLDINGS</span><h3>Tracked investments</h3></div><button class="button primary" data-action="open-holding">＋ Add holding</button></div>${state.holdings.length ? `<div class="table-scroll"><table><thead><tr><th>ASSET</th><th>QUANTITY</th><th>BUY PRICE</th><th>PRICE ENTERED</th><th>VALUE</th><th>RETURN</th><th></th></tr></thead><tbody>${state.holdings.map((item,index) => {const current = item.currentPrice !== null ? item.currentPrice : item.purchasePrice; const ret = (current-item.purchasePrice)*item.quantity; return `<tr><td><b>${escapeHtml(item.symbol)}</b><small>${escapeHtml(item.name || 'User-entered holding')}</small></td><td>${item.quantity}</td><td>${money(item.purchasePrice)}</td><td>${item.currentPrice !== null ? money(item.currentPrice) : 'Not entered'}</td><td>${money(current*item.quantity)}</td><td class="${ret>=0?'positive':'negative'}">${money(ret)}</td><td><button class="remove-button" data-edit-holding="${index}" aria-label="Edit ${escapeHtml(item.symbol)}">Edit</button> <button class="remove-button" data-remove-holding="${index}" aria-label="Remove ${escapeHtml(item.symbol)}">Remove</button></td></tr>`; }).join('')}</tbody></table></div>` : emptyState('◌', 'Your portfolio starts here', 'Holdings are only stored in this browser. Add your own figures; no prices or balances are assumed.', '<button class="button secondary" data-action="open-holding">Add a holding</button>')}<p class="table-note">No trades are placed. Prices are estimates only when entered by you. Not brokerage or tax reporting.</p></section>`;
}
function renderSavings() {
  return `${pageHeading('SAVINGS', 'Plan a savings goal.', 'Explore how contributions and interest affect a projection. Results are estimates, not guarantees.')}
    <div class="calculator-layout"><section class="card calculator-card"><span class="section-overline">SAVINGS PROJECTION</span><h3>Set your assumptions</h3><form id="savings-form" class="form-grid"><label>Initial deposit <span><b>$</b><input name="initial" type="number" min="0" step="0.01" value="1000" required></span></label><label>Monthly contribution <span><b>$</b><input name="monthly" type="number" min="0" step="0.01" value="200" required></span></label><label>Annual interest rate (%) <span><input name="rate" type="number" min="0" max="100" step="0.01" value="4" required><b>%</b></span></label><label>Duration (years) <span><input name="years" type="number" min="1" max="100" step="1" value="10" required></span></label><label class="full-field">Compounding frequency<select name="frequency"><option value="1">Annually</option><option value="4">Quarterly</option><option value="12" selected>Monthly</option><option value="365">Daily</option></select></label><button class="button primary" type="submit">Calculate projection <span>→</span></button></form></section><section class="card result-card" id="savings-result"><span class="section-overline">ESTIMATE</span><h3>Projected balance</h3><strong id="savings-total">—</strong><div class="result-breakdown"><div><span>Total contributions</span><b id="savings-contributions">—</b></div><div><span>Estimated interest</span><b id="savings-interest">—</b></div></div><div class="projection-chart" id="projection-chart" aria-label="Savings projection chart"></div><p class="table-note">Assumes a constant rate and regular end-of-month contributions. Actual rates, fees, taxes and timing vary. Not a guarantee.</p></section></div>`;
}
function renderCalculators() {
  return `${pageHeading('CALCULATORS', 'Useful numbers. Clear assumptions.', 'These tools calculate from the values you provide. Projections are illustrative, not promises.')}<div class="feature-grid calculator-grid"><section class="card"><span class="section-overline">INVESTMENT RETURN</span><h3>Position gain or loss</h3><form id="investment-form" class="form-grid compact"><label>Purchase price <span><b>$</b><input name="buy" type="number" min="0" step="any" value="100" required></span></label><label>Current price <span><b>$</b><input name="current" type="number" min="0" step="any" value="110" required></span></label><label>Quantity<input name="quantity" type="number" min="0" step="any" value="10" required></label><button class="button secondary" type="submit">Calculate</button></form><div class="inline-result" id="investment-result">Enter values to calculate a return.</div></section><section class="card"><span class="section-overline">COMPOUND GROWTH</span><h3>Compound interest</h3><form id="compound-form" class="form-grid compact"><label>Initial amount <span><b>$</b><input name="principal" type="number" min="0" step="any" value="1000" required></span></label><label>Annual rate <span><input name="rate" type="number" min="0" max="100" step="any" value="5" required><b>%</b></span></label><label>Years<input name="years" type="number" min="1" max="100" value="10" required></label><button class="button secondary" type="submit">Calculate</button></form><div class="inline-result" id="compound-result">Enter values to calculate an estimate.</div></section></div>`;
}
function renderReports() {
  return `${pageHeading('REPORTS', 'Research, preserved.', 'Provider-backed company overviews are saved to your private account with source metadata.', '<button class="button secondary" data-page="research">Start research <span>→</span></button>')}<section class="card report-library"><div class="card-head"><div><span class="section-overline">REPORT LIBRARY</span><h3>Saved reports</h3></div><input id="report-filter" class="filter-input" type="search" placeholder="Filter by company or asset" aria-label="Filter reports"></div><div id="report-results">${state.reports.length ? renderReportRows() : emptyState('▤', 'No reports saved', 'Provider-backed research reports will appear here after generation.')}</div></section>`;
}
function renderCommunity() {
  const serviceConfigured = state.services?.ai === 'configured';
  return `${pageHeading('COMMUNITY', 'A place to learn together.', 'Meet Cendria AI and connect with the official Cendria community.', '<a class="button primary" href="' + DISCORD_INVITE + '" target="_blank" rel="noopener noreferrer">Join the Discord <span>↗</span></a>')}<section class="community-hero card"><div class="community-symbol">C</div><div><span class="section-overline">THE CENDRIA COMMUNITY</span><h2>Invest. Research. Grow.</h2><p>Join the official community for product updates, learning and support.</p><a class="button primary" href="${DISCORD_INVITE}" target="_blank" rel="noopener noreferrer">Open official Discord invite <span>↗</span></a></div></section><div class="feature-grid community-grid"><section class="card"><span class="section-overline">CENDRIA AI</span><h3>One assistant, shared service</h3><p class="muted-copy">The existing Discord bot remains the official community assistant. Shared-service configuration does not confirm bot connectivity or website API reachability.</p><span class="status-chip">${serviceConfigured ? 'SERVICE CONFIGURED · UNVERIFIED' : 'SERVICE NOT CONFIGURED'}</span></section><section class="card"><span class="section-overline">ANNOUNCEMENTS</span><h3>Product updates</h3>${state.announcements.length ? `<div class="report-list">${state.announcements.map((item)=>`<article class="report-row"><span class="report-icon">◇</span><span><b>${escapeHtml(item.title)}</b><small>${escapeHtml(item.body)} · ${escapeHtml(new Date(item.createdAt).toLocaleDateString())}</small></span></article>`).join('')}</div>` : emptyState('◇','No announcements yet','Official platform announcements will appear here.') }</section><section class="card"><span class="section-overline">SUPPORT</span><h3>Need a hand?</h3><p class="muted-copy">Visit the official Discord community. Do not share passwords, API keys or financial account credentials in public channels.</p><a class="quiet-button" href="${DISCORD_INVITE}" target="_blank" rel="noopener noreferrer">Visit community →</a></section></div>`;
}
function renderSettings() {
  const discord = state.discordStatus || {};
  const serviceRows = state.services || {};
  return `${pageHeading('SETTINGS', 'Your account and connected services.', 'Manage the account attached to your private workspace and review current service configuration.')}
    <div class="settings-grid"><section class="card"><span class="section-overline">PROFILE &amp; AUTHENTICATION</span><h3>${escapeHtml(state.user?.displayName || 'Account')}</h3><div class="setting-row"><span><b>Email</b><small>${escapeHtml(state.user?.email || '')} · verified</small></span><span class="status-chip">SECURE</span></div><form id="profile-form" class="feedback-form"><label>Display name<input name="displayName" maxlength="60" required value="${escapeHtml(state.user?.displayName || '')}"></label><button class="button secondary" type="submit">Save profile</button></form><form id="password-form" class="feedback-form"><label>Current password<input name="currentPassword" type="password" autocomplete="current-password" required></label><label>New password<input name="newPassword" type="password" minlength="12" maxlength="128" autocomplete="new-password" required></label><button class="button secondary" type="submit">Change password</button></form><div class="setting-row"><span><b>Role</b><small>${escapeHtml(state.user?.role || 'user')}</small></span><button class="quiet-button" data-action="sign-out">Sign out</button></div><form id="delete-account-form" class="inline-form"><input name="confirmEmail" type="email" placeholder="Type account email to delete" required><button class="button danger" type="submit">Delete account</button></form></section><section class="card"><span class="section-overline">DISCORD INTEGRATION</span><h3>Existing Cendria AI bot</h3><p class="muted-copy">Discord Application ID: <code>1574462850796355749</code>. OAuth authorizes identity only; it does not create or replace a bot.</p><div class="setting-row"><span><b>Discord account</b><small>${discord.connection ? `${escapeHtml(discord.connection.username)} · connected ${escapeHtml(new Date(discord.connection.connectedAt).toLocaleString())}` : 'No Discord user linked'}</small></span><span class="status-chip">${discord.connection ? 'CONNECTED' : 'DISCONNECTED'}</span></div><div class="setting-row"><span><b>Existing bot</b><small>${discord.statusUnavailable ? 'Discord status could not be loaded. Refresh to retry.' : 'Bot status is unknown until its real backend reports health'}</small></span><span class="status-chip">${discord.statusUnavailable ? 'UNAVAILABLE' : escapeHtml(discord.botStatus || 'UNKNOWN').toUpperCase()}</span></div>${discord.statusUnavailable ? '<small class="table-note">Discord status is temporarily unavailable; refresh to retry.</small>' : discord.configured ? discord.connection ? '<button class="quiet-button" data-action="disconnect-discord">Disconnect Discord</button>' : '<a class="button secondary" href="/api/discord/connect">Connect Discord</a>' : '<small class="table-note">OAuth server credentials and exact redirect URI are not configured.</small>'}<p><a class="quiet-button" href="${DISCORD_INVITE}" target="_blank" rel="noopener noreferrer">Official Cendria server ↗</a></p></section><section class="card"><span class="section-overline">SERVICE HEALTH</span><h3>Backend connections</h3>${Object.entries(serviceRows).map(([key,value]) => `<div class="setting-row"><span><b>${escapeHtml(key)}</b><small>${escapeHtml(String(value))}</small></span><span class="status-chip">${escapeHtml(String(value)).toUpperCase()}</span></div>`).join('')}</section><section class="card"><span class="section-overline">POLICY</span><h3>Terms of Service</h3><div class="setting-row"><span><b>Accepted version</b><small>${state.policyAccepted ? `Current version ${escapeHtml(state.policy?.version || '')} · recorded to this account` : 'Acceptance is required'}</small></span><button class="quiet-button" data-action="review-terms">Review current terms</button></div><p class="table-note">Material policy updates require renewed acceptance. Qualified legal review is recommended before production use.</p></section><section class="card"><span class="section-overline">NOTIFICATIONS</span><h3>In-app notification preferences</h3><form id="preferences-form" class="feedback-form"><label><input type="checkbox" name="announcements" ${state.preferences.announcements !== false ? 'checked' : ''}> Product announcements</label><label><input type="checkbox" name="security" ${state.preferences.security !== false ? 'checked' : ''}> Security notices</label><label><input type="checkbox" name="portfolio" ${state.preferences.portfolio !== false ? 'checked' : ''}> Portfolio reminders</label><button class="button secondary" type="submit">Save preferences</button></form><p class="table-note">These preferences control in-app notifications; this build does not send email or financial alerts.</p></section><section class="card"><span class="section-overline">OFFICIAL PROJECT TEAM</span><h3>Roles</h3><div class="team-row"><span class="team-avatar">N</span><span><b>noscopejoe</b><small>Founder · Joseph Easthope</small></span><span class="role-chip">FOUNDER</span></div><div class="team-row"><span class="team-avatar blue">T</span><span><b>TrexCubz</b><small>Co-Developer</small></span><span class="role-chip">CO-DEVELOPER</span></div><p class="table-note">Developer permissions are granted only to the server-configured verified account UUIDs.</p></section><section class="card"><span class="section-overline">FEEDBACK</span><h3>Send product feedback</h3><form id="feedback-form" class="feedback-form"><select name="category"><option value="general">General</option><option value="bug">Bug report</option><option value="feature">Feature request</option><option value="support">Support</option></select><textarea name="body" maxlength="4000" required placeholder="Tell the team what would help."></textarea><button class="button secondary" type="submit">Send feedback</button></form></section></div>`;
}
function renderAdmin() {
  return `${pageHeading('DEVELOPER WORKSPACE', 'Operate Cendria responsibly.', 'Actions in this area are authorized by server-side developer roles and recorded in the audit log.', '<span class="status-chip">ROLE: ' + escapeHtml(state.user?.role || 'UNKNOWN').toUpperCase() + '</span>')}<div id="admin-content"><section class="card"><p class="muted-copy">Loading protected system status…</p></section></div>`;
}
async function loadAdminData() {
  const [overview, users, feedback, audit, history, announcements] = await Promise.all(['/api/admin/overview','/api/admin/users','/api/admin/feedback','/api/admin/audit','/api/admin/terms/history','/api/admin/announcements'].map((endpoint) => apiRequest(endpoint)));
  const target = document.querySelector('#admin-content');
  if (!target || state.page !== 'admin') return;
  target.innerHTML = `<div class="metric-grid"><article class="metric-card"><div class="metric-label">ACCOUNTS</div><strong>${overview.counts.users}</strong></article><article class="metric-card"><div class="metric-label">REPORTS</div><strong>${overview.counts.reports}</strong></article><article class="metric-card"><div class="metric-label">FEEDBACK ITEMS</div><strong>${overview.counts.feedback}</strong></article><article class="metric-card"><div class="metric-label">YOUR ROLE</div><strong>${escapeHtml(overview.role)}</strong></article></div><div class="settings-grid"><section class="card"><span class="section-overline">SYSTEM STATUS</span><h3>Configured services</h3>${Object.entries(overview.services).map(([key,value])=>`<div class="setting-row"><b>${escapeHtml(key)}</b><span class="status-chip">${escapeHtml(value).toUpperCase()}</span></div>`).join('')}<p class="table-note">Configured means credentials are present; it does not claim that a third-party service or bot passed a live health test.</p></section><section class="card"><span class="section-overline">OFFICIAL PROJECT TEAM</span><h3>Ownership and developer roles</h3>${overview.team.map((member)=>`<div class="team-row"><span class="team-avatar">${member.username[0]}</span><span><b>${escapeHtml(member.username)}</b><small>${escapeHtml(member.role)}</small></span><span class="role-chip">${escapeHtml(member.role).toUpperCase()}</span></div>`).join('')}<p class="table-note">Actual permissions map to configured verified account UUIDs.</p></section><section class="card admin-wide"><span class="section-overline">USER MANAGEMENT</span><h3>Verified accounts</h3><div class="table-scroll"><table><thead><tr><th>EMAIL</th><th>DISPLAY NAME</th><th>VERIFIED</th><th>ROLE</th><th>STATUS</th><th>ACTION</th></tr></thead><tbody>${users.users.map((account)=>`<tr><td>${escapeHtml(account.email)}</td><td>${escapeHtml(account.displayName)}</td><td>${account.emailVerified?'Yes':'No'}</td><td>${escapeHtml(account.role)}</td><td>${account.disabled?'Disabled':'Active'}</td><td>${account.id===state.user.id?'Current user':state.user.role==='founder'||account.role==='user'?`<button class="remove-button" data-toggle-user="${account.id}" data-disabled="${!account.disabled}">${account.disabled?'Enable':'Disable'}</button>`:'Founder only'}</td></tr>`).join('')}</tbody></table></div></section><section class="card"><span class="section-overline">POLICY MANAGEMENT</span><h3>Publish Terms of Service</h3>${state.user.role==='founder'?`<form id="terms-edit-form" class="feedback-form"><input name="version" required pattern="[0-9]+\\.[0-9]+" placeholder="New version (e.g. 1.1)"><textarea name="body" minlength="500" maxlength="50000" required>${escapeHtml(overview.policy.body)}</textarea><label class="accept-row"><input name="material" type="checkbox" checked><span>Material change — users must accept again</span></label><button class="button secondary" type="submit">Publish policy version</button></form>`:'<p class="muted-copy">Only the Founder can edit and publish policy versions.</p>'}<div class="policy-history">${history.versions.map((version)=>`<div class="setting-row"><b>Version ${escapeHtml(version.version)}</b><small>${version.material?'Material':'Non-material'} · ${escapeHtml(new Date(version.createdAt).toLocaleDateString())}</small></div>`).join('')}</div></section><section class="card"><span class="section-overline">ANNOUNCEMENTS</span><h3>Publish an update</h3><form id="announcement-form" class="feedback-form"><input name="title" maxlength="120" required placeholder="Announcement title"><textarea name="body" maxlength="4000" required placeholder="Share an update with users"></textarea><button class="button secondary" type="submit">Publish and notify</button></form><div class="policy-history">${announcements.announcements.map((item)=>`<div class="setting-row"><b>${escapeHtml(item.title)}</b><small>${escapeHtml(new Date(item.createdAt).toLocaleDateString())}</small></div>`).join('')}</div></section><section class="card admin-wide"><span class="section-overline">USER FEEDBACK</span><h3>Inbox</h3>${feedback.feedback.map((item)=>`<div class="setting-row"><span><b>${escapeHtml(item.category)} · ${escapeHtml(item.email)}</b><small>${escapeHtml(item.body)} · ${escapeHtml(new Date(item.createdAt).toLocaleString())}</small></span></div>`).join('')||'<p class="muted-copy">No feedback submitted.</p>'}</section><section class="card admin-wide"><span class="section-overline">AUDIT</span><h3>Recent administrative actions</h3>${audit.logs.slice(0,30).map((item)=>`<div class="setting-row"><span><b>${escapeHtml(item.action)}</b><small>${escapeHtml(item.actorId||'System')} · ${escapeHtml(item.target||'')} · ${escapeHtml(new Date(item.createdAt).toLocaleString())}</small></span></div>`).join('')||'<p class="muted-copy">No actions recorded.</p>'}</section></div>`;
}
const renderers = { overview: renderOverview, assistant: renderAssistant, markets: renderMarkets, research: renderResearch, portfolio: renderPortfolio, savings: renderSavings, calculators: renderCalculators, reports: renderReports, community: renderCommunity, settings: renderSettings, admin: renderAdmin };
function renderPage() {
  const target = document.querySelector('#page-content');
  if (!target) return;
  target.innerHTML = (renderers[state.page] || renderOverview)();
  document.querySelectorAll('.nav-link').forEach((link) => link.classList.toggle('active', link.dataset.page === state.page));
  const selected = navItems.find(([id]) => id === state.page);
  document.querySelector('#breadcrumb-page').textContent = selected ? selected[1] : 'Overview';
  const sidebar = document.querySelector('#sidebar');
  sidebar.classList.remove('open');
  if (state.page === 'markets') renderWatchlist();
  if (state.page === 'savings') document.querySelector('#savings-form').requestSubmit();
  if (state.page === 'calculators') { document.querySelector('#investment-form').requestSubmit(); document.querySelector('#compound-form').requestSubmit(); }
  if (state.page === 'admin') loadAdminData().catch((error) => toast(error.message));
}
function navigate(page) {
  if (!renderers[page]) return;
  state.page = page;
  history.replaceState(null, '', `#${page}`);
  renderPage();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
async function renderWatchlist() {
  const target = document.querySelector('#watchlist-items');
  if (!target) return;
  target.innerHTML = state.watchlist.map((symbol) => { const quote=state.quoteData[symbol]; const label=quote?`${money(quote.price)} · delayed · ${escapeHtml(quote.provider)} · ${escapeHtml(quote.dataTimestamp)}`:'No quote fetched'; return `<div class="watchlist-row"><b>${escapeHtml(symbol)}</b><span>${label}</span>${state.services?.marketData==='configured'?`<button data-quote-symbol="${escapeHtml(symbol)}">Refresh quote</button>`:''}<button data-remove-symbol="${escapeHtml(symbol)}" aria-label="Remove ${escapeHtml(symbol)}">×</button></div>`; }).join('') || '<p class="table-note">No symbols saved.</p>';
}
function calculateSavings(form) {
  const data = new FormData(form);
  const initial = Number(data.get('initial'));
  const monthly = Number(data.get('monthly'));
  const annual = Number(data.get('rate')) / 100;
  const years = Number(data.get('years'));
  const frequency = Number(data.get('frequency'));
  if ([initial, monthly, annual, years, frequency].some((value) => !Number.isFinite(value) || value < 0) || !years || !frequency) return;
  const months = years * 12;
  const effectiveMonthlyRate = (1 + annual / frequency) ** (frequency / 12) - 1;
  let balance = initial;
  const yearly = [];
  for (let month = 1; month <= months; month += 1) {
    balance = balance * (1 + effectiveMonthlyRate) + monthly;
    if (month % 12 === 0) yearly.push(balance);
  }
  const contributions = initial + monthly * months;
  document.querySelector('#savings-total').textContent = money(balance);
  document.querySelector('#savings-contributions').textContent = money(contributions);
  document.querySelector('#savings-interest').textContent = money(balance - contributions);
  const chart = document.querySelector('#projection-chart');
  chart.innerHTML = yearly.map((amount, index) => `<div title="Year ${index + 1}: ${money(amount)}" style="height:${Math.max(4, amount / Math.max(balance, 1) * 100)}%"><i>${index + 1}</i></div>`).join('');
  const overview = document.querySelector('#overview-savings');
  if (overview) overview.textContent = money(balance);
}
async function onSubmit(event) {
  event.preventDefault();
  const form = event.target;
  let authSubmitButton = null;
  try {
    if (form.id === 'auth-form') {
      if (form.dataset.submitting === 'true') return;
      form.dataset.submitting = 'true';
      authSubmitButton = document.querySelector('#auth-submit');
      authSubmitButton.disabled = true;
      const data = new FormData(form); const mode = form.dataset.mode || 'login';
      const feedback = document.querySelector('#auth-feedback');
      feedback.setAttribute('role', 'status');
      feedback.textContent = mode === 'login' ? 'Signing in securely…' : 'Processing your request…';
      if (mode === 'reset') {
        const result = await apiRequest('/api/auth/reset', { method: 'POST', body: { token: state.resetToken, password: data.get('password') } });
        state.resetToken = ''; history.replaceState(null,'',location.pathname); setAuthMode('login'); showAuthFeedback(result.message, result.developmentMailPreview); return;
      }
      const result = await apiRequest(mode === 'register' ? '/api/auth/register' : '/api/auth/login', { method: 'POST', body: { email: data.get('email'), password: data.get('password'), displayName: data.get('displayName') } });
      if (mode === 'register') { showAuthFeedback(result.message, result.developmentMailPreview); document.querySelector('#resend-verification').hidden = false; return; }
      feedback.textContent = 'Credentials accepted. Loading your session…';
      if (!result.user || !result.csrfToken) throw new Error('Sign-in succeeded but the server did not return the required session data. Restart Cendria and try again.');
      state.csrfToken = result.csrfToken;
      state.user = result.user;
      feedback.textContent = 'Session ready. Checking current terms…';
      state.policy = result.policy || await apiRequest('/api/policy');
      state.policyAccepted = result.accepted;
      if (state.policyAccepted) {
        feedback.textContent = 'Session ready. Loading your account data…';
        await loadAccountData();
      }
      feedback.textContent = 'Sign-in complete.';
      updateAccountUi(); showTerms(); renderPage(); return;
    }
    if (form.id === 'chat-form') {
      const text = document.querySelector('#chat-input').value.trim(); if (!text) return;
      const conversation = state.conversations[state.activeConversation];
      const result = await apiRequest(`/api/conversations/${encodeURIComponent(conversation.id)}/messages`, { method: 'POST', body: { content: text } });
      conversation.messages.push(...[result.userMessage,result.assistantMessage].map((message)=>({id:message.id,role:message.role,text:message.content,time:new Date(message.createdAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})})));
      renderPage();
    } else if (form.id === 'watchlist-form') {
      const symbol = String(new FormData(form).get('symbol')).trim().toUpperCase();
      if (!/^[A-Z0-9.^-]{1,12}$/.test(symbol)) { toast('Enter a valid ticker symbol.'); return; }
      await apiRequest('/api/watchlist', { method: 'POST', body: { symbol } });
      if (!state.watchlist.includes(symbol)) state.watchlist.push(symbol);
      await renderWatchlist(); form.reset();
    } else if (form.id === 'research-form') {
      const query = String(new FormData(form).get('query')).trim();
      const report = await apiRequest('/api/research', { method: 'POST', body: { query } });
      state.reports.unshift(report); toast('Provider-backed research saved with source metadata.'); navigate('reports');
    } else if (form.id === 'holding-form') {
      const data = new FormData(form);
      const holding = { symbol: data.get('symbol').trim().toUpperCase(), name: data.get('name').trim(), quantity: Number(data.get('quantity')), purchasePrice: Number(data.get('purchasePrice')), currentPrice: data.get('currentPrice') === '' ? null : Number(data.get('currentPrice')) };
      const holdingIndex = form.dataset.holdingIndex === '' ? -1 : Number(form.dataset.holdingIndex);
      if (Number.isInteger(holdingIndex) && holdingIndex >= 0 && holdingIndex < state.holdings.length) {
        const existing = state.holdings[holdingIndex]; await apiRequest(`/api/portfolio/${encodeURIComponent(existing.id)}`, { method: 'PUT', body: holding });
        state.holdings[holdingIndex] = { ...existing, ...holding };
      } else {
        const created = await apiRequest('/api/portfolio', { method: 'POST', body: holding }); state.holdings.push({ id: created.id, ...holding });
      }
      closeModal(); renderPage();
    } else if (form.id === 'savings-form') calculateSavings(form);
    else if (form.id === 'investment-form') {
      const data = new FormData(form); const buy = Number(data.get('buy')); const current = Number(data.get('current')); const quantity = Number(data.get('quantity'));
      const change = (current - buy) * quantity; const percentage = buy > 0 ? `${((current - buy) / buy * 100).toFixed(2)}%` : '—';
      document.querySelector('#investment-result').innerHTML = `<b class="${change >= 0 ? 'positive' : 'negative'}">${money(change)} (${percentage})</b><span>Position value ${money(current * quantity)} · excluding fees and taxes</span>`;
    } else if (form.id === 'compound-form') {
      const data = new FormData(form); const principal = Number(data.get('principal')); const rate = Number(data.get('rate')) / 100; const years = Number(data.get('years'));
      const amount = principal * (1 + rate) ** years; document.querySelector('#compound-result').innerHTML = `<b>${money(amount)}</b><span>${money(amount - principal)} estimated growth · annual compounding assumed</span>`;
    } else if (form.id === 'feedback-form') {
      await apiRequest('/api/feedback', { method: 'POST', body: Object.fromEntries(new FormData(form)) }); form.reset(); toast('Feedback submitted securely.');
    } else if (form.id === 'profile-form') {
      const result = await apiRequest('/api/account', { method: 'PATCH', body: { displayName: new FormData(form).get('displayName') } }); state.user.displayName = result.displayName; updateAccountUi(); renderPage(); toast('Profile updated.');
    } else if (form.id === 'password-form') {
      const result = await apiRequest('/api/account', { method: 'PATCH', body: Object.fromEntries(new FormData(form)) }); form.reset(); toast(result.message || 'Password changed; other sessions were signed out.');
    } else if (form.id === 'preferences-form') {
      const data = new FormData(form); const settings = { announcements: data.has('announcements'), security: data.has('security'), portfolio: data.has('portfolio') };
      await apiRequest('/api/account/preferences', { method: 'PUT', body: { settings } }); state.preferences = settings; toast('Notification preferences saved.');
    } else if (form.id === 'delete-account-form') {
      const email = String(new FormData(form).get('confirmEmail')).trim(); if (!window.confirm('Permanently delete your Cendria account and associated server-side data?')) return;
      await apiRequest('/api/account', { method: 'DELETE', body: { confirmEmail: email } }); state.user = null; showAuth(); toast('Account and associated records deleted.');
    } else if (form.id === 'terms-edit-form') {
      const data = new FormData(form); const result = await apiRequest('/api/admin/terms', { method: 'PUT', body: { version: data.get('version'), body: data.get('body'), material: data.has('material') } }); toast(`Terms version ${result.version} published.`); await loadAdminData();
    } else if (form.id === 'announcement-form') {
      await apiRequest('/api/admin/announcements', { method: 'POST', body: Object.fromEntries(new FormData(form)) }); form.reset(); toast('Announcement published and notifications queued.'); await loadAdminData();
    }
  } catch (error) {
    if (form.id === 'auth-form') { const feedback = document.querySelector('#auth-feedback'); feedback.textContent = error.message; feedback.setAttribute('role', 'alert'); if ((form.dataset.mode || 'login') === 'register') document.querySelector('#resend-verification').hidden = false; }
    else toast(error.message);
  } finally {
    if (authSubmitButton) { form.dataset.submitting = 'false'; authSubmitButton.disabled = false; }
  }
}
function openHoldingModal(index = null) {
  const holding = index === null ? {} : state.holdings[index];
  if (index !== null && !holding) return;
  const modal = document.createElement('div'); modal.className = 'modal-backdrop'; modal.id = 'action-modal';
  modal.innerHTML = `<section class="action-modal card" role="dialog" aria-modal="true" aria-labelledby="holding-title"><button class="modal-close" data-action="close-modal" aria-label="Close">×</button><span class="section-overline">PRIVATE PORTFOLIO</span><h2 id="holding-title">${holding.symbol ? 'Edit investment' : 'Add an investment'}</h2><p class="muted-copy">Enter your own figures. Nothing is fetched or traded.</p><form id="holding-form" data-holding-index="${index === null ? '' : index}" class="form-grid"><label>Ticker / asset<input name="symbol" maxlength="12" required placeholder="e.g. AAPL" value="${escapeHtml(holding.symbol || '')}"></label><label>Name (optional)<input name="name" maxlength="60" placeholder="Company or fund" value="${escapeHtml(holding.name || '')}"></label><label>Quantity<input name="quantity" type="number" min="0.000001" step="any" required value="${holding.quantity ?? ''}"></label><label>Purchase price per unit<input name="purchasePrice" type="number" min="0" step="any" required value="${holding.purchasePrice ?? ''}"></label><label class="full-field">Current price per unit (optional)<input name="currentPrice" type="number" min="0" step="any" placeholder="Leave blank to use purchase price" value="${holding.currentPrice ?? ''}"></label><button class="button primary" type="submit">Save holding</button></form></section>`;
  document.body.append(modal);
}
function closeModal() { document.querySelector('#action-modal')?.remove(); }
function openTerms() {
  const modal = document.querySelector('#terms-gate');
  document.querySelector('#terms-checkbox').checked = false;
  document.querySelector('#accept-terms').disabled = true;
  modal.hidden = false;
  document.body.classList.add('locked');
}
function setAuthMode(mode) {
  const form = document.querySelector('#auth-form'); form.dataset.mode = mode;
  document.querySelectorAll('[data-auth-mode]').forEach((tab) => tab.classList.toggle('selected', tab.dataset.authMode === mode));
  document.querySelector('.auth-tabs').hidden = mode === 'reset' || mode === 'verify';
  document.querySelector('#display-name-field').hidden = mode !== 'register';
  document.querySelector('#display-name-field input').required = mode === 'register';
  document.querySelector('#email-field').hidden = mode === 'reset' || mode === 'verify';
  document.querySelector('#email-field input').required = mode !== 'reset' && mode !== 'verify';
  document.querySelector('#password-field').hidden = mode === 'verify';
  document.querySelector('#password-field input').required = mode !== 'verify';
  document.querySelector('#auth-title').textContent = mode === 'register' ? 'Create your account' : mode === 'reset' ? 'Choose a new password' : mode === 'verify' ? 'Verify your email' : 'Sign in to Cendria';
  document.querySelector('#auth-submit').hidden = mode === 'verify';
  document.querySelector('#auth-submit').innerHTML = `${mode === 'register' ? 'Create account' : mode === 'reset' ? 'Update password' : 'Sign in'} <span>→</span>`;
  document.querySelector('#forgot-password').hidden = mode !== 'login';
  document.querySelector('#resend-verification').hidden = mode !== 'register';
  document.querySelector('#confirm-verification').hidden = mode !== 'verify';
  document.querySelector('#auth-feedback').textContent = '';
}
function onClick(event) {
  const page = event.target.closest('[data-page]');
  if (page) { event.preventDefault(); navigate(page.dataset.page); return; }
  const authTab = event.target.closest('[data-auth-mode]');
  if (authTab) { setAuthMode(authTab.dataset.authMode); return; }
  if (event.target.closest('#menu-toggle')) { document.querySelector('#sidebar').classList.toggle('open'); return; }
  const action = event.target.closest('[data-action]')?.dataset.action;
  if (action === 'open-holding') openHoldingModal();
  else if (action === 'close-modal') closeModal();
  else if (action === 'review-terms') showTerms();
  else if (action === 'decline-terms') { apiRequest('/api/auth/logout', { method: 'POST' }).catch((error) => toast(error.message)).finally(showAuth); }
  else if (action === 'sign-out') { apiRequest('/api/auth/logout', { method: 'POST' }).catch((error) => toast(error.message)).finally(showAuth); }
  else if (action === 'disconnect-discord') { apiRequest('/api/discord/disconnect', { method: 'POST' }).then(async () => { state.discordStatus = await apiRequest('/api/discord/status'); renderPage(); }).catch((error) => toast(error.message)); }
  else if (action === 'new-conversation') { apiRequest('/api/conversations', { method: 'POST', body: { title: 'New conversation' } }).then((conversation) => { state.conversations.unshift({ ...conversation, messages: [] }); state.activeConversation = 0; renderPage(); }).catch((error) => toast(error.message)); }
  else if (action === 'notifications') { apiRequest('/api/notifications').then((result) => toast(result.notifications.length ? result.notifications.map((item)=>item.title).join(' · ') : 'You have no notifications.')).catch((error) => toast(error.message)); }
  else if (action === 'print-report') window.print();
  const conversation = event.target.closest('[data-conversation]');
  if (conversation) { const index = Number(conversation.dataset.conversation); loadConversation(index).then(() => { state.activeConversation = index; renderPage(); }).catch((error) => toast(error.message)); }
  const suggestion = event.target.closest('[data-suggestion]');
  if (suggestion) { const input = document.querySelector('#chat-input'); input.value = suggestion.dataset.suggestion; input.focus(); }
  const editHolding = event.target.closest('[data-edit-holding]');
  if (editHolding) { openHoldingModal(Number(editHolding.dataset.editHolding)); return; }
  const removeHolding = event.target.closest('[data-remove-holding]');
  if (removeHolding) { const index = Number(removeHolding.dataset.removeHolding); const holding = state.holdings[index]; if (holding) apiRequest(`/api/portfolio/${encodeURIComponent(holding.id)}`, { method: 'DELETE' }).then(() => { state.holdings.splice(index, 1); renderPage(); }).catch((error) => toast(error.message)); }
  const quoteButton = event.target.closest('[data-quote-symbol]');
  if (quoteButton) { const symbol=quoteButton.dataset.quoteSymbol; quoteButton.disabled=true; apiRequest(`/api/markets/quote?symbol=${encodeURIComponent(symbol)}`).then((quote)=>{state.quoteData[symbol]=quote;return renderWatchlist();}).catch((error)=>toast(error.message)).finally(()=>{if(quoteButton.isConnected)quoteButton.disabled=false;}); }
  const removeSymbol = event.target.closest('[data-remove-symbol]');
  if (removeSymbol) { apiRequest(`/api/watchlist/${encodeURIComponent(removeSymbol.dataset.removeSymbol)}`, { method: 'DELETE' }).then(() => { state.watchlist = state.watchlist.filter((symbol) => symbol !== removeSymbol.dataset.removeSymbol); delete state.quoteData[removeSymbol.dataset.removeSymbol]; renderWatchlist(); }).catch((error) => toast(error.message)); }
  const toggleUser = event.target.closest('[data-toggle-user]');
  if (toggleUser) { apiRequest(`/api/admin/users/${encodeURIComponent(toggleUser.dataset.toggleUser)}`, { method: 'PATCH', body: { disabled: toggleUser.dataset.disabled === 'true' } }).then(() => loadAdminData()).catch((error) => toast(error.message)); }
  const report = event.target.closest('[data-report]');
  if (report) openReport(Number(report.dataset.report));
}

const initialHash = location.hash.slice(1);
if (renderers[initialHash]) state.page = initialHash;
renderShell();
document.querySelector('#auth-form').dataset.mode = 'login';
document.addEventListener('click', onClick);
document.addEventListener('submit', onSubmit);
document.querySelector('#accept-terms').addEventListener('click', acceptTerms);
document.querySelector('#terms-checkbox').addEventListener('change', (event) => { document.querySelector('#accept-terms').disabled = !event.target.checked; });
document.querySelector('#confirm-verification').addEventListener('click', async () => {
  try { const result = await apiRequest('/api/auth/verify', { method: 'POST', body: { token: state.verificationToken } }); state.verificationToken = ''; history.replaceState(null,'',location.pathname); setAuthMode('login'); document.querySelector('#auth-feedback').textContent = result.message; }
  catch (error) { document.querySelector('#auth-feedback').textContent = error.message; }
});
document.querySelector('#forgot-password').addEventListener('click', async () => {
  const email = document.querySelector('#auth-form').elements.email.value.trim();
  if (!email) { document.querySelector('#auth-feedback').textContent = 'Enter your email address first.'; return; }
  try { const result = await apiRequest('/api/auth/forgot', { method: 'POST', body: { email } }); showAuthFeedback(result.message, result.developmentMailPreview); }
  catch (error) { document.querySelector('#auth-feedback').textContent = error.message; }
});
document.querySelector('#resend-verification').addEventListener('click', async () => {
  const email = document.querySelector('#auth-form').elements.email.value.trim();
  if (!email) { document.querySelector('#auth-feedback').textContent = 'Enter your email address first.'; return; }
  try { const result = await apiRequest('/api/auth/resend-verification', { method: 'POST', body: { email } }); showAuthFeedback(result.message, result.developmentMailPreview); }
  catch (error) { document.querySelector('#auth-feedback').textContent = error.message; }
});
document.addEventListener('input', (event) => {
  if (event.target.id === 'report-filter') {
    const filter = event.target.value.toLowerCase();
    const matching = state.reports.map((report,index) => ({...report,index})).filter((report) => report.title.toLowerCase().includes(filter));
    const target = document.querySelector('#report-results');
    target.innerHTML = matching.length ? `<div class="report-list">${matching.reverse().map((report) => `<button class="report-row" data-report="${report.index}"><span class="report-icon">▤</span><span><b>${escapeHtml(report.title)}</b><small>Saved ${escapeHtml(new Date(report.createdAt).toLocaleDateString())} · ${escapeHtml(report.status)}</small></span><span>→</span></button>`).join('')}</div>` : emptyState('⌕','No matching report','Try another search.');
  }
});
document.querySelector('#global-search').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  const query = event.currentTarget.value.trim().toLowerCase();
  const match = navItems.find(([id,label]) => id !== 'admin' && label.toLowerCase().includes(query));
  if (match) navigate(match[0]);
  else if (query) toast('No matching Cendria section.');
});
document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); document.querySelector('#global-search').focus(); }
});
const authFragment = new URLSearchParams(location.hash.slice(1));
if (authFragment.has('reset')) { state.resetToken = authFragment.get('reset'); setAuthMode('reset'); }
else if (authFragment.has('verify')) { state.verificationToken = authFragment.get('verify'); setAuthMode('verify'); }
boot();
