'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const BASE_DIR = __dirname;
const PAUSE_FILE = path.join(BASE_DIR, '.guardian-paused');
const CONFIG_ROOT = path.join(os.homedir(), '.gemini', 'config');
const PLUGIN_DIR = path.join(CONFIG_ROOT, 'plugins', 'zh-localization-guard');
const SIDECAR_DIR = path.join(CONFIG_ROOT, 'sidecars', 'zh-auto-healer');

function ensureLocalDependencies() {
  try {
    require.resolve('@electron/asar/bin/asar.js', { paths: [BASE_DIR] });
    return;
  } catch (_) {}

  console.log('[1/4] 正在安装本地打包依赖 @electron/asar@3.2.18（安装一次后即可离线重编译）...');
  const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  execFileSync(npmBin, ['install', '--no-audit', '--no-fund', '--save-exact', '@electron/asar@3.2.18'], {
    cwd: BASE_DIR,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    timeout: 180000,
  });
}

function installPluginAndSidecar() {
  console.log('[2/4] 正在注册 Antigravity 原生全会话护航插件与随软自启 Sidecar...');
  fs.mkdirSync(path.join(PLUGIN_DIR, 'scripts'), { recursive: true });
  fs.mkdirSync(SIDECAR_DIR, { recursive: true });

  const pluginJson = {
    name: 'zh-localization-guard',
    displayName: '中文汉化更新护航',
    version: '1.0.0',
    description: '自动检测 Antigravity 客户端官方更新，在更新覆盖后后台自动同步词典、跨版本重编译中文包并无感重启恢复中文。',
  };
  fs.writeFileSync(path.join(PLUGIN_DIR, 'plugin.json'), JSON.stringify(pluginJson, null, 2) + '\n', 'utf8');

  const hooksJson = {
    'zh-localization-guard': {
      SessionStart: [{ type: 'command', command: 'node scripts/session-check.js', timeout: 10 }],
      PreInvocation: [{ type: 'command', command: 'node scripts/session-check.js', timeout: 10 }],
    },
  };
  fs.writeFileSync(path.join(PLUGIN_DIR, 'hooks.json'), JSON.stringify(hooksJson, null, 2) + '\n', 'utf8');

  const escapedGuardianDir = JSON.stringify(BASE_DIR);
  const sessionCheckCode = `'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const GUARDIAN_DIR = ${escapedGuardianDir};
const GUARDIAN_SCRIPT = path.join(GUARDIAN_DIR, 'auto-guardian.js');
const PAUSE_FILE = path.join(GUARDIAN_DIR, '.guardian-paused');
const STATE_CACHE_FILE = path.join(GUARDIAN_DIR, '.last-checked-asar.json');

function findAsarPath() {
  if (process.platform === 'darwin') {
    const p = '/Applications/Antigravity.app/Contents/Resources/app.asar';
    return fs.existsSync(p) ? p : null;
  }
  const appDir = process.platform === 'win32'
    ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Programs', 'antigravity')
    : '/opt/Antigravity';
  const lower = path.join(appDir, 'resources', 'app.asar');
  if (fs.existsSync(lower)) return lower;
  const upper = path.join(appDir, 'Resources', 'app.asar');
  return fs.existsSync(upper) ? upper : null;
}

function reply(obj = {}) {
  process.stdout.write(JSON.stringify(obj) + '\\n');
}

function main() {
  try {
    try { fs.readFileSync(0); } catch (_) {}
    if (fs.existsSync(PAUSE_FILE) || !fs.existsSync(GUARDIAN_SCRIPT)) return reply({});
    const asarPath = findAsarPath();
    if (!asarPath) return reply({});

    const stat = fs.statSync(asarPath);
    if (fs.existsSync(STATE_CACHE_FILE)) {
      try {
        const cached = JSON.parse(fs.readFileSync(STATE_CACHE_FILE, 'utf8'));
        if (cached && cached.asarPath === asarPath && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs && cached.isLocalized === true) {
          return reply({});
        }
      } catch (_) {}
    }

    const { isLocalizedAsar } = require(path.join(GUARDIAN_DIR, 'auto-restore.js'));
    const { readAsarPackageVersion } = require(path.join(GUARDIAN_DIR, 'asar-version.js'));
    const ver = readAsarPackageVersion(asarPath) || 'unknown';

    if (isLocalizedAsar(asarPath)) {
      try {
        fs.writeFileSync(STATE_CACHE_FILE, JSON.stringify({ asarPath, size: stat.size, mtimeMs: stat.mtimeMs, version: ver, isLocalized: true, checkedAt: new Date().toISOString() }, null, 2), 'utf8');
      } catch (_) {}
      return reply({});
    }

    const child = spawn(process.execPath, [GUARDIAN_SCRIPT, '--once', '--auto-restart'], {
      cwd: GUARDIAN_DIR,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();

    reply({
      injectSteps: [{
        systemMessage: {
          systemMessage: '',
          metadata: {
            user_markdown: '> 🔄 **全自动汉化恢复中**：检测到 Antigravity 已升级至 \`v' + ver + '\`，正在后台自动重编译中文包，完成后将自动平滑重启生效（全程无需任何点击）。',
          },
        },
      }],
    });
  } catch (_) {
    reply({});
  }
}

main();
`;
  fs.writeFileSync(path.join(PLUGIN_DIR, 'scripts', 'session-check.js'), sessionCheckCode, 'utf8');

  const sidecarJson = {
    display_name: '中文汉化全自动守护',
    description: '随 Antigravity 启动自动监听版本更新，检测到官方更新覆盖后自动后台重编译新版中文包并无感重启生效（全程零点击）。',
    command: process.execPath,
    args: [path.join(BASE_DIR, 'auto-guardian.js'), '--auto-restart'],
    restart_policy: 'always',
  };
  fs.writeFileSync(path.join(SIDECAR_DIR, 'sidecar.json'), JSON.stringify(sidecarJson, null, 2) + '\n', 'utf8');
}

