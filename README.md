<div align="center">

# Antigravity-Zh-Auto-Guardian

**Google Antigravity 2.x 全自动无感中文汉化 & 跨版本更新护航套件**

*彻底解决「Antigravity 官方每次自动升级后中文汉化失效 / 跨版本补丁不兼容白屏」痛点*

[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-2563eb?style=flat-square)](#-快速开始)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D%2018.18.0-339933?style=flat-square)](https://nodejs.org/)
[![Zero-Click](https://img.shields.io/badge/Auto--Heal-Zero--Click%20%E9%9B%B6%E7%82%B9%E5%87%BB%E8%87%AA%E6%84%88-10b981?style=flat-square)](#-核心亮点)
[![Author](https://img.shields.io/badge/Author-chunlei-8b5cf6?style=flat-square)](https://github.com/LCL2003222lcl)
[![License](https://img.shields.io/badge/License-MIT-f59e0b?style=flat-square)](LICENSE)

</div>

---

## 💡 为什么需要这个项目？

使用传统方式给 **Google Antigravity** 汉化时，几乎所有用户都会遇到两个顽疾：

1. **官方一更新，汉化就消失**：Antigravity 内置 `electron-updater` 自动更新，每次升级都会用全新英文版 `resources/app.asar` 覆盖本地修改，同时重置桌面与开始菜单快捷方式。
2. **跨版本升级时，传统“自动恢复旧包”会失效甚至白屏**：当客户端从 `v2.35.2` 升级到 `v2.36.0`（或更高版本）时，旧版本的预编译 `app.asar` 与新客户端版本不一致，直接覆盖会导致主进程崩溃白屏，而简单拦截又会导致界面退回英文，只能每次手动重新找新版汉化包。

**`Antigravity-Zh-Auto-Guardian`** 在社区高质量词典引擎基础上，构建了一套**驻留于 `~/.gemini/config/`（官方升级永不擦除）的跨版本动态重编译与零点击无感自愈系统**——**装好一次，后续任意官方小版本/大版本升级均可全自动重编译并平滑重启回中文，全程零点击、零弹窗。**

---

## ✨ 核心亮点

- **🚀 全程零点击无感自愈 (`--auto-restart`)**  
  无需手动运行脚本、无需点击“是/否”确认弹窗。检测到官方升级覆盖后，后台约 5 秒完成新版中文包编译与校验，自动通过独立进程平滑重启客户端切回中文（内置同版本单次防循环锁，杜绝异常无限重启）。
- **🧬 跨版本动态解包重编译 + V8 语法门禁（官方发版 0 分钟即刻兼容）**  
  不依赖固定版本的预编译二进制包，而是直接解包**本机刚升级好的新版 `app.asar`** 动态注入中文引擎，并对 `dist/` 下每一个修改后的 JS 文件逐一执行 `new vm.Script()` 语法树全检；若未来某版本单文件结构变动出现语法差异会自动单文件回退，**从根源上杜绝跨版本升级白屏**。
- **🛡️ 双通道官方原生挂载（零注册表污染、升级永不丢失）**  
  基于 Antigravity 官方扩展规范部署在用户目录 `~/.gemini/config/` 下：
  1. **随软自启通道 (`Sidecar`)**：注册 `zh-auto-healer` 后台守护服务，客户端一打开即刻监听 `resources/app.asar` 文件事件（`fs.watch` 内核事件驱动，平时 `0%` CPU 占用）。
  2. **全会话生命周期钩子兜底 (`Plugin Hooks`)**：同时挂载 `SessionStart`（新建对话）与 `PreInvocation`（任意旧对话发消息），平时走 `statSync` 指纹缓存（耗时 `< 5ms`），一旦失配立即后台拉起自愈。
- **🌐 在线词典热同步 + 100% 断网离线重编译**  
  触发自愈时优先从上游社区仓库拉取最新词典并做 VM 语法预检；若处于断网或无代理环境，自动无缝使用本地内置的 `4,900+` 核心界面词库与本地固化的 `@electron/asar` 引擎完成离线重编译。
- **🔒 SHA-256 原子替换与一键无损还原**  
  每次检测到新版客户端先校验并归档纯净官方备份 `app.asar.bak`，暂存包通过 SHA-256 与版本号双重核验后才执行原子重命名替换；随时支持一键无损切回官方英文并彻底移除护航。

---

## 🏗️ 工作原理架构

```mermaid
flowchart TD
    A["Antigravity 官方自动升级 (如 v2.35.2 → v2.36.0+)"] --> B["官方英文 app.asar 覆盖本地文件"]
    B --> C{"双通道自动感知 (~/.gemini/config)"}
    C -->|"通道 1: 随软件启动"| D["原生 Sidecar: 中文汉化全自动守护"]
    C -->|"通道 2: 新建/旧会话发消息兜底"| E["原生 Plugin Hook: SessionStart + PreInvocation"]
    D & E --> F["auto-guardian.js 跨版本自愈引擎"]
    F --> G["1. 在线热同步最新词典 (断网自动回退本地词库)"]
    G --> H["2. 归档新版纯净官方备份 app.asar.bak (SHA-256 校验)"]
    H --> I["3. 解包新版 app.asar → 动态注入中文 → 全文件 vm.Script 语法门禁"]
    I --> J["4. 重新打包并通过版本/指纹验收"]
    J --> K["5. 独立进程平滑重启 Antigravity (全程零点击恢复中文)"]
```

---

## 🚀 快速开始

### 环境要求
- 已安装 **Google Antigravity 2.x** 桌面客户端
- 已安装 **[Node.js](https://nodejs.org/) >= 18.18.0**

### 第 1 步：克隆仓库并一键安装

```bash
git clone https://github.com/LCL2003222lcl/antigravity-zh-auto-guardian.git
cd antigravity-zh-auto-guardian
```

- **Windows 用户（最简）**：直接双击运行目录内的 **`双击一键安装全自动汉化护航.bat`**。
- **macOS / Linux / 命令行用户**：
  ```bash
  node setup.js
  ```

安装程序会自动完成：安装本地 `@electron/asar` 离线打包依赖 → 注册原生护航插件与 Sidecar → 备份当前官方原版 `app.asar.bak` → 编译校验当前版本中文包并自动重启生效。

### 第 2 步：开启“打开软件即零点击自愈”（仅需首次点一次，永久生效）

安装完成后：
- **全会话钩子 (`zh-localization-guard`)** 已默认激活（即使不做任何额外设置，更新后只要发任意一条消息就会自动重编译并重启回中文）。
- 若希望**连发消息都不用、每次更新后刚打开软件就全自动恢复中文**：
  1. 在 Antigravity 对话框或地址跳转中打开 `sidecar://dashboard`（侧边栏 **自动化 / Automations & Sidecars** 面板）；
  2. 找到 **「中文汉化全自动守护」(`zh-auto-healer`)**，将开关打开一次即可永久随客户端自启守护！

---

## 🛠️ 常用命令与维护

| 操作场景 | 执行方式 |
| :--- | :--- |
| **一键安装汉化与自动护航** | 双击 `双击一键安装全自动汉化护航.bat` 或运行 `npm run setup` |
| **查看当前汉化与守护状态** | `npm run status`（即 `node auto-guardian.js --status`） |
| **沙盒模拟官方升级覆盖自检** | `npm run self-test`（在隔离临时目录模拟升级覆盖、重编译与语法全检，不影响运行中的客户端） |
| **启动本地 Web 可视化管理台** | `npm run panel`（打开 `http://127.0.0.1:3388`） |
| **一键还原官方英文并卸载护航** | 双击 `双击一键还原英文并卸载护航.bat` 或运行 `npm run uninstall` |

---

## 📂 目录结构

```text
antigravity-zh-auto-guardian/
├── setup.js                         # 跨平台一键安装 / 卸载引导器（自动部署插件、Sidecar 与首轮汉化）
├── auto-guardian.js                 # 核心跨版本动态重编译、V8 语法全检与文件事件守护引擎
├── apply-and-restart.js             # 脱离父进程作业对象的平滑重启与原子替换执行器
├── localize.js                      # 本地化注入工作流与本地可视化管理服务 (127.0.0.1:3388)
├── auto-restore.js                  # 补丁指纹识别与 SHA-256 原子替换恢复逻辑
├── asar-version.js                  # 零解包二进制头读取 ASAR 版本校验器
├── src/
│   ├── dictionary.js                # 4,900+ 核心 UI 双语词典与实词库
│   ├── dom-translator.js            # 高性能微任务 DOM 实时翻译引擎（严格隔离编辑器代码与对话正文）
│   ├── build-injection.js           # Preload 注入载荷构建器
│   ├── backup-utils.js              # 多版本官方原版备份发现与防污染校验
│   └── http-security.js             # 本地回环面板鉴权与并发写锁
├── tests/                           # 注入语法校验与预编译包规格验收测试
├── 双击一键安装全自动汉化护航.bat    # Windows 一键安装入口
└── 双击一键还原英文并卸载护航.bat    # Windows 一键无损还原英文与卸载入口
```

---

## 👤 作者与致谢

- **项目作者**：**chunlei** ([@LCL2003222lcl](https://github.com/LCL2003222lcl))
- **上游致谢**：本项目核心翻译词典与 Web UI DOM 注入引擎源自开源社区项目 [antigravity-cn-community/Antigravity-Chinese-Localization](https://github.com/antigravity-cn-community/Antigravity-Chinese-Localization)，特此致谢社区维护者的卓越贡献。
- **开源协议**：本项目遵循 **[MIT License](LICENSE)** 开源协议。与 Google 及 Antigravity 官方团队无关，仅供学习与个人开发效率提升使用。
