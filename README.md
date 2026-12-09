# dsh-boot-splash — DSH 启动动画 / 启动进度

> **English** — A startup splasher for DeepSeek Harness Desktop 2.0.18. The desktop app shows nothing for the 7–25 s it spends mounting its plugin tree in an isolated Host process before any window exists. This project fills that gap with two pieces that share one visual language: (1) a tiny patch to the installed Electron shell that shows a native splash window from the first second and drives it with the Host's *real* plugin-activation progress, and (2) a regular DSH plugin that paints the same card inside the served Web GUI (first paint, before the shell module) and hands off when the React app commits. Everything is reversible: `desktop\revert-desktop-patch.ps1` and `install\uninstall-plugin.ps1`.

给 **DeepSeek Harness Desktop 2.0.18** 加的启动动画：点开 DSH 立刻出现一张与当前界面同风格的启动卡片，带进度条、当前加载项、已用时间；界面可用后淡出。

## 为什么需要两个部分

本机实测（`%APPDATA%\DSH Desktop\lifecycle-events\startup.jsonl`）：

| 阶段 | 耗时 | 用户看到什么 |
|---|---|---|
| electron-ready / shell-environment / runtime-bootstrap / profile-selection / profile-composition | ≈ 0.6 s | 无窗口 |
| **host-boot**（隔离 Host 子进程挂载整棵插件树） | **7–25 s（本机实测 18.4 s）** | **无窗口，完全无反馈** |
| renderer-startup（建窗口 → 显示 → 加载页面） | ≈ 2.6 s | 0.6 s 空白窗口 + 内置「HARNESS + 转圈」卡片 |
| health-commit | ≈ 0.05 s | 界面 |

关键约束：那 7–25 s 发生在 Electron 的 **utilityProcess**（隔离 Host 子进程）里——它没有 `BrowserWindow`/`electron` 模块，任何 Cordis 插件（包括用户 profile patch 里插入的插件）都无法在窗口出现前显示任何东西。所以：

- **DSH 插件** `dsh-boot-splash`（装在 profile 里）负责**窗口出现之后**的部分：网页内启动浮层，首帧即绘制，接管到界面可用。
- **桌面外壳补丁**（改 `resources/app` 两个 JS 文件 + 新增一个 HTML）负责**窗口出现之前**的部分：启动即弹出的原生启动窗口，覆盖全部静默阶段，并在主窗口出现、页面绘制的瞬间交出控制权。

两者共用同一套 CSS/标记，视觉与节奏连续，交接几乎不可见。

## 组成

```
dsh-boot-splash/
  assets/                     视觉与行为的唯一来源
    splash.css                卡片样式（DSH 令牌 + 兜底；深浅色自动）
    splash.fragment.html      卡片标记
    splash-driver.js          与宿主无关的状态驱动（set/finish/destroy）
    splash.inpage.js          网页内编排（读 shell 的 --dsh-boot-arc、监听 app commit）
    splash.window.js          原生启动窗口页脚本（__DSHS_WINDOW__ API）
  scripts/build-assets.mjs    生成下面两个产物
  scripts/dsh-env.ps1         安装位置 / node 的解析（DSH_DESKTOP_APP、DSH_NODE 等）
  lib/splash-assets.js        ← 生成：CSS/标记/脚本字符串，供 host half 注入
  desktop/startup-splash.html ← 生成：原生启动窗口页
  lib/index.js               插件 host half：注册 webserver/index-inject 行
  lib/client.js              插件 client half：语义里程碑 + app commit 后隐藏
  package.json / cordis.patch.yml
  install/install-plugin.ps1     安装插件到 profile（junction + loader 行）
  install/uninstall-plugin.ps1   卸载
  desktop/apply-desktop-patch.ps1    打桌面外壳补丁（备份 + 语法校验 + 失败回滚）
  desktop/revert-desktop-patch.ps1   还原
  desktop/verify-patch.ps1           体检（35 项）
  desktop/patch/*                    锚点插入器（gen-insertions.mjs 重新生成）
  verify/                        隔离实例 / CDP / 注入 / 旁车验证工具
  design/preview.png             视觉稿
```

