# dsh-boot-splash

> **DSH Desktop 启动动画** — 把「点开 DSH 之后 7–25 秒没有任何窗口」换成一张会说话、有真实进度的启动卡片。

<p align="center">
  <img src="design/splash-dark.svg" width="620" alt="DSH 原生启动窗口（深色）：HARNESS 字标、2px 进度条、正在加载插件、已用时间与三段阶段导轨">
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-4176e6" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-4a4f57" alt="Windows 10 / 11">
  <img src="https://img.shields.io/badge/DSH%20Desktop-2.0.18-7aaaff" alt="DSH Desktop 2.0.18">
  <img src="https://img.shields.io/badge/progress-real%20milestones-2a3550" alt="progress from real milestones">
</p>

<p align="center">
  <a href="https://tianshiemo7.github.io/dsh-boot-splash/design/preview.html">▶ 在线预览（CSS 实时渲染，非截图）</a>
</p>

点开 DSH 的第一秒，屏幕上出现一张和 DSH 官方启动卡片同风格的界面：`HARNESS` 字标、2px 进度条、当前正在加载的插件或界面阶段、已用时间、三段阶段导轨（服务 → 插件 → 界面）。界面真正可用时淡出，交接给 React 应用。

进度不是按时间"估算"的百分比，而是来自 Host 进程里**真实激活的插件数量**：慢一点就慢一点，不会骗人。

## 它解决什么问题

DSH Desktop 把整棵插件树放在一个隔离的 Host 子进程（Electron `utilityProcess`）里挂载。在挂载完成之前，**应用不创建任何窗口**。所以从双击图标到看见界面之间，有一段纯黑（准确说是"什么都没发生"）的等待：

| 阶段 | 实测耗时 | 屏幕上看到什么 |
|---|---|---|
| 预启动：Electron / profile 选择 / profile 组合 | ≈ 0.6 s | 无窗口 |
| **host-boot：隔离 Host 挂载整棵插件树** | **7–25 s**（写这个项目时本机 18.4 s） | **无窗口，无反馈** |
| 建窗口 → 显示 → 加载页面 | ≈ 2.6 s | 0.6 s 空白窗口 + 官方内置的小卡片 |
| 健康检查提交 | ≈ 0.05 s | 界面 |

最长的这段（host-boot）没法用普通 DSH 插件补救：插件运行在 Host 进程里，而 Host **没有 `BrowserWindow`，也没有 `require("electron")`**，在窗口存在之前它没有任何可绘制的地方。

所以这个项目分成两半，共用同一套 CSS 和标记，接力覆盖整段启动：

| | 覆盖范围 | 形式 | 安装方式 |
|---|---|---|---|
| **① 原生启动窗口** | 0.6 s → 第一帧绘制 | 无边框 460×230 小窗口，居中，跟随深/浅色主题 | 对 `resources/app` 的一处小补丁 |
| **② 网页内浮层** | 第一帧绘制 → React 应用提交 | 全屏 HTML 浮层，注入在 `index.html` 里，先于任何前端脚本 | 普通 DSH 插件（Web 平台） |

两边是同一张卡片、同一套动画：原生窗口交接给网页浮层时，视觉上几乎看不出切换。

## 预览

<p align="center">
  <img src="design/splash-light.svg" width="560" alt="原生启动窗口（浅色）：启动首秒，进度未知时用扫掠段">
</p>

<p align="center"><sub>原生启动窗口 · 浅色 · 启动首秒：进度未知时用扫掠段，不估算百分比</sub></p>

<p align="center">
  <img src="design/splash-inapp.svg" width="560" alt="网页内浮层（深色）：正在激活界面插件，81% 界面插件已激活">
</p>

<p align="center"><sub>网页内浮层 · 深色 · 正在激活界面插件（进度同时来自 shell 的插件激活弧）</sub></p>

<p align="center">
  <img src="design/splash-inapp-light.svg" width="560" alt="网页内浮层（浅色）：载入工作区，界面提交后 260ms 淡出">
</p>

<p align="center"><sub>网页内浮层 · 浅色 · 载入工作区：界面提交后 260 ms 淡出</sub></p>

以上图片都是仓库里手写的 **SVG + CSS**（`design/*.svg`），不是截图；动画版本可以直接打开 [`design/preview.html`](design/preview.html)（或上面的在线预览）。

