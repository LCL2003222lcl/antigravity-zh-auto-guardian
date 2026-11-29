'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { readAsarPackageVersion } = require('./asar-version');
const { isLocalizedAsar } = require('./auto-restore');

const BASE_DIR = __dirname;
const LOG_FILE = path.join(BASE_DIR, 'apply-restart.log');
const STATE_CACHE_FILE = path.join(BASE_DIR, '.last-checked-asar.json');

function resolveDefaultAppDir() {
  if (process.platform === 'win32') {
    return path.join(
      process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
      'Programs',
      'antigravity'
    );
  }
  if (process.platform === 'darwin') {
    return '/Applications/Antigravity.app';
  }
  return '/opt/Antigravity';
}

function resolveResourcesDir(appDir) {
  if (process.platform === 'darwin') {
    return path.join(appDir, 'Contents', 'Resources');
  }
  const lower = path.join(appDir, 'resources');
  if (fs.existsSync(path.join(lower, 'app.asar'))) return lower;
  const upper = path.join(appDir, 'Resources');
  if (fs.existsSync(path.join(upper, 'app.asar'))) return upper;
  return lower;
}

function writeLog(msg) {
  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
  try {
    fs.appendFileSync(LOG_FILE, `[${ts}] ${msg}\r\n`, 'utf8');
  } catch (_) {}
}

function isAntigravityAlive() {
  if (process.platform !== 'win32') return false;
  try {
    const out = execFileSync('tasklist.exe', ['/FI', 'IMAGENAME eq Antigravity.exe', '/FO', 'CSV', '/NH'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 4000,
    });
    return out.toLowerCase().includes('"antigravity.exe"');
  } catch (_) {
    return false;
  }
}

(async () => {
  const appDir = resolveDefaultAppDir();
  const resDir = resolveResourcesDir(appDir);
  const asarPath = path.join(resDir, 'app.asar');
  const exePath = path.join(appDir, process.platform === 'win32' ? 'Antigravity.exe' : 'antigravity');

  const delayIdx = process.argv.indexOf('--delay');
  const delayMs =
    delayIdx !== -1 && process.argv[delayIdx + 1]
      ? Math.max(500, parseInt(process.argv[delayIdx + 1], 10) || 2500)
      : 5000;

  writeLog(`apply-and-restart.js started (PID=${process.pid}). Waiting ${delayMs}ms...`);
  await new Promise((r) => setTimeout(r, delayMs));

  writeLog('Stopping Antigravity processes...');
  if (process.platform === 'win32') {
    for (const img of ['Antigravity.exe', 'language_server_windows_x64.exe', 'language_server.exe']) {
      try {
        execFileSync('taskkill.exe', ['/F', '/IM', img], { stdio: 'ignore', windowsHide: true, timeout: 5000 });
      } catch (_) {}
    }
  } else {
    try {
      execFileSync('pkill', ['-xi', 'antigravity|language_server'], { stdio: 'ignore', timeout: 5000 });
    } catch (_) {}
  }
  await new Promise((r) => setTimeout(r, 1500));

  writeLog('Running localize.js --auto-restore...');
  try {
    const out = execFileSync(process.execPath, [path.join(BASE_DIR, 'localize.js'), '--auto-restore'], {
      cwd: BASE_DIR,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30000,
    });
    writeLog(`auto-restore output:\r\n${out}`);
  } catch (err) {
    writeLog(`auto-restore error: ${err.message}`);
  }

  if (fs.existsSync(asarPath) && isLocalizedAsar(asarPath)) {
    const st = fs.statSync(asarPath);
    fs.writeFileSync(
      STATE_CACHE_FILE,
      JSON.stringify(
        {
          asarPath,
          size: st.size,
          mtimeMs: st.mtimeMs,
          version: readAsarPackageVersion(asarPath),
          isLocalized: true,
          checkedAt: new Date().toISOString(),
        },
        null,
        2
      ),
      'utf8'
    );
    writeLog('Verified ASAR is localized and updated state cache.');
  }

  writeLog('Relaunching Antigravity...');
  if (process.platform === 'darwin') {
    spawn('open', ['-a', appDir], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'win32') {
    try {
      spawn('explorer.exe', [exePath], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 3000));
    if (!isAntigravityAlive() && fs.existsSync(exePath)) {
      writeLog('Fallback spawn Antigravity.exe...');
      spawn(exePath, [], { cwd: appDir, detached: true, stdio: 'ignore', windowsHide: true }).unref();
    }
  } else if (fs.existsSync(exePath)) {
    spawn(exePath, [], { cwd: appDir, detached: true, stdio: 'ignore' }).unref();
  }
  writeLog('Done.');
})();
