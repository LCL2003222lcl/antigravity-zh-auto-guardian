'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { execFileSync, spawn } = require('child_process');
const { readAsarPackageVersion } = require('./asar-version');
const { isLocalizedAsar } = require('./auto-restore');
const { isAppRunningStrict } = require('./process-check');

const BASE_DIR = __dirname;
const LOCK_FILE = path.join(BASE_DIR, '.guardian.lock.json');
const PAUSE_FILE = path.join(BASE_DIR, '.guardian-paused');
const STATE_CACHE_FILE = path.join(BASE_DIR, '.last-checked-asar.json');
const AUTO_RESTART_GUARD_FILE = path.join(BASE_DIR, '.auto-restart-guard.json');
const LOG_FILE = path.join(BASE_DIR, 'guardian.log');
const MAX_LOG_BYTES = 512 * 1024;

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

const DEFAULT_APP_DIR = resolveDefaultAppDir();

function resolveResourcesDir(appDir = DEFAULT_APP_DIR) {
  if (process.platform === 'darwin') {
    return path.join(appDir, 'Contents', 'Resources');
  }
  const lower = path.join(appDir, 'resources');
  if (fs.existsSync(path.join(lower, 'app.asar'))) return lower;
  const upper = path.join(appDir, 'Resources');
  if (fs.existsSync(path.join(upper, 'app.asar'))) return upper;
  return lower;
}

function log(msg) {
  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const line = `[${ts}] [PID:${process.pid}] ${msg}\r\n`;
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > MAX_LOG_BYTES) {
      const tail = fs.readFileSync(LOG_FILE, 'utf8').slice(-Math.floor(MAX_LOG_BYTES / 2));
      fs.writeFileSync(LOG_FILE, tail, 'utf8');
    }
    fs.appendFileSync(LOG_FILE, line, 'utf8');
  } catch (_) {}
  if (process.stdout && process.stdout.writable) {
    console.log(line.trim());
  }
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    if (process.platform === 'win32') {
      const out = execFileSync('tasklist.exe', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 4000,
      });
      return out.toLowerCase().includes('"node.exe"');
    }
    return true;
  } catch (_) {
    return false;
  }
}

function acquireSingleInstanceLock() {
  try {
    if (fs.existsSync(LOCK_FILE)) {
      const prev = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8'));
      if (prev && isProcessAlive(prev.pid)) {
        return { acquired: false, existingPid: prev.pid };
      }
    }
  } catch (_) {}
  fs.writeFileSync(
    LOCK_FILE,
    JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }, null, 2),
    'utf8'
  );
  const cleanup = () => {
    try {
      if (fs.existsSync(LOCK_FILE)) {
        const cur = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8'));
        if (cur && cur.pid === process.pid) fs.unlinkSync(LOCK_FILE);
      }
    } catch (_) {}
  };
  process.on('exit', cleanup);
  process.on('SIGINT', () => { cleanup(); process.exit(0); });
  process.on('SIGTERM', () => { cleanup(); process.exit(0); });
  return { acquired: true, existingPid: null };
}

function isInstallerBusy() {
  if (process.platform !== 'win32') return false;
  try {
    const out = execFileSync('tasklist.exe', ['/FO', 'CSV', '/NH'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 4000,
    }).toLowerCase();
    return out.includes('antigravitysetup') || out.includes('antigravity-setup');
  } catch (_) {
    return false;
  }
}

function resolveAsarCliJs() {
  try {
    return require.resolve('@electron/asar/bin/asar.js', { paths: [BASE_DIR] });
  } catch (_) {}
  const cacheRoots = [];
  if (process.env.LOCALAPPDATA) {
    cacheRoots.push(path.join(process.env.LOCALAPPDATA, 'npm-cache', '_npx'));
  }
  cacheRoots.push(path.join(os.homedir(), '.npm', '_npx'));
  for (const root of cacheRoots) {
    if (!fs.existsSync(root)) continue;
    try {
      for (const d of fs.readdirSync(root)) {
        const cand = path.join(root, d, 'node_modules', '@electron', 'asar', 'bin', 'asar.js');
        if (fs.existsSync(cand)) return cand;
      }
    } catch (_) {}
  }
  throw new Error('未找到本地 @electron/asar 模块，请先运行 node setup.js 或 npm install');
}

function runAsar(args) {
  const cliJs = resolveAsarCliJs();
  execFileSync(process.execPath, [cliJs, ...args], {
    cwd: BASE_DIR,
    stdio: 'pipe',
    windowsHide: true,
    timeout: 180000,
  });
}