设计上只用一个强调色：DSH 的业务蓝小圆点。其余全部是单色排版——16px/600/字距 .08em 的 `HARNESS` 字标、2px 进度条、12px 状态行、11px 等宽细节与计时、11px 阶段导轨。颜色优先取 DSH 自己的 `--dsw-alias-*` 令牌，取不到时用 `--dsh-boot-bg` 和字面色兜底，所以主题换肤会自动跟随；所有动画都尊重 `prefers-reduced-motion`。

## 安装

**要求**

- Windows 10 / 11
- DSH Desktop **2.0.18**（解包安装，`resources\app` 下是可直接修改的 JS）
- PowerShell 5.1+（Windows 自带）
- DSH Desktop 至少启动过一次（`%USERPROFILE%\.dsh\profiles\desktop` 存在）
- 修改安装目录需要相应权限；装在 `Program Files` 下时请用管理员终端

```powershell
# 0) 取到本仓库
git clone https://github.com/tianshiemo7/dsh-boot-splash.git
cd dsh-boot-splash

# 1) 桌面外壳补丁：让原生启动窗口存在（默认只打印计划，-Yes 才写入）
powershell -ExecutionPolicy Bypass -File .\desktop\apply-desktop-patch.ps1
powershell -ExecutionPolicy Bypass -File .\desktop\apply-desktop-patch.ps1 -Yes

# 2) 插件：网页内浮层（junction + loader 行；默认 dry-run，-Apply 才写入）
powershell -ExecutionPolicy Bypass -File .\install\install-plugin.ps1
powershell -ExecutionPolicy Bypass -File .\install\install-plugin.ps1 -Apply
```

然后重启 DSH Desktop。两个脚本都是幂等的，可以重复运行；写入前会备份到 `.backup\<时间戳>\`，写入后自动校验（语法检查 + 锚点检查），失败会回滚。

**卸载**

```powershell
powershell -ExecutionPolicy Bypass -File .\install\uninstall-plugin.ps1 -Apply
powershell -ExecutionPolicy Bypass -File .\desktop\revert-desktop-patch.ps1
```

卸载会移除 loader 行和 junction，但 profile 的 `node_modules` 与 pnpm 元数据会保留（DSH 视为已安装，可正常启动）；想彻底清理可以删掉该 profile 的 `node_modules` 与 `pnpm-lock.yaml`。

**更新 DSH Desktop 之后**

应用更新会覆盖整个 `resources/app`，补丁随之丢失（插件还在 profile 里，但没有原生启动窗口，只剩网页内浮层）。重新跑一遍两个 `apply` 即可。新版本如果改了 JS 结构，锚点可能失配——那时需要 `node desktop\patch\gen-insertions.mjs` 重新生成插入点，或等仓库适配。

## 工作原理

<p align="center">
  <img src="design/architecture.svg" width="860" alt="启动时间线：prelude、host-boot、renderer 三段，以及原生启动窗口和网页内浮层各自覆盖的范围">
</p>

**① 原生启动窗口（桌面外壳补丁）**

补丁只做三件事，落在两个已有的 JS 文件里，另外新增一个启动窗口页（`lib/native-ui/startup-splash.html`）：

- 在 `lib/main.js` 的 `host-boot` 之前创建一个无边框启动窗口（460×230，居中，透明度/主题跟随系统），并启动进度读取；
- 在 `lib/host-process-entry.js` 里，每 120 ms 把 Host 里**真实的插件激活计数**写进 `%APPDATA%\DSH Desktop\startup-progress.jsonl`（`done/total` + 最近激活的插件名）；
- 主进程尾读这个文件（80 ms 一次），把里程碑映射成卡片状态：`正在准备服务 → 正在加载插件 96/180 → 正在打开窗口 → 正在加载界面`，并在真实窗口页面加载完成后关闭启动窗口。

补丁不改变 DSH 的启动流程、不阻塞任何阶段、不碰用户数据；它只是"在等待时多开一个窗口，并把已经存在的进度显示出来"。

**② 网页内浮层（DSH 插件）**

插件的 host half 通过 DSH 的 `webserver/index-inject` 表，把样式、卡片标记、驱动脚本、编排脚本四行注入到服务端返回的 `index.html` 里——于是浮层和文档一起绘制，早于 shell 模块，也早于任何前端插件。

浮层读取 shell 自己写在 `[data-dsh-boot-spinner]` 上的 `--dsh-boot-arc`（72°→288° 对应 0→100% 插件激活），再叠加 client half 上报的语义里程碑（连接就绪 / 会话就绪 / 工作区就绪）；当 React 应用真正接管 `#root`（shell 的 `[data-dsh-boot]` 被移除）时淡出并销毁。

