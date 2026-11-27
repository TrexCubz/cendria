'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');

const root = __dirname;
const envFile = path.join(root, '.env');
if (require('node:fs').existsSync(envFile)) process.loadEnvFile(envFile);

const port = Number(process.env.PORT) || 3000;
const appUrl = `http://127.0.0.1:${port}`;
const children = new Map();
let stopping = false;

function stopChildren(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children.values()) {
    if (child.exitCode === null && !child.killed) child.kill();
  }
  process.exitCode = exitCode;
}

function start(name, script) {
  const child = spawn(process.execPath, [path.join(root, script)], {
    cwd: root,
    env: process.env,
    stdio: 'inherit',
    windowsHide: true
  });
  children.set(name, child);
  child.once('error', (error) => {
    console.error(`${name} could not start: ${error.message}`);
    stopChildren(1);
  });
  child.once('exit', (code, signal) => {
    children.delete(name);
    if (!stopping) {
      console.error(`${name} stopped${signal ? ` (${signal})` : ` with exit code ${code}`}.`);
      stopChildren(code || 1);
    }
  });
  return child;
}

async function waitForBackend(child) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('The Cendria backend exited before becoming ready.');
    try {
      const response = await fetch(`${appUrl}/api/health`, { signal: AbortSignal.timeout(1500) });
      if (response.ok) {
        const health = await response.json();
        if (health.status === 'ok') return;
        throw new Error('The health endpoint responded, but Cendria did not report a healthy status.');
      }
    } catch (error) {
      if (error.message.includes('health endpoint')) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`Cendria did not become ready at ${appUrl} within 15 seconds.`);
}

function openApp() {
  if (process.platform === 'win32') {
    const browser = spawn('cmd.exe', ['/c', 'start', '', appUrl], { stdio: 'ignore', windowsHide: true });
    browser.once('error', (error) => console.warn(`Could not open a browser automatically: ${error.message}`));
    return;
  }
  const command = process.platform === 'darwin' ? 'open' : 'xdg-open';
  const browser = spawn(command, [appUrl], { stdio: 'ignore', detached: true });
  browser.once('error', (error) => console.warn(`Could not open a browser automatically: ${error.message}`));
  browser.unref();
}

async function main() {
  console.log(`Starting Cendria at ${appUrl}...`);
  const backend = start('Cendria backend', 'server.js');
  await waitForBackend(backend);
  console.log(`Cendria is ready: ${appUrl}`);
  start('Cendria Discord bot', 'discord-bot.js');
  openApp();
  console.log('Both services are running. Press Ctrl+C to stop them.');
}

for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => stopChildren(0));
main().catch((error) => {
  console.error(error.message);
  stopChildren(1);
});