本地开发时还会有 `.tmp\`（验证产物）、`.backup\`（补丁备份）、`desktop\.state\`（补丁 manifest）、`recon\`（调研证据，含行号引用）——这些都在 `.gitignore` 里，不会提交。

### 进度从哪里来（不撒谎）

- 原生启动窗口：主进程在 `host-boot` 前创建窗口；Host 子进程里的补丁每 120 ms 把真实激活进度写进 `%APPDATA%\DSH Desktop\startup-progress.jsonl`（`stage=services|plugins|ready`、`done/total`、最近一个激活的插件名），主进程尾读并映射为进度条与文案：
  `正在准备服务 → 正在加载插件 42/180 · @deepseek-ai/dsh-llm-deepseek → 正在打开窗口 → 正在加载界面`。
  不按时间估算百分比（实测启动波动 3.5 倍，按时间估算必然骗人），进度只随真实里程碑推进。
- 网页内浮层：读 shell 自己的插件激活进度（`--dsh-boot-arc`，72°→288° 映射 0→100%），再由 client half 依次上报 `已连接 → 会话就绪 → 工作区就绪`，最后在 React app commit（`#root > [data-dsh-boot]` 被移除且 root 有子节点）时淡出 260 ms。
- 旧版启动进度文件不会被误读：新的启动会跳过启动瞬间文件里已有的历史行，且只有本轮的 `services` 之后才接受 `ready`。

### 视觉

沿用官方启动卡片语言：`HARNESS` 字标（16px/600/字距 .08em）、2px 进度条、蓝色小圆点 + 当前动作、等宽已用时间、三段阶段导轨（服务/插件/界面）。动效为字标呼吸、进度条推进 + 高光扫过、未知进度扫掠段、圆点脉冲，全部尊重 `prefers-reduced-motion`。颜色走 `--dsw-alias-*` 令牌（Phase 0 用 `--dsh-boot-bg` 兜底），深入浅出自动跟随 DSH 主题。

见 `design/preview.png`。

## 安装 / 卸载

> 需要 Windows PowerShell 5.1+；脚本默认 dry-run，`-Apply` / `-Yes` 才写。

```powershell
# 1) 桌面外壳补丁（已在本机应用过；应用更新后需重跑）
powershell -ExecutionPolicy Bypass -File desktop\apply-desktop-patch.ps1            # 看计划
powershell -ExecutionPolicy Bypass -File desktop\apply-desktop-patch.ps1 -Yes       # 应用

# 2) 插件（已装到 profile：junction + loader 行）
powershell -ExecutionPolicy Bypass -File install\install-plugin.ps1                 # 看计划
powershell -ExecutionPolicy Bypass -File install\install-plugin.ps1 -Apply          # 安装

# 卸载
powershell -ExecutionPolicy Bypass -File install\uninstall-plugin.ps1 -Apply
powershell -ExecutionPolicy Bypass -File desktop\revert-desktop-patch.ps1
```

**应用自动更新会覆盖 `resources/app`**（补丁丢失，插件仍在 profile 里但不再有原生启动窗口）。更新后重新跑两个 `apply` 即可；`desktop\verify-patch.ps1` 用来体检。卸载插件后 profile 里会留下 `node_modules` 与 pnpm 元数据（DSH 视为已 materialize，可正常启动；想彻底清理可删掉该 profile 的 `node_modules`/`pnpm-lock.yaml`）。

插件以 `junction` 指向本仓库目录，所以**不要移动/删除当前仓库目录**；需要搬走先运行卸载脚本。

### 路径与环境变量

脚本不会写死某台机器的安装位置，按以下顺序解析：

| 目标 | 参数 | 环境变量 | 自动探测 |
|---|---|---|---|
| DSH 安装的 `resources/app` | `-AppRoot` | `DSH_DESKTOP_APP` | `%ProgramFiles%\DSH Desktop\resources\app`、`%LOCALAPPDATA%\Programs\DSH Desktop\resources\app`、`D:\DSH\DSH Desktop\resources\app` |
| DSH Desktop 可执行文件 | `-AppExe` | `DSH_DESKTOP_EXE` | 由 app root 反推 |
| node.exe（语法检查/单测） | `-NodeExe` | `DSH_NODE` | DSH 自带运行时 `~\.dsh\dsh-runtimes\*\dependencies\node\bin\node.exe`，其次 PATH 上的 `node` |
| profile 目录 | `-ProfileDir` | — | `%USERPROFILE%\.dsh\profiles\desktop` |

如果安装位置不标准，先设置 `DSH_DESKTOP_APP` 再跑所有脚本。

## 验证

隔离验证工具不会碰你正在跑的 DSH：用 `DSH_HOME` + `--user-data-dir` 起第二个实例，克隆 profile（跳过 junction，重建链接与 pnpm 元数据），播种 profile 选择/Setup Wizard/偏好标记，然后截图 + 记录生命周期证据。

```powershell
powershell -ExecutionPolicy Bypass -File verify\start-sandbox.ps1 -DurationSec 45 -FrameIntervalMs 350
```