**③ 进度不撒谎**

启动耗时波动很大（同一台机器 7–25 s），任何按时间估算的进度条都会在某次冷启动时"卡在 90% 假装快好了"。所以这里的进度只随真实事件推进：

```text
Host:  services ──► plugins 1/180 … 180/180 ──► ready
Main:  0.06 ──► 0.10 + 0.76 × (done/total) ──► 0.90 ──► 0.96
```

到 90% 之后会慢下来（"正在打开窗口 / 正在加载界面"），因为那一步是真的在等窗口和首帧，而不是假装。

**④ 失败、超时与旧数据**

- 启动失败进入恢复界面时，启动窗口立刻关闭，把屏幕让给官方错误界面；
- 网页内浮层一旦检测到 shell 的「Failed to load plugins / 插件加载失败」卡片，立即销毁，绝不遮挡错误信息；
- 45 s 仍无进展时，文案变成「启动时间较长，正在继续等待」；
- 上一次启动残留的进度文件不会被误读：新一轮启动会跳过文件里已有的历史行，并且只接受本轮 `services` 之后的 `ready`；
- 任何进度上报异常都被吞掉，最坏情况退化成里程碑进度，不会出现错误提示或空白。

## 兼容性与维护

| 项目 | 说明 |
|---|---|
| 支持的 DSH 版本 | 针对 **2.0.18** 的卸载版 JS 生成锚点；其他版本未验证 |
| 应用自动更新 | 覆盖 `resources/app`，需重跑 `desktop\apply-desktop-patch.ps1 -Yes` |
| 插件安装位置 | 以 junction 指向本仓库目录；**不要移动/删除仓库目录**，要搬先卸载 |
| 启动路径 | 只覆盖默认的隔离 Host 模式（`DSH_DESKTOP_ISOLATED_HOST` 未设置）；`=0` 的内进程模式没有原生窗口，网页内浮层仍然工作 |
| 平台 | 仅 Windows（桌面补丁依赖 Electron 主进程与 Windows 窗口行为） |

本项目不是 DeepSeek 官方项目，也不修改任何官方安装包内容以外的用户数据；对 `resources/app` 的修改属于非官方手段，升级后需要重新应用。

## 配置：路径与环境变量

所有脚本都接受显式参数，其次读环境变量，最后探测常见安装位置——不写死某台机器的路径：

| 目标 | 参数 | 环境变量 | 自动探测 |
|---|---|---|---|
| DSH 安装的 `resources\app` | `-AppRoot` | `DSH_DESKTOP_APP` | `%ProgramFiles%\DSH Desktop\resources\app`、`%LOCALAPPDATA%\Programs\DSH Desktop\resources\app`、`D:\DSH\DSH Desktop\resources\app` |
| DSH Desktop 可执行文件 | `-AppExe` | `DSH_DESKTOP_EXE` | 由 app root 反推 |
| node.exe（语法检查 / 单测） | `-NodeExe` | `DSH_NODE` | DSH 自带运行时 `~\.dsh\dsh-runtimes\*\dependencies\node\bin\node.exe`，其次 `PATH` |
| profile 目录 | `-ProfileDir` | — | `%USERPROFILE%\.dsh\profiles\desktop` |

安装位置不标准时，先设置 `DSH_DESKTOP_APP` 再运行脚本。

## 已知限制

- 只覆盖默认隔离 Host 路径；`profile-composition` 阶段的 pnpm 依赖迁移（首次安装或迁移 profile 时可能几十秒）不在覆盖范围内。
- 桌面补丁绑定 2.0.18 的 JS 结构；DSH 升级后可能需要重新生成插入点。
- 启动窗口是普通窗口（不置顶、不抢焦点）。从其他全屏/置顶窗口里启动时，Windows 前台锁可能让它先出现在后面，点一下任务栏即可到最前。
- 进度条是里程碑式的：Host 侧任何异常都会让它退化成"服务 → 打开窗口 → 加载界面"三段，而不是精确百分比。
- 仅 Windows；不涉及 macOS / Linux 的 Electron 窗口差异。

## 常见问题

**会拖慢启动吗？**
不会。原生窗口是异步创建的，进度读取是每 80 ms 读一个几百字节的 JSONL；Host 侧只做一次 `loader.entries()` 快照并写文件。补丁不改变任何启动阶段的顺序或等待。

**会收集数据吗？**
不会。没有网络请求，没有遥测；只写一个本地进度文件 `%APPDATA%\DSH Desktop\startup-progress.jsonl`，每轮启动覆盖。