async function trySyncLatestFromGitHub() {
  const files = [
    'src/dictionary.js',
    'src/dom-translator.js',
    'src/build-injection.js',
    'localize.js',
  ];
  const downloaded = new Map();
  try {
    for (const rel of files) {
      const url = `https://raw.githubusercontent.com/antigravity-cn-community/Antigravity-Chinese-Localization/master/${rel}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(7000) });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${rel}`);
      const code = await res.text();
      if (code.length < 200) throw new Error(`Unexpectedly short file: ${rel}`);
      new vm.Script(code, { filename: rel });
      downloaded.set(rel, code);
    }
    for (const [rel, code] of downloaded.entries()) {
      const target = path.join(BASE_DIR, rel);
      const tmp = `${target}.sync-tmp`;
      fs.writeFileSync(tmp, code, 'utf8');
      fs.renameSync(tmp, target);
    }
    log('已从 GitHub 同步最新社区汉化词典与注入引擎，并通过语法校验。');
    return true;
  } catch (err) {
    log(`在线同步最新词典跳过（将使用本地内置词条引擎继续构建）: ${err.message}`);
    return false;
  }
}

function walkJsFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      results.push(...walkJsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      results.push(full);
    }
  }
  return results;
}

function ensureOfficialBackup(asarPath, resourcesDir, clientVersion) {
  if (isLocalizedAsar(asarPath)) return;
  const bakPath = path.join(resourcesDir, 'app.asar.bak');
  if (fs.existsSync(bakPath) && !isLocalizedAsar(bakPath)) {
    const bakVer = readAsarPackageVersion(bakPath);
    if (bakVer === clientVersion) return;
    const archiveBak = path.join(resourcesDir, `app.asar.bak.${bakVer || 'prev'}`);
    try {
      if (!fs.existsSync(archiveBak)) fs.copyFileSync(bakPath, archiveBak);
    } catch (_) {}
  }
  const tmpBak = path.join(resourcesDir, `.app.asar.bak.tmp-${process.pid}`);
  fs.copyFileSync(asarPath, tmpBak);
  if (sha256File(tmpBak) !== sha256File(asarPath)) {
    try { fs.unlinkSync(tmpBak); } catch (_) {}
    throw new Error('原版备份 SHA256 校验不一致');
  }
  fs.renameSync(tmpBak, bakPath);
  log(`已为新版官方客户端 (v${clientVersion}) 建立纯净原版备份: ${bakPath}`);
}

function buildVerifiedPatchForAsar(asarPath, outReadyPath, expectedVersion) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-zh-guard-'));
  const extDir = path.join(tmpRoot, 'extracted');
  const origDistDir = path.join(tmpRoot, 'dist-orig');
  const tmpOutAsar = `${outReadyPath}.tmp-${process.pid}`;

  try {
    log(`正在解包客户端 v${expectedVersion} 的 app.asar 进行跨版本动态注入...`);
    runAsar(['extract', asarPath, extDir]);

    const distDir = path.join(extDir, 'dist');
    if (fs.existsSync(distDir)) {
      fs.cpSync(distDir, origDistDir, { recursive: true });
    }

    execFileSync(
      process.execPath,
      [
        '-e',
        'const l = require(process.argv[1]); l.applyTranslations(process.argv[2]);',
        path.join(BASE_DIR, 'localize.js'),
        extDir,
      ],
      { cwd: BASE_DIR, stdio: 'pipe', windowsHide: true, timeout: 60000 }
    );

    for (const jsFile of walkJsFiles(distDir)) {
      const rel = path.relative(distDir, jsFile);
      const code = fs.readFileSync(jsFile, 'utf8');
      try {
        new vm.Script(code, { filename: rel });
      } catch (syntaxErr) {
        const origFile = path.join(origDistDir, rel);
        if (rel === 'preload.js' || !fs.existsSync(origFile)) {
          throw new Error(`核心文件 ${rel} 注入后语法校验未通过: ${syntaxErr.message}`);
        }
        log(`警告: ${rel} 在新版本结构变化下出现语法差异，已自动回退该单文件以保障启动安全。`);
        fs.copyFileSync(origFile, jsFile);
      }
    }

    const preloadPath = path.join(distDir, 'preload.js');
    if (!fs.existsSync(preloadPath) || !fs.readFileSync(preloadPath, 'utf8').includes('// Antigravity 2.0 Chinese Localization Engine')) {
      throw new Error('preload.js 未包含中文汉化引擎注入标记');
    }

    log(`语法全检通过，正在重新打包 v${expectedVersion} 中文补丁包...`);
    runAsar(['pack', extDir, tmpOutAsar, '--unpack-dir', '**/chrome-devtools-mcp/**']);

    const builtVer = readAsarPackageVersion(tmpOutAsar);
    if (builtVer !== expectedVersion || !isLocalizedAsar(tmpOutAsar)) {
      throw new Error(`构建产物校验未通过 (builtVer=${builtVer}, expected=${expectedVersion})`);
    }

    fs.renameSync(tmpOutAsar, outReadyPath);
    log(`v${expectedVersion} 中文汉化包构建并校验成功: ${outReadyPath}`);
  } finally {
    try { if (fs.existsSync(tmpOutAsar)) fs.unlinkSync(tmpOutAsar); } catch (_) {}
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}
  }
}