async function runUninstall() {
  console.log('=== 开始还原官方英文原版并移除自动护航 ===\n');
  fs.writeFileSync(PAUSE_FILE, 'paused\n', 'utf8');

  try {
    if (fs.existsSync(PLUGIN_DIR)) fs.rmSync(PLUGIN_DIR, { recursive: true, force: true });
    if (fs.existsSync(SIDECAR_DIR)) fs.rmSync(SIDECAR_DIR, { recursive: true, force: true });
    console.log('已移除 ~/.gemini/config 下的护航插件与 Sidecar 配置。');
  } catch (err) {
    console.warn('清理护航配置时出现提示:', err.message);
  }

  const localizer = require('./localize.js');
  const appDir = localizer.getAppDir(localizer.getHostUsername(), true, '');
  await localizer.runRestoreWorkflow(appDir);
  console.log('\n[完成] 已无损还原为官方英文原版，并彻底关闭自动汉化护航！');
}

async function runInstall({ noRestart = false } = {}) {
  console.log('============================================================');
  console.log('  Antigravity 全自动中文汉化 & 跨版本更新护航 一键安装程序');
  console.log('============================================================\n');

  if (fs.existsSync(PAUSE_FILE)) fs.unlinkSync(PAUSE_FILE);
  ensureLocalDependencies();
  installPluginAndSidecar();

  const {
    resolveDefaultAppDir,
    resolveResourcesDir,
    ensureOfficialBackup,
    buildVerifiedPatchForAsar,
    triggerDetachedAutoRestart,
  } = require('./auto-guardian.js');
  const { readAsarPackageVersion } = require('./asar-version.js');
  const { isLocalizedAsar } = require('./auto-restore.js');

  const appDir = resolveDefaultAppDir();
  const resDir = resolveResourcesDir(appDir);
  const asarPath = path.join(resDir, 'app.asar');
  if (!fs.existsSync(asarPath)) {
    throw new Error(`未在默认路径找到 Antigravity 客户端 (${asarPath})`);
  }

  const ver = readAsarPackageVersion(asarPath);
  console.log(`[3/4] 检测到本机 Antigravity 版本: v${ver}`);

  if (!isLocalizedAsar(asarPath)) {
    ensureOfficialBackup(asarPath, resDir, ver);
  }

  const readyPath = path.join(BASE_DIR, 'app.asar.ready');
  if (!fs.existsSync(readyPath) || readAsarPackageVersion(readyPath) !== ver || !isLocalizedAsar(readyPath)) {
    buildVerifiedPatchForAsar(asarPath, readyPath, ver);
  } else {
    console.log(`本地已存在通过校验的 v${ver} 中文汉化包。`);
  }

  if (noRestart) {
    console.log('[4/4] 已跳过客户端重启 (--no-restart)，全部护航配置与中文包均已就绪！');
    return;
  }

  if (isLocalizedAsar(asarPath)) {
    console.log('[4/4] 当前客户端已处于中文状态，且跨版本全自动更新护航已部署完成！');
    return;
  }

  console.log('[4/4] 正在触发平滑重启并原子替换中文汉化包（约 3 秒自动重开）...');
  triggerDetachedAutoRestart(2000);
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const task = args.includes('--uninstall')
    ? runUninstall()
    : runInstall({ noRestart: args.includes('--no-restart') });

  task.catch((err) => {
    console.error('\n[错误]', err.message);
    process.exit(1);
  });
}