**为什么不能只用插件显示原生窗口？**
因为插件跑在 Host 子进程里，窗口出现之前 Host 没有 `BrowserWindow` 可用；而窗口是主进程创建的。所以"窗口出现前"这一段必须由桌面外壳补丁负责，"窗口出现后"才是插件的地盘。

**为什么进度条到 90% 会停一下？**
那是「正在打开窗口 / 正在加载界面」两个真实里程碑：主进程已经拿到 Host 的完成信号，正在创建并绘制真正的窗口。这一段通常不到 3 秒。

**之前版本启动页只闪 1 秒？**
旧版启动留下的进度文件末尾有 `ready` 行，新启动时被当成当前轮的结束信号。现在启动瞬间会跳过文件里已有的历史行，`ready` 只推进到「正在打开窗口」，最终由页面加载完成交接。

**支持 macOS / Linux 吗？**
不支持。补丁依赖 Electron 主进程的实现细节和 Windows 的窗口行为，其他平台需要单独适配。

## 项目结构

```text
dsh-boot-splash/
  assets/                       视觉与行为的唯一来源
    splash.css                  卡片样式（DSH 令牌 + 兜底，深浅色自动）
    splash.fragment.html        卡片标记
    splash-driver.js            与宿主无关的状态驱动（set / finish / destroy）
    splash.inpage.js            网页内编排（读 --dsh-boot-arc、监听 app commit）
    splash.window.js            原生启动窗口页脚本（__DSHS_WINDOW__ API）
  scripts/build-assets.mjs      生成 lib/splash-assets.js 与 desktop/startup-splash.html
  scripts/dsh-env.ps1           安装位置 / node 解析
  lib/index.js                  插件 host half：注册 webserver/index-inject 行
  lib/client.js                 插件 client half：语义里程碑 + app commit 后隐藏
  desktop/apply-desktop-patch.ps1    应用桌面外壳补丁（备份 + 校验 + 失败回滚）
  desktop/revert-desktop-patch.ps1   还原
  desktop/verify-patch.ps1           体检（35 项）
  desktop/patch/                     锚点插入器与生成好的插入清单
  install/install-plugin.ps1         安装插件到 profile
  install/uninstall-plugin.ps1       卸载
  design/                      手写 SVG 预览 + 实时 CSS 预览页（GitHub Pages）
  verify/                      隔离实例 / CDP / 注入 / 进度读取的验证工具
  package.json / cordis.patch.yml
```

## 开发与验证

```powershell
npm run build          # 由 assets/ 重新生成注入产物
npm run test:tail      # 进度文件尾读单测
npm run test:inject    # 用官方 webserver 渲染器验证注入管线
npm run verify:patch   # 检查已应用的补丁（35 项）
```

`verify\start-sandbox.ps1` 会用一个隔离的 `DSH_HOME` + `--user-data-dir` 启动第二个 DSH 实例并截图，不会碰你正在使用的实例；配合 `verify\cdp-inspect.mjs` 可以直接从渲染进程读 DOM 探针。

## English

A startup splash for **DeepSeek Harness Desktop 2.0.18**. While the app mounts its plugin tree in an isolated Host process it shows no window at all — measured 7–25 s on one machine. This project covers that gap with two surfaces that share one visual language:

1. a **native splash window** created by a small patch to the installed Electron shell (before `host-boot`), driven by the Host's *real* plugin-activation counts written to a local JSONL sidecar;
2. an **in-page overlay** from a regular DSH plugin, injected into the served `index.html` so it paints with the document, then hands off when the React app commits.

No telemetry, no network calls; progress is milestone-based, never a time estimate. Install:

```powershell
git clone https://github.com/tianshiemo7/dsh-boot-splash.git
cd dsh-boot-splash
powershell -ExecutionPolicy Bypass -File .\desktop\apply-desktop-patch.ps1 -Yes
powershell -ExecutionPolicy Bypass -File .\install\install-plugin.ps1 -Apply
```

Restart DSH Desktop. Uninstall with `install\uninstall-plugin.ps1 -Apply` and `desktop\revert-desktop-patch.ps1`. Windows only; app updates overwrite `resources/app` and require re-applying the patch. Windows 10/11, PowerShell 5.1+, DSH Desktop 2.0.18 with an unpacked `resources\app`.

## 许可

[MIT](LICENSE) © 2026 tianshiemo7

本项目非 DeepSeek 官方项目；`DeepSeek Harness`、`DSH` 等名称属于其各自所有者。
