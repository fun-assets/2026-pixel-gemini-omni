// Windows 展場專用，由 pixel-omni-start.bat 執行：
// 啟動服務 → 開全螢幕 Chrome → 每天定時全部重開；服務或 Chrome 當掉也會自動重開。
import { execFileSync, execSync, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, openSync, closeSync, readFileSync } from 'node:fs';
import net from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 每天重開的時間，24 小時制 HH:MM；當天已因螢幕打開而重開過就略過 */
const RESTART_AT = process.env.KIOSK_RESTART_AT || '11:00';
/** 測試用：每幾分鐘重開一次，設定後不看 RESTART_AT */
const RESTART_EVERY = Number(process.env.KIOSK_RESTART_EVERY) || 0;
/** 電腦睡眠而錯過時間時，超過幾分鐘就等隔天，避免在營業時間重開 */
const RESTART_WINDOW_MINUTES = 60;
/** Chrome 要開在第幾個螢幕，編號見啟動時的紀錄；0 為自動：先找唯一的直式螢幕，再找非主要螢幕 */
const SCREEN = Number(process.env.KIOSK_SCREEN) || 0;
/** 每隔多久檢查一次螢幕有沒有打開或關閉 */
const SCREEN_CHECK_INTERVAL = 30_000;

const PORTS = [8888, 5173];
/** 只用來避免重複執行，沒有提供服務 */
const LOCK_PORT = 47653;
const READY_TIMEOUT = 180_000;
const CHECK_INTERVAL = 10_000;
/** 連續幾次連不上才當作服務當掉 */
const MAX_FAILURES = 3;
/** 生成影片最久要 218 秒，netlify-cli 的逾時至少要這麼長 */
const MIN_FUNCTION_TIMEOUT = 280;

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LOG_FOLDER = join(ROOT, 'logs');

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

mkdirSync(LOG_FOLDER, { recursive: true });
const log = (message) => {
  const line = `[${new Date().toLocaleString('zh-TW', { hour12: false })}] ${message}`;
  console.log(line);
  appendFileSync(join(LOG_FOLDER, 'kiosk.log'), `${line}\n`);
};

const isPortOpen = (port) =>
  new Promise((done) => {
    const socket = net.connect({ port, host: 'localhost', timeout: 3000 });
    const finish = (isOpen) => {
      socket.destroy();
      done(isOpen);
    };
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });

const isServing = async () => (await Promise.all(PORTS.map(isPortOpen))).every(Boolean);

// ---------- Windows 指令 ----------

/** 用 EncodedCommand 傳遞，避免引號與中文在命令列被改寫 */
const toPowerShellArgs = (script) => [
  '-NoProfile',
  '-NonInteractive',
  '-EncodedCommand',
  Buffer.from(`$ProgressPreference = 'SilentlyContinue'\n${script}`, 'utf16le').toString('base64'),
];

const powerShell = (script) =>
  execFileSync('powershell.exe', toPowerShellArgs(script), {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60_000,
  });

/** 展場 Chrome 的主程序；設定檔名稱與 pixel-omni-chrome.bat 一致，不會碰到一般的 Chrome */
const FIND_CHROME = `
$chrome = @(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object {
  $_.CommandLine -and $_.CommandLine.Contains('pixel-omni-kiosk') -and -not $_.CommandLine.Contains('--type=')
} | ForEach-Object { $_.ProcessId })
`;

const getChromePid = () => Number.parseInt(powerShell(`${FIND_CHROME}\n$chrome`), 10) || undefined;

/** 先正常關閉，讓相機選擇來得及存檔；10 秒後還在才強制結束 */
const stopChrome = () =>
  powerShell(`${FIND_CHROME}
if ($chrome.Count -gt 0) {
  $chrome | ForEach-Object { taskkill /PID $_ | Out-Null }
  Wait-Process -Id $chrome -Timeout 10 -ErrorAction SilentlyContinue
  Stop-Process -Id $chrome -Force -ErrorAction SilentlyContinue
}
exit 0`);

/** 清掉占用 port 的 node，包含上次沒關乾淨的；3999 是 Netlify 內部使用 */
const freePorts = () =>
  powerShell(`
Get-NetTCPConnection -State Listen -LocalPort ${[...PORTS, 3999].join(',')} -ErrorAction SilentlyContinue |
  Select-Object -ExpandProperty OwningProcess -Unique |
  ForEach-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue } |
  Where-Object { $_.Name -eq 'node' } |
  Stop-Process -Force -ErrorAction SilentlyContinue
exit 0`);