function atomicSwapAsar(readyPath, targetAsarPath, expectedVersion) {
  const resDir = path.dirname(targetAsarPath);
  const stagePath = path.join(resDir, `.app.asar.guard-${process.pid}-${Date.now()}.stage`);
  fs.copyFileSync(readyPath, stagePath);
  if (sha256File(stagePath) !== sha256File(readyPath)) {
    try { fs.unlinkSync(stagePath); } catch (_) {}
    throw new Error('暂存汉化包 SHA256 校验不一致');
  }
  if (readAsarPackageVersion(stagePath) !== expectedVersion || readAsarPackageVersion(targetAsarPath) !== expectedVersion) {
    try { fs.unlinkSync(stagePath); } catch (_) {}
    throw new Error('替换前检测到客户端版本再次变化，已安全中止本次替换');
  }
  fs.renameSync(stagePath, targetAsarPath);
}

function triggerDetachedAutoRestart(delayMs = 2500) {
  const scriptPath = path.join(BASE_DIR, 'apply-and-restart.js');
  const cmdLine = `"${process.execPath}" "${scriptPath}" --delay ${delayMs}`;
  if (process.platform === 'win32') {
    const escapedCmd = cmdLine.replace(/'/g, "''");
    const ps =
      '$s = New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]0 } -ClientOnly; ' +
      `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${escapedCmd}'; ProcessStartupInformation = $s }; ` +
      'if ($r.ReturnValue -ne 0) { exit 1 }';
    execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true, timeout: 8000 });
    return;
  }
  spawn(process.execPath, [scriptPath, '--delay', String(delayMs)], {
    cwd: BASE_DIR,
    detached: true,
    stdio: 'ignore',
  }).unref();
}

function hasAlreadyAttemptedAutoRestart(version) {
  try {
    if (!fs.existsSync(AUTO_RESTART_GUARD_FILE)) return false;
    const data = JSON.parse(fs.readFileSync(AUTO_RESTART_GUARD_FILE, 'utf8'));
    return Boolean(data && data.lastAttemptedVersion === version);
  } catch (_) {
    return false;
  }
}

function recordAutoRestartAttempt(version) {
  try {
    fs.writeFileSync(
      AUTO_RESTART_GUARD_FILE,
      JSON.stringify({ lastAttemptedVersion: version, attemptedAt: new Date().toISOString() }, null, 2),
      'utf8'
    );
  } catch (_) {}
}

function clearAutoRestartAttempt() {
  try {
    if (fs.existsSync(AUTO_RESTART_GUARD_FILE)) fs.unlinkSync(AUTO_RESTART_GUARD_FILE);
  } catch (_) {}
}

function writeStateCache(data) {
  try {
    fs.writeFileSync(STATE_CACHE_FILE, JSON.stringify(data, null, 2), 'utf8');
  } catch (_) {}
}

function readStateCache() {
  try {
    if (fs.existsSync(STATE_CACHE_FILE)) {
      return JSON.parse(fs.readFileSync(STATE_CACHE_FILE, 'utf8'));
    }
  } catch (_) {}
  return null;
}

let healing = false;
let pendingExitWatchTimer = null;

