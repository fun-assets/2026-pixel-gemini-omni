// 展場模式：啟動 Netlify、Vite 與全螢幕 Chrome，並在每天固定時間全部重開。
// 用法：npm run kiosk。離開：在 Chrome 按 Cmd+Q，再到終端機按 Ctrl+C。
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, lstatSync, mkdirSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 每天重開的時間，24 小時制 HH:MM */
const RESTART_AT = process.env.KIOSK_RESTART_AT || '04:00';
/** 測試用：每幾分鐘重開一次，設定後不看 RESTART_AT */
const RESTART_EVERY = Number(process.env.KIOSK_RESTART_EVERY) || 0;
/** 電腦睡眠而錯過時間時，超過幾分鐘就等隔天，避免在營業時間重開 */
const RESTART_WINDOW_MINUTES = 60;

const API_PORT = Number(process.env.KIOSK_API_PORT || 8888);
const WEB_PORT = Number(process.env.KIOSK_WEB_PORT || 5173);
const PROFILE =
  process.env.KIOSK_PROFILE || resolve(homedir(), 'Library/Application Support/pixel-omni-kiosk');
const PAGE_URL = `https://localhost:${WEB_PORT}/?kiosk=1`;

const CHROME_APP = '/Applications/Google Chrome.app';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LOG_FILE = resolve(ROOT, 'logs/kiosk.log');

const READY_TIMEOUT = 120_000;
const STOP_TIMEOUT = 10_000;
const RETRY_DELAY = 5_000;

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

mkdirSync(dirname(LOG_FILE), { recursive: true });
const log = (message) => {
  const line = `[${new Date().toLocaleString('zh-TW', { hour12: false })}] ${message}`;
  console.log(`\n🖥️  ${line}\n`);
  appendFileSync(LOG_FILE, `${line}\n`);
};

const waitUntil = async (check, timeout) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await wait(300);
  }
  return false;
};

const isPortOpen = (port) =>
  new Promise((done) => {
    const socket = net.connect({ port, host: 'localhost' });
    socket.once('connect', () => {
      socket.destroy();
      done(true);
    });
    socket.once('error', () => done(false));
  });

const isResponding = (protocol, port) =>
  new Promise((done) => {
    const client = protocol === 'https' ? https : http;
    // 只檢查本機服務是否就緒；mkcert 的憑證不在 Node 的信任清單
    const request = client.get(
      { host: 'localhost', port, path: '/', rejectUnauthorized: false, timeout: 5000 },
      (response) => {
        response.resume();
        done(true);
      },
    );
    request.on('timeout', () => request.destroy());
    request.on('error', () => done(false));
  });

// ---------- Netlify 與 Vite ----------

const services = [
  {
    name: 'Netlify',
    protocol: 'http',
    port: API_PORT,
    command: 'npx',
    args: ['netlify', 'dev', '--dir=dist', '--no-open', `--port=${API_PORT}`],
  },
  {
    name: 'Vite',
    protocol: 'https',
    port: WEB_PORT,
    command: 'npx',
    args: ['vite', '--host', `--port=${WEB_PORT}`, '--strictPort'],
  },
];

const signalGroup = (pid, signal) => {
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    return false;
  }
};

const stopService = async (service) => {
  const { child } = service;
  service.child = undefined;
  if (!child?.pid) return;
  signalGroup(child.pid, 'SIGTERM');
  const isGone = await waitUntil(() => !signalGroup(child.pid, 0), STOP_TIMEOUT);
  if (!isGone) signalGroup(child.pid, 'SIGKILL');
  await waitUntil(async () => !(await isPortOpen(service.port)), STOP_TIMEOUT);
};

/** 一直重試到服務就緒；途中開始關閉就放棄 */
const startService = async (service) => {
  while (!isStopping) {
    // detached 讓 npx 底下的程序同屬一個 process group，關閉時才不會留下孤兒
    const child = spawn(service.command, service.args, {
      cwd: ROOT,
      detached: true,
      stdio: ['ignore', 'inherit', 'inherit'],
      env: { ...process.env, KIOSK: '1', KIOSK_API_PORT: String(API_PORT) },
    });
    service.child = child;
    let hasExited = false;
    const onGone = () => {
      hasExited = true;
    };
    child.once('error', onGone);
    child.once('exit', onGone);

    await waitUntil(
      async () => hasExited || isStopping || (await isResponding(service.protocol, service.port)),
      READY_TIMEOUT,
    );
    if (isStopping) return;
    if (!hasExited && (await isResponding(service.protocol, service.port))) {
      log(`${service.name} 就緒`);
      return;
    }
    log(`${service.name} 啟動失敗，${RETRY_DELAY / 1000} 秒後重試`);
    await stopService(service);
    await wait(RETRY_DELAY);
  }
};

// ---------- Chrome ----------

/** 只比對展場專用設定檔的主程序，不會碰到平常用的 Chrome */
const getChromePids = () => {
  try {
    const output = execFileSync('ps', ['-Axo', 'pid=,command='], {
      encoding: 'utf8',
      maxBuffer: 1024 * 1024 * 32,
    });
    return output
      .split('\n')
      .filter(
        (line) =>
          line.includes(`${CHROME_APP}/Contents/MacOS/Google Chrome --`) &&
          line.includes(`--user-data-dir=${PROFILE} `),
      )
      .map((line) => Number.parseInt(line, 10));
  } catch (error) {
    log(`無法讀取程序清單：${error.message}`);
    return [];
  }
};