可加 `-ExtraArgs '--remote-debugging-port=9333'`，配合 `node verify\cdp-inspect.mjs --port 9333` 直接从渲染进程取 DOM 探针与截图（窗口层级/置顶在验证里不起作用）：

- `splash-window` 页：`window.__DSHS_WINDOW__` 存在，`[data-dshs]` 卡片随 `status/progress/step` 变化；
- `app-page`：`window.__DSHS_PAGE__` 存在，`hasOurStyle=true`，`[data-dshs]` 在 app commit 后消失（`splashFinishing=true`）。

启动证据看 `.tmp\dsh-splash-test\user-data\lifecycle-events\startup.jsonl` 与 `logs\host\dsh-*.log`。

## 验证结果（本机）

- `desktop\verify-patch.ps1`：**PATCH VERIFIED — 35/35 项通过**（标记成对、插入代码存在、锚点未破坏、资源 hash、两个文件 `node --check`）。
- 隔离实例（克隆 profile + 独立 `DSH_HOME`/`--user-data-dir`）：启动窗口在 host-boot 开始处出现，窗口枚举到 944×479 物理像素、居中；卡片截图见 `design/verify-splash.png`（状态「正在准备服务」，进度 0.06，已用 3.4s）；主窗口出现后启动窗口关闭，无“无启动页的空白段”。生命周期证据 `verify/evidence/startup.jsonl`。
- DevTools 协议探针（`verify/evidence/cdp-probe.jsonl`）：启动窗口页 `window.__DSHS_WINDOW__` 存在、`status/progress` 随阶段变化；应用页 `hasOurStyle=true`（注入生效），app commit 后浮层被移除。
- 进度旁车管线单测 `verify/tail-test.mjs`（`verify/evidence/tail-test.txt`，`OK`）：旧启动残留的 `ready` 行**不会**提前关闭启动窗口；新一轮 `services → plugins 0/1 → plugins 163/180 @deepseek-ai/dsh-tool-session-query → 打开窗口(0.9)` 全部正确映射；`ready` 不再越权关闭，最终由 mount 交接。
- 注入管线单测 `verify/inject-test.mjs`（`INJECTION VERIFIED`，产物 `verify/evidence/injected-index.html`）：用**官方 webserver 渲染器**把插件的 4 行注入渲染进真实 `index.html`——样式进 `<head>`、标记与两个脚本进 `<body>` 且顺序正确、`#root` 与原模块入口保持原样、只有一份 splash 根节点。
- 真实 profile（`~\.dsh\profiles\desktop`）：junction 指向本目录、loader 行已写入、pnpm 元数据已 materialize（下次启动跳过依赖迁移）；`%APPDATA%\DSH Desktop` 无残留进度文件。
- 插件包从 profile 可解析：`import('dsh-boot-splash')` → `{name:'boot-splash', inject:['webServer'], apply}`。

## 已知限制

- 只覆盖默认的隔离 Host 路径（`DSH_DESKTOP_ISOLATED_HOST` 未设置）。`=0` 的内进程模式不会创建原生启动窗口，网页内浮层仍然工作。
- 桌面补丁按 2.0.18 的卸载版 JS 锚点生成；换版本先 `node desktop\patch\gen-insertions.mjs` 重新生成，再 apply。
- 启动窗口只在 `host-boot` 阶段创建；`profile-composition` 里的 pnpm 依赖迁移（首次安装/迁移时可能几十秒）不覆盖。本机已提前 materialize，因此不会触发。
- 若 Host 侧进度上报失败（任何异常都被吞掉），原生启动窗口退化为里程碑进度（服务 → 打开窗口 → 加载界面），不会出现空白或报错。
- 启动失败/进入恢复窗口时，启动窗口立即关闭让位给官方错误界面；45 s 仍无进展时文案会变成「启动时间较长，正在继续等待」。
- 检测 `prefers-reduced-motion` 时关闭所有动画。
- 启动窗口是普通窗口（不置顶、不抢焦点）：从别的全屏/置顶窗口里启动时，Windows 前台锁可能让它先出现在后面，点一下任务栏即到前面。

## 修复记录

- **启动页只闪 ~1 秒**：旧启动留下的进度旁车末尾有 `stage:"ready"`，尾读逻辑在新一轮启动时把它当成当前轮的结束信号，导致启动窗口立刻关闭。修复：启动瞬间跳过文件里已有的历史行（并在文件被 Host 截断后正确重置行号）；同时修掉分号空行造成的 off-by-one（后半段 `plugins` 行会被跳过）；`ready` 只推进到「正在打开窗口」而不关闭，最终由主窗口页面加载完成时交接。单测见 `verify/tail-test.mjs`。