const getScreens = () =>
  powerShell(`
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Screen]::AllScreens | ForEach-Object {
  '{0},{1},{2},{3},{4}' -f $_.Bounds.X, $_.Bounds.Y, $_.Bounds.Width, $_.Bounds.Height, [int]$_.Primary
}`)
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [x, y, width, height, primary] = line.split(',').map(Number);
      return { x, y, width, height, isPrimary: primary === 1 };
    });

const pickScreen = (screens) => {
  if (SCREEN > 0 && screens[SCREEN - 1]) return screens[SCREEN - 1];
  const portraits = screens.filter(({ width, height }) => height > width);
  if (portraits.length === 1) return portraits[0];
  return screens.find(({ isPrimary }) => !isPrimary) ?? screens[0];
};

/** 執行期間不讓電腦與螢幕睡眠；旗標為 CONTINUOUS + SYSTEM_REQUIRED + DISPLAY_REQUIRED */
const keepAwake = () => {
  const script = `
$ErrorActionPreference = 'Stop'
$signature = '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'
$power = Add-Type -MemberDefinition $signature -Name Power -Namespace Kiosk -PassThru
if ($power::SetThreadExecutionState([uint32]2147483651) -eq 0) { exit 1 }
Wait-Process -Id ${process.pid}`;
  const onFail = () => log('⚠️ 無法防止自動睡眠，請到 Windows 設定把睡眠改成「永不」');
  spawn('powershell.exe', toPowerShellArgs(script), { stdio: 'ignore', windowsHide: true })
    .once('error', onFail)
    .once('exit', onFail);
};

// ---------- 服務與 Chrome ----------

let serve;
let chromePid;
/** 上次看到幾個螢幕，用來判斷螢幕打開或關閉 */
let screenCount = 0;
let lastScreenCheck = 0;

const attempt = (name, action) => {
  try {
    return action();
  } catch (error) {
    log(`⚠️ ${name}失敗：${error.message}`);
    return undefined;
  }
};