const signalChrome = (signal) => {
  getChromePids().forEach((pid) => {
    try {
      process.kill(pid, signal);
    } catch {
      // 已經結束
    }
  });
};

const stopChrome = async () => {
  signalChrome('SIGTERM');
  const isGone = await waitUntil(() => getChromePids().length === 0, STOP_TIMEOUT);
  if (!isGone) {
    signalChrome('SIGKILL');
    await waitUntil(() => getChromePids().length === 0, STOP_TIMEOUT);
  }
};

/** 正常離開（Cmd+Q）時 Chrome 會刪掉設定檔的鎖，當掉或被強制結束則會留下 */
const isChromeQuitByUser = () => {
  if (!isChromeOpened) return false;
  try {
    // 鎖是指向不存在路徑的 symlink，不能用 existsSync
    lstatSync(resolve(PROFILE, 'SingletonLock'));
    return false;
  } catch {
    return true;
  }
};

const startChrome = async () => {
  // 用 open 啟動，相機權限才會算在 Chrome 而不是終端機
  try {
    execFileSync('open', [
      '-na',
      CHROME_APP,
      '--args',
      `--user-data-dir=${PROFILE}`,
      '--kiosk',
      '--autoplay-policy=no-user-gesture-required',
      '--no-first-run',
      '--no-default-browser-check',
      '--hide-crash-restore-bubble',
      PAGE_URL,
    ]);
  } catch (error) {
    log(`無法開啟 Chrome：${error.message}`);
  }
  isChromeOpened = await waitUntil(() => getChromePids().length > 0, 15_000);
  log(isChromeOpened ? 'Chrome 已開啟' : 'Chrome 沒有開啟，稍後重試');
};

// ---------- 主流程 ----------

let isStopping = false;
/** 上次有沒有成功開啟，沒開成功時不可當成人員關閉 */
let isChromeOpened = false;
/** 使用者按 Cmd+Q 離開後不再自動開啟，直到下次定時重開 */
let isChromePaused = false;

const startAll = async () => {
  await Promise.all(services.map(startService));
  if (isStopping) return;
  isChromePaused = false;
  await startChrome();
};

const stopAll = async () => {
  await stopChrome();
  await Promise.all(services.map(stopService));
};

const getNextRestart = () => {
  if (RESTART_EVERY > 0) return new Date(Date.now() + RESTART_EVERY * 60_000);
  const [hour, minute] = RESTART_AT.split(':').map(Number);
  const next = new Date();
  next.setHours(hour, minute, 0, 0);
  if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1);
  return next;
};

const shutdown = async () => {
  if (isStopping) return;
  isStopping = true;
  log('結束展場模式');
  await stopAll();
  process.exit(0);
};

const checkHealth = async () => {
  for (const service of services) {
    const { child } = service;
    if (child && (child.exitCode !== null || child.signalCode !== null)) {
      log(`${service.name} 意外結束，重新啟動`);
      await stopService(service);
      await startService(service);
    }
  }
  if (isStopping || isChromePaused || getChromePids().length > 0) return;
  if (isChromeQuitByUser()) {
    isChromePaused = true;
    log('Chrome 已由人員關閉，下次定時重開才會再開啟');
    return;
  }
  log('Chrome 意外結束，重新開啟');
  await startChrome();
};

const main = async () => {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(RESTART_AT)) {
    throw new Error(`重開時間格式錯誤：${RESTART_AT}，請用 HH:MM`);
  }
  for (const { name, port } of services) {
    if (await isPortOpen(port)) {
      throw new Error(`${name} 的 port ${port} 已被使用，請先關閉其他 serve 或展場模式`);
    }
  }

  ['SIGINT', 'SIGTERM', 'SIGHUP'].forEach((signal) => process.on(signal, shutdown));
  // 展場模式執行期間不讓電腦與螢幕自動睡眠
  spawn('caffeinate', ['-dims', '-w', String(process.pid)], { stdio: 'ignore' });

  await stopChrome();
  await startAll();

  let nextRestart = getNextRestart();
  log(`下次重開：${nextRestart.toLocaleString('zh-TW', { hour12: false })}`);

  while (!isStopping) {
    await wait(5000);
    if (isStopping) break;
    const lateMinutes = (Date.now() - nextRestart.getTime()) / 60_000;
    if (lateMinutes < 0) {
      await checkHealth();
      continue;
    }
    if (lateMinutes <= RESTART_WINDOW_MINUTES) {
      log('開始定時重開');
      await stopAll();
      await startAll();
    } else {
      log('錯過重開時間，等下一次');
    }
    nextRestart = getNextRestart();
    log(`下次重開：${nextRestart.toLocaleString('zh-TW', { hour12: false })}`);
  }
};

main().catch(async (error) => {
  log(`展場模式停止：${error.message}`);
  if (services.some(({ child }) => child)) await stopAll();
  process.exit(1);
});