async function checkAndHeal({ appDir = DEFAULT_APP_DIR, autoRestart = true } = {}) {
  if (healing) return;
  if (fs.existsSync(PAUSE_FILE)) return;

  const resourcesDir = resolveResourcesDir(appDir);
  const asarPath = path.join(resourcesDir, 'app.asar');
  if (!fs.existsSync(asarPath)) return;

  let stat;
  try {
    stat = fs.statSync(asarPath);
  } catch (_) {
    return;
  }

  const cached = readStateCache();
  if (
    cached &&
    cached.asarPath === asarPath &&
    cached.size === stat.size &&
    cached.mtimeMs === stat.mtimeMs &&
    cached.isLocalized === true
  ) {
    return;
  }

  const ageMs = Date.now() - stat.mtimeMs;
  if (ageMs >= 0 && ageMs < 10000) {
    setTimeout(() => { checkAndHeal({ appDir, autoRestart }).catch(() => {}); }, 10500 - ageMs);
    return;
  }

  if (isInstallerBusy()) {
    setTimeout(() => { checkAndHeal({ appDir, autoRestart }).catch(() => {}); }, 10000);
    return;
  }

  healing = true;
  try {
    const localized = isLocalizedAsar(asarPath);
    const clientVersion = readAsarPackageVersion(asarPath);
    if (!clientVersion) return;

    if (localized) {
      clearAutoRestartAttempt();
      if (pendingExitWatchTimer) {
        clearInterval(pendingExitWatchTimer);
        pendingExitWatchTimer = null;
      }
      writeStateCache({
        asarPath,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        version: clientVersion,
        isLocalized: true,
        checkedAt: new Date().toISOString(),
      });
      return;
    }

    log(`检测到客户端处于未汉化状态 (版本 v${clientVersion})，启动全自动修复流程...`);
    await trySyncLatestFromGitHub();
    ensureOfficialBackup(asarPath, resourcesDir, clientVersion);

    const readyPath = path.join(BASE_DIR, 'app.asar.ready');
    const readyMatches =
      fs.existsSync(readyPath) &&
      readAsarPackageVersion(readyPath) === clientVersion &&
      isLocalizedAsar(readyPath);

    if (!readyMatches) {
      buildVerifiedPatchForAsar(asarPath, readyPath, clientVersion);
    } else {
      log(`发现本地已有匹配的 v${clientVersion} 预编译中文包: ${readyPath}`);
    }

    const running = appDir === DEFAULT_APP_DIR ? isAppRunningStrict() : false;
    if (!running) {
      atomicSwapAsar(readyPath, asarPath, clientVersion);
      const afterStat = fs.statSync(asarPath);
      writeStateCache({
        asarPath,
        size: afterStat.size,
        mtimeMs: afterStat.mtimeMs,
        version: clientVersion,
        isLocalized: true,
        checkedAt: new Date().toISOString(),
      });
      log(`已在客户端未运行状态下无感完成 v${clientVersion} 中文汉化替换！`);
      return;
    }

    if (autoRestart && !hasAlreadyAttemptedAutoRestart(clientVersion)) {
      recordAutoRestartAttempt(clientVersion);
      log(`零点击全自动模式：v${clientVersion} 中文包校验通过，正在自动触发平滑重启生效...`);
      triggerDetachedAutoRestart(2500);
      return;
    }

    if (!pendingExitWatchTimer) {
      pendingExitWatchTimer = setInterval(() => {
        try {
          if (fs.existsSync(PAUSE_FILE)) {
            clearInterval(pendingExitWatchTimer);
            pendingExitWatchTimer = null;
            return;
          }
          if (!isAppRunningStrict()) {
            clearInterval(pendingExitWatchTimer);
            pendingExitWatchTimer = null;
            checkAndHeal({ appDir, autoRestart: false }).catch((e) => log(`退出后自动替换异常: ${e.message}`));
          }
        } catch (_) {}
      }, 3000);
    }
  } catch (err) {
    log(`自动修复汉化出错: ${err.message}`);
  } finally {
    healing = false;
  }
}

async function runSelfTest() {
  const realRes = resolveResourcesDir(DEFAULT_APP_DIR);
  const realBak = path.join(realRes, 'app.asar.bak');
  const realAsar = path.join(realRes, 'app.asar');
  const sourceOfficial = fs.existsSync(realBak) && !isLocalizedAsar(realBak) ? realBak : realAsar;
  if (!fs.existsSync(sourceOfficial)) {
    throw new Error('未找到客户端 app.asar 用于模拟自检');
  }

  const mockAppDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-mock-update-'));
  const mockResDir = path.join(mockAppDir, 'resources');
  const mockAsar = path.join(mockResDir, 'app.asar');
  const mockReady = path.join(mockAppDir, 'mock-ready.asar');
  fs.mkdirSync(mockResDir, { recursive: true });
  const realUnpacked = path.join(realRes, 'app.asar.unpacked');
  if (fs.existsSync(realUnpacked)) {
    fs.cpSync(realUnpacked, path.join(mockResDir, 'app.asar.unpacked'), { recursive: true });
  }

  try {
    console.log('[自检 1/4] 模拟官方更新覆盖：复制客户端 app.asar 到隔离沙盒...');
    fs.copyFileSync(sourceOfficial, mockAsar);
    const ver = readAsarPackageVersion(mockAsar);

    console.log(`[自检 2/4] 执行跨版本动态解包、中文注入与全文件 JS 语法校验 (v${ver})...`);
    if (!isLocalizedAsar(mockAsar)) {
      ensureOfficialBackup(mockAsar, mockResDir, ver);
    }
    buildVerifiedPatchForAsar(mockAsar, mockReady, ver);

    console.log('[自检 3/4] 执行 SHA256 校验与原子替换...');
    atomicSwapAsar(mockReady, mockAsar, ver);

    console.log('[自检 4/4] 验证替换后的归档完整性...');
    if (!isLocalizedAsar(mockAsar)) throw new Error('替换后未检测到汉化指纹');
    if (readAsarPackageVersion(mockAsar) !== ver) throw new Error('替换后版本号不一致');
    console.log(`[自检通过] 模拟官方更新 -> 动态重编译 -> 语法全检 -> 原子替换全链路 100% 正常！(v${ver})`);
  } finally {
    try { fs.rmSync(mockAppDir, { recursive: true, force: true }); } catch (_) {}
  }
}