const stopServe = () => {
  if (serve?.pid && serve.exitCode === null) {
    try {
      execFileSync('taskkill', ['/PID', String(serve.pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {
      // 已經結束
    }
  }
  serve = undefined;
  attempt('清除舊的服務', freePorts);
};

const startServe = async () => {
  // 輸出寫進檔案：在 Windows 視窗點一下會暫停輸出，服務會跟著卡住
  const output = openSync(join(LOG_FOLDER, 'serve.log'), 'w');
  serve = spawn('npm run serve', { cwd: ROOT, shell: true, stdio: ['ignore', output, output] });
  serve.once('error', () => {});
  closeSync(output);

  const deadline = Date.now() + READY_TIMEOUT;
  while (Date.now() < deadline && serve.exitCode === null) {
    if (await isServing()) return true;
    await wait(1000);
  }
  return false;
};

/** 把視窗放在目標螢幕正中央，--kiosk 就會在那個螢幕全螢幕 */
const getScreenArgs = () => {
  const screens = attempt('偵測螢幕', getScreens) ?? [];
  lastScreenCheck = Date.now();
  if (screens.length === 0) return '';
  screenCount = screens.length;

  const target = pickScreen(screens);
  screens.forEach((screen, index) => {
    const { x, y, width, height, isPrimary } = screen;
    log(
      `螢幕 ${index + 1}：${width}×${height}，位置 ${x},${y}${isPrimary ? '，主要' : ''}${screen === target ? ' ← Chrome 開在這裡' : ''}`,
    );
  });
  if (screenCount < 2) log('⚠️ 只找到一個螢幕，另一個打開後會自動重開過去');

  const size = 500;
  const left = Math.round(target.x + (target.width - size) / 2);
  const top = Math.round(target.y + (target.height - size) / 2);
  return `--window-position=${left},${top} --window-size=${size},${size}`;
};

const openChrome = async () => {
  const launcher = join(ROOT, 'pixel-omni-chrome.bat');
  spawn(`"${launcher}"`, {
    shell: true,
    stdio: 'ignore',
    env: { ...process.env, KIOSK_CHROME_ARGS: getScreenArgs() },
  }).once('error', () => {});
  chromePid = undefined;
  for (let i = 0; i < 10 && !chromePid; i += 1) {
    await wait(1000);
    chromePid = attempt('查詢 Chrome', getChromePid);
  }
  log(chromePid ? '✅ Chrome 已開啟' : '⚠️ Chrome 沒有開啟，請確認已安裝；稍後會重試');
};

const isChromeRunning = () => {
  try {
    process.kill(chromePid, 0);
    return true;
  } catch {
    // Chrome 更新後會自己換一個程序，所以再查一次
    chromePid = attempt('查詢 Chrome', getChromePid);
    return Boolean(chromePid);
  }
};

/**
 * 回傳螢幕是否剛打開。有些螢幕關掉後 Windows 仍當作接著，這時偵測不到，靠每天定時重開補上。
 */
const isScreenTurnedOn = () => {
  if (Date.now() - lastScreenCheck < SCREEN_CHECK_INTERVAL) return false;
  lastScreenCheck = Date.now();
  const count = attempt('偵測螢幕', getScreens)?.length;
  if (!count || count === screenCount) return false;
  const isTurnedOn = count > screenCount;
  log(`螢幕${isTurnedOn ? '打開' : '關閉'}：${screenCount} 個 → ${count} 個`);
  screenCount = count;
  return isTurnedOn;
};

const restartAll = async () => {
  attempt('關閉 Chrome', stopChrome);
  for (;;) {
    stopServe();
    log('服務啟動中…');
    if (await startServe()) break;
    log('⚠️ 服務啟動失敗，10 秒後重試，原因見 logs/serve.log');
    await wait(10_000);
  }
  log('✅ 服務已就緒');
  await openChrome();
};

// ---------- 啟動前檢查 ----------

const checkSetup = () => {
  const missing = ['node_modules', '.env.local', 'src/pages/.env.local'].filter(
    (file) => !existsSync(join(ROOT, file)),
  );
  if (missing.length > 0) {
    throw new Error(`缺少 ${missing.join('、')}，請先補上（node_modules 用 npm install 產生）`);
  }

  if (!existsSync(join(ROOT, 'omni-api-504311-7d2c13fc6bde.json'))) {
    log('⚠️ 專案裡沒有 omni-api-504311-7d2c13fc6bde.json，沒有它可能無法生成影片');
  }
  try {
    const globalRoot = execSync('npm root -g', { encoding: 'utf8' }).trim();
    const source = readFileSync(join(globalRoot, 'netlify-cli/dist/utils/dev.js'), 'utf8');
    const timeout = Number(source.match(/SYNCHRONOUS_FUNCTION_TIMEOUT = (\d+)/)?.[1]);
    if (!(timeout >= MIN_FUNCTION_TIMEOUT)) {
      log(`⚠️ netlify-cli 的逾時是 ${timeout} 秒，要改成 280，否則影片會生成失敗（見 AGENTS.md）`);
    }
  } catch {
    log('⚠️ 找不到 netlify-cli，請執行 npm install -g netlify-cli，並修改逾時（見 AGENTS.md）');
  }
};

/** 重複執行會互相關掉對方的服務 */
const lock = () =>
  new Promise((done, fail) => {
    net
      .createServer()
      .once('error', () => fail(new Error('已經在執行了，不用再開一次')))
      .listen(LOCK_PORT, '127.0.0.1', done);
  });

const getNextRestart = () => {
  if (RESTART_EVERY > 0) return new Date(Date.now() + RESTART_EVERY * 60_000);
  const [hour, minute] = RESTART_AT.split(':').map(Number);
  const next = new Date();
  next.setHours(hour, minute, 0, 0);
  if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1);
  return next;
};

const main = async () => {
  if (process.platform !== 'win32') throw new Error('只能在 Windows 執行，Mac 請用 npm run kiosk');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(RESTART_AT)) {
    throw new Error(`重開時間格式錯誤：${RESTART_AT}，請用 HH:MM`);
  }
  await lock();
  checkSetup();
  keepAwake();
  await restartAll();

  let nextRestart = getNextRestart();
  let failures = 0;
  let screenRestartDate;
  log(
    `完成，${RESTART_EVERY > 0 ? `每 ${RESTART_EVERY} 分鐘` : `每天 ${RESTART_AT}`} 自動重開。請不要關閉這個視窗`,
  );

  for (;;) {
    await wait(CHECK_INTERVAL);

    const lateMinutes = (Date.now() - nextRestart.getTime()) / 60_000;
    if (lateMinutes >= 0) {
      nextRestart = getNextRestart();
      if (RESTART_EVERY === 0 && screenRestartDate === new Date().toDateString()) {
        log('今天螢幕打開時已重開過，略過定時重開');
      } else if (lateMinutes <= RESTART_WINDOW_MINUTES) {
        log('定時重開');
        await restartAll();
        failures = 0;
        continue;
      }
    }

    if (isScreenTurnedOn()) {
      log('螢幕打開，全部重開');
      await restartAll();
      screenRestartDate = new Date().toDateString();
      failures = 0;
      continue;
    }

    failures = (await isServing()) ? 0 : failures + 1;
    if (failures >= MAX_FAILURES) {
      log('⚠️ 服務沒有回應，全部重開');
      await restartAll();
      failures = 0;
    } else if (!isChromeRunning()) {
      log('⚠️ Chrome 已關閉，重新開啟');
      await openChrome();
    }
  }
};

main().catch((error) => {
  log(`❌ ${error.message}`);
  process.exit(1);
});