function printStatus() {
  let guardianPid = null;
  let guardianAlive = false;
  try {
    if (fs.existsSync(LOCK_FILE)) {
      const lock = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8'));
      guardianPid = lock.pid;
      guardianAlive = isProcessAlive(guardianPid);
    }
  } catch (_) {}

  const pluginJson = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'zh-localization-guard', 'plugin.json');
  const sidecarJson = path.join(os.homedir(), '.gemini', 'config', 'sidecars', 'zh-auto-healer', 'sidecar.json');
  const resDir = resolveResourcesDir(DEFAULT_APP_DIR);
  const asarPath = path.join(resDir, 'app.asar');

  console.log(
    JSON.stringify(
      {
        guardianDaemonRunning: guardianAlive,
        guardianPid: guardianAlive ? guardianPid : null,
        pluginHookInstalled: fs.existsSync(pluginJson),
        sidecarInstalled: fs.existsSync(sidecarJson),
        paused: fs.existsSync(PAUSE_FILE),
        clientVersion: fs.existsSync(asarPath) ? readAsarPackageVersion(asarPath) : null,
        clientIsLocalized: fs.existsSync(asarPath) ? isLocalizedAsar(asarPath) : false,
      },
      null,
      2
    )
  );
}

function startDaemon(autoRestart = true) {
  const lock = acquireSingleInstanceLock();
  if (!lock.acquired) {
    console.log(`守护进程已在运行中 (PID: ${lock.existingPid})，无需重复启动。`);
    process.exit(0);
  }

  log(`Antigravity 中文汉化全自动守护进程已启动 (autoRestart=${autoRestart})。`);
  checkAndHeal({ autoRestart }).catch((e) => log(`初始检查异常: ${e.message}`));

  let debounceTimer = null;
  let currentWatcher = null;

  const bindWatcher = () => {
    if (currentWatcher) {
      try { currentWatcher.close(); } catch (_) {}
      currentWatcher = null;
    }
    const resDir = resolveResourcesDir(DEFAULT_APP_DIR);
    if (!fs.existsSync(resDir)) return;
    try {
      currentWatcher = fs.watch(resDir, (_eventType, filename) => {
        if (filename && !String(filename).toLowerCase().includes('asar')) return;
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          checkAndHeal({ autoRestart }).catch((e) => log(`变更检查异常: ${e.message}`));
        }, 3500);
      });
      currentWatcher.on('error', () => {
        currentWatcher = null;
      });
    } catch (_) {}
  };

  bindWatcher();

  setInterval(() => {
    if (!currentWatcher) bindWatcher();
    checkAndHeal({ autoRestart }).catch(() => {});
  }, 5 * 60 * 1000);
}

module.exports = {
  resolveDefaultAppDir,
  resolveResourcesDir,
  ensureOfficialBackup,
  buildVerifiedPatchForAsar,
  atomicSwapAsar,
  triggerDetachedAutoRestart,
  checkAndHeal,
};

if (require.main === module) {
  const args = process.argv.slice(2);
  const autoRestart = !args.includes('--no-auto-restart');
  if (args.includes('--status')) {
    printStatus();
  } else if (args.includes('--self-test')) {
    runSelfTest().catch((err) => {
      console.error('[自检失败]', err.message);
      process.exit(1);
    });
  } else if (args.includes('--once')) {
    const lock = acquireSingleInstanceLock();
    if (!lock.acquired) {
      process.exit(0);
    }
    checkAndHeal({ autoRestart })
      .then(() => process.exit(0))
      .catch((err) => {
        console.error(err.message);
        process.exit(1);
      });
  } else {
    startDaemon(autoRestart);
  }
}
