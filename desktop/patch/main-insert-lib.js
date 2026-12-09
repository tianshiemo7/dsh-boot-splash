/* dsh-boot-splash — Electron MAIN-process startup splash.
 *
 * Inject verbatim into app/lib/main.js at module scope (the patch generator puts
 * `/* dsh-boot-splash:begin helpers *\/` … `/* dsh-boot-splash:end helpers *\/`
 * around it, right after main.js's `from "electron"` import line).
 *
 * Everything here is deliberately dependency-free: it may only use symbols that
 * main.js ALREADY has in scope, plus the single `nativeTheme` import that the
 * same injected block adds. Verified against the shipped 2.0.18 bundle:
 *
 *   lib/main.js:20  import { … x as revealApplication, y as createDesktopLocalWindow } from "./electron-runtime-Be7e-XQ5.js"
 *   lib/main.js:37  import { app, crashReporter, dialog, safeStorage, screen, session, shell, utilityProcess } from "electron"
 *   lib/main.js:25  fileURLToPath            (node:url)
 *   lib/main.js:27  readFileSync, statSync   (node:fs)
 *   lib/main.js:28  join                     (node:path)
 *   screen                                   (electron, lib/main.js:37)
 *
 * Design rules:
 *   - NOTHING in this file may throw into main.js: every entry point is wrapped.
 *   - The window is created hidden, revealed on `ready-to-show`, and never takes
 *     focus away from a later real window (no alwaysOnTop, no parent/modal).
 *   - The page is a strict-CSP local document with no preload; state is pushed
 *     with webContents.executeJavaScript (the same mechanism the shipped
 *     renderer surface watchdog already uses, see src/renderer-surface-watchdog.ts).
 */

import { nativeTheme as __dshsNativeTheme } from "electron";

/** The live splash handle; `null` until the host-boot arm creates it. */
let __dshsSplash = null;

/** lib/native-ui/startup-splash.html next to the injected main.js. */
const __dshsSplashPath = fileURLToPath(new URL("./native-ui/startup-splash.html", import.meta.url));

/** Splash copy. The page itself defaults to Chinese, so `zh` is the safe default. */
const __dshsCopy = {
  zh: {
    launch: "正在启动",
    services: "正在准备服务",
    plugins: "正在加载插件",
    pluginsDetail: function (done, total, name) {
      const counter = total > 0 ? String(done) + "/" + String(total) : "";
      const label = name ? String(name) : "";
      if (counter && label) return counter + "  " + label;
      return counter || label;
    },
    window: "正在打开窗口",
    ui: "正在加载界面",
    ready: "即将就绪",
  },
  en: {
    launch: "Starting",
    services: "Preparing services",
    plugins: "Loading plugins",
    pluginsDetail: function (done, total, name) {
      const counter = total > 0 ? String(done) + "/" + String(total) : "";
      const label = name ? String(name) : "";
      if (counter && label) return counter + "  " + label;
      return counter || label;
    },
    window: "Opening window",
    ui: "Loading interface",
    ready: "Almost ready",
  },
};

/** Pick the copy table for a Desktop locale ('zh' | 'en' | undefined). */
function __dshsStrings(locale) {
  try {
    return String(locale || "").toLowerCase().indexOf("zh") === 0 ? __dshsCopy.zh : __dshsCopy.en;
  } catch {
    return __dshsCopy.en;
  }
}

/** Current OS theme as the splash wants it ('dark' | 'light' | null when unknown). */
function __dshsTheme() {
  try {
    if (__dshsNativeTheme && typeof __dshsNativeTheme.shouldUseDarkColors === "boolean") {
      return __dshsNativeTheme.shouldUseDarkColors ? "dark" : "light";
    }
  } catch {}
  return null;
}

/** Native window background that matches the page's first paint. */
function __dshsBackground(theme) {
  return theme === "dark" ? "#151517" : "#ffffff";
}

/** Top-left corner that centers `width`×`height` on the primary display's work area. */
function __dshsCenterOnWorkArea(width, height) {
  try {
    const area = screen.getPrimaryDisplay().workArea;
    const x = Math.round(area.x + (area.width - width) / 2);
    const y = Math.round(area.y + (area.height - height) / 2);
    if (isFinite(x) && isFinite(y)) return { x: x, y: y };
  } catch {}
  return {};
}

/** A do-nothing handle so call sites never need to null-check the result. */
function __dshsNoopSplash() {
  return {
    window: null,
    set: function () {},
    finish: function () {},
    destroy: function () {},
    attachMount: function () {},
    tailStart: function () {},
    isClosed: function () { return true; },
  };
}

/**
 * Create the splash window and its progress plumbing.
 *
 * @param options { locale?: 'zh'|'en', userDataDir?: string }
 * @returns a handle: { window, set(patch), finish(), destroy(), attachMount(task), tailStart(dir), isClosed() }
 */
function openDshSplash(options) {
  let window = null;
  let closed = false;
  let pageReady = false;
  let queue = [];
  let tail = null;
  let themeListener = null;
  let pagePollTimer = null;
  let revealTimer = null;
  let settleTimer = null;
  let finishTimer = null;
  const strings = __dshsStrings(options && options.locale);
  const theme = __dshsTheme();
  const startedAt = Date.now();
  const width = 460;
  const height = 230;

  const exec = function (code) {
    try {
      if (closed || window === null || window.isDestroyed()) return;
      const contents = window.webContents;
      if (!contents || contents.isDestroyed()) return;
      void contents.executeJavaScript(code, true).catch(function () {});
    } catch {}
  };

  const send = function (patch) {
    let literal = "null";
    try {
      literal = JSON.stringify(patch);
    } catch {
      return;
    }
    exec(
      "(function(){try{var w=window.__DSHS_WINDOW__;if(!w||typeof w.set!=='function')return false;w.set(" +
        literal +
        ");return true}catch(e){return false}})()",
    );
  };

  const push = function (patch) {
    try {
      if (closed) return;
      if (!pageReady) {
        if (queue.length < 48) queue.push(patch);
        return;
      }
      send(patch);
    } catch {}
  };

  const flush = function () {
    const pending = queue;
    queue = [];
    for (let i = 0; i < pending.length; i++) send(pending[i]);
  };

  const markPageReady = function () {
    try {
      if (pageReady || closed) return;
      pageReady = true;
      if (pagePollTimer !== null) {
        clearInterval(pagePollTimer);
        pagePollTimer = null;
      }
      flush();
    } catch {}
  };

  const probePage = function () {
    try {
      if (closed || pageReady || window === null || window.isDestroyed()) return;
      const contents = window.webContents;
      if (!contents || contents.isDestroyed()) return;
      void contents
        .executeJavaScript("typeof window.__DSHS_WINDOW__ === 'object' && window.__DSHS_WINDOW__ !== null", true)
        .then(function (ready) {
          if (ready === true) markPageReady();
        })
        .catch(function () {});
    } catch {}
  };

  const cleanup = function () {
    try {
      if (pagePollTimer !== null) clearInterval(pagePollTimer);
    } catch {}
    pagePollTimer = null;
    try {
      if (revealTimer !== null) clearTimeout(revealTimer);
    } catch {}
    revealTimer = null;
    try {
      if (settleTimer !== null) clearTimeout(settleTimer);
    } catch {}
    settleTimer = null;
    try {
      if (finishTimer !== null) clearTimeout(finishTimer);
    } catch {}
    finishTimer = null;
    try {
      if (tail) tail.stop();
    } catch {}
    tail = null;
    try {
      if (themeListener && __dshsNativeTheme && typeof __dshsNativeTheme.removeListener === "function") {
        __dshsNativeTheme.removeListener("updated", themeListener);
      }
    } catch {}
    themeListener = null;
  };

  const destroy = function () {
    try {
      if (closed) return;
      closed = true;
      cleanup();
      if (window !== null && !window.isDestroyed()) window.destroy();
    } catch {}
  };

  const finish = function () {
    try {
      if (closed) return;
      if (finishTimer !== null) return;
      if (pageReady) send({ progress: 1, done: true, status: strings.ready });
      exec(
        "(function(){try{var w=window.__DSHS_WINDOW__;if(w&&typeof w.finish==='function'){w.finish();return true}return false}catch(e){return false}})()",
      );
      // The page fades for 280 ms; destroy after that so the window is gone by
      // the time the real application window paints.
      finishTimer = setTimeout(function () {
        try {
          destroy();
        } catch {}
      }, pageReady ? 420 : 80);
      if (finishTimer && typeof finishTimer.unref === "function") finishTimer.unref();
    } catch {
      try {
        destroy();
      } catch {}
    }
  };

  try {
    window = createDesktopLocalWindow({
      partition: "dsh-startup-splash",
      title: "DeepSeek Harness",
      ...auxiliaryWindowChromeOptions(process.platform, false),
      ...__dshsCenterOnWorkArea(width, height),
      width: width,
      height: height,
      useContentSize: true,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      closable: false,
      alwaysOnTop: false,
      skipTaskbar: false,
      show: false,
      autoHideMenuBar: true,
      backgroundColor: __dshsBackground(theme),
    });
    window.accessibleTitle = "DeepSeek Harness";
    try {
      window.removeMenu();
    } catch {}
  } catch {
    return __dshsNoopSplash();
  }

  try {
    window.once("ready-to-show", function () {
      try {
        if (closed || window === null || window.isDestroyed()) return;
        revealApplication(window);
      } catch {}
    });
    // Belt and braces: a page that never reports ready-to-show must not leave an
    // invisible splash blocking the user's understanding of the launch.
    revealTimer = setTimeout(function () {
      try {
        if (closed || window === null || window.isDestroyed() || window.isVisible()) return;
        revealApplication(window);
      } catch {}
    }, 1500);
    if (revealTimer && typeof revealTimer.unref === "function") revealTimer.unref();
    window.webContents.on("dom-ready", probePage);
    window.webContents.on("did-finish-load", probePage);
    window.on("closed", function () {
      try {
        cleanup();
      } catch {}
      closed = true;
    });
  } catch {}

  try {
    pagePollTimer = setInterval(probePage, 40);
    if (pagePollTimer && typeof pagePollTimer.unref === "function") pagePollTimer.unref();
  } catch {}

  try {
    void window
      .loadFile(__dshsSplashPath, {
        query: {
          theme: theme === "dark" ? "dark" : "light",
          startedAt: String(startedAt),
        },
      })
      .catch(function () {
        try {
          if (!closed && window !== null && !window.isDestroyed()) revealApplication(window);
        } catch {}
      });
  } catch {
    try {
      if (window !== null && !window.isDestroyed()) revealApplication(window);
    } catch {}
  }

  try {
    if (__dshsNativeTheme && typeof __dshsNativeTheme.on === "function") {
      themeListener = function () {
        try {
          push({ theme: __dshsTheme() === "dark" ? "dark" : "light" });
        } catch {}
      };
      __dshsNativeTheme.on("updated", themeListener);
    }
  } catch {}

  push({ status: strings.launch, step: "engine" });

  return {
    window: window,
    set: function (patch) {
      try {
        push(patch);
      } catch {}
    },
    finish: function () {
      try {
        finish();
      } catch {}
    },
    destroy: function () {
      try {
        destroy();
      } catch {}
    },
    /**
     * The real window is being built: show the "window/ui" milestone now and
     * finish the splash as soon as `mountTask` settles (page-load complete).
     */
    attachMount: function (mountTask) {
      try {
        if (closed) return;
        push({ progress: 0.9, step: "ui", status: strings.window });
        if (mountTask && typeof mountTask.then === "function") {
          const settle = function () {
            try {
              if (closed) return;
              push({ progress: 0.96, step: "ui", status: strings.ui });
              if (settleTimer === null) {
                settleTimer = setTimeout(function () {
                  try {
                    finish();
                  } catch {}
                }, 180);
                if (settleTimer && typeof settleTimer.unref === "function") settleTimer.unref();
              }
            } catch {}
          };
          void mountTask.then(settle, settle);
        }
      } catch {}
    },
    /** Tail the Host's JSONL progress sidecar for this userData directory. */
    tailStart: function (userDataDir) {
      try {
        if (closed || typeof userDataDir !== "string" || userDataDir === "") return;
        if (tail) tail.stop();
        tail = __dshsTailProgress(userDataDir, strings, push, finish);
      } catch {}
    },
    isClosed: function () {
      return closed;
    },
  };
}

/**
 * Follow `<userDataDir>/startup-progress.jsonl`, written by the patched Host.
 *
 * Line shape: {"t":<ms>,"seq":<n>,"stage":"services|plugins|window|ui|ready",
 *              "done":<int>,"total":<int>,"name":"<loader entry name>"}
 *
 * Tolerates: missing file, truncation (the Host truncates per boot), partial
 * trailing lines, malformed JSON, and a growing file. Never throws.
 */
function __dshsTailProgress(userDataDir, strings, push, finish) {
  let file = "";
  try {
    file = join(userDataDir, "startup-progress.jsonl");
  } catch {
    return { stop: function () {} };
  }

  let timer = null;
  let stopped = false;
  let finished = false;
  let lastSize = -1;
  let seenLines = 0;
  let progress = 0;
  let sawServices = false;
  const maxBytes = 256 * 1024;

  // A previous boot leaves this sidecar behind, still carrying its terminal
  // line. Replaying it would finish the splash within one poll of creation
  // (the "loading page flashes for a second" bug), so start after everything
  // already on disk and let the Host's own truncate+rewrite restart the feed.
  try {
    const existing = statSync(file);
    if (existing.isFile() && existing.size > 0) {
      const text = readFileSync(file, "utf8");
      seenLines = text.split("\n").filter(function (line) { return line !== ""; }).length;
      lastSize = existing.size;
    }
  } catch {}

  const advance = function (next) {
    if (typeof next !== "number" || !isFinite(next)) return null;
    const clamped = next < 0 ? 0 : next > 1 ? 1 : next;
    if (clamped < progress) return null;
    progress = clamped;
    return clamped;
  };

  const finishOnce = function () {
    try {
      if (finished) return;
      finished = true;
      finish();
    } catch {}
  };

  const apply = function (record) {
    try {
      if (!record || typeof record !== "object") return;
      const stage = typeof record.stage === "string" ? record.stage : "";
      if (stage === "services") {
        sawServices = true;
        const next = advance(0.06);
        if (next !== null) push({ progress: next, step: "engine", status: strings.services });
        return;
      }
      if (stage === "plugins") {
        const rawTotal = Number(record.total);
        const rawDone = Number(record.done);
        const total = rawTotal > 0 && isFinite(rawTotal) ? Math.floor(rawTotal) : 0;
        let done = rawDone > 0 && isFinite(rawDone) ? Math.floor(rawDone) : 0;
        if (total > 0 && done > total) done = total;
        const ratio = total > 0 ? done / total : 0;
        const next = advance(0.1 + 0.76 * ratio);
        if (next === null) return;
        const name = typeof record.name === "string" ? record.name : "";
        push({
          progress: next,
          step: "plugins",
          status: strings.plugins,
          detail: strings.pluginsDetail(done, total, name),
        });
        return;
      }
      if (stage === "window") {
        const next = advance(0.9);
        if (next !== null) push({ progress: next, step: "ui", status: strings.window });
        return;
      }
      if (stage === "ui") {
        const next = advance(0.96);
        if (next !== null) push({ progress: next, step: "ui", status: strings.ui });
        return;
      }
      if (stage === "ready") {
        // The Host tree is settled, but the real window does not exist yet.
        // Advancing to the "opening window" milestone keeps the splash up until
        // attachMount() finishes it after page load — never a splash-less gap.
        if (sawServices) {
          const next = advance(0.9);
          if (next !== null) push({ progress: next, step: "ui", status: strings.window });
        }
        return;
      }
    } catch {}
  };

  const poll = function () {
    if (stopped) return;
    let text = "";
    try {
      const stats = statSync(file);
      if (!stats.isFile()) return;
      if (stats.size === 0) {
        lastSize = 0;
        return;
      }
      if (stats.size < lastSize) seenLines = 0; // the Host truncated it again
      lastSize = stats.size;
      if (stats.size > maxBytes) seenLines = 0; // cap memory: re-read from the head
      text = readFileSync(file, "utf8");
    } catch {
      return;
    }
    let lines;
    try {
      lines = text.split("\n");
    } catch {
      return;
    }
    if (lines.length === 0) return;
    // split("\n") leaves exactly one trailing element that is not a complete
    // record: the empty string after a final newline, or a partially written
    // last line. Dropping it is what keeps seenLines aligned across appends.
    lines.pop();
    if (lines.length < seenLines) seenLines = 0;
    const first = seenLines < 0 ? 0 : seenLines;
    for (let index = first; index < lines.length; index++) {
      const line = lines[index];
      if (line === "") continue;
      let record = null;
      try {
        record = JSON.parse(line);
      } catch {
        continue; // garbage line: ignore
      }
      apply(record);
      if (finished) break;
    }
    seenLines = lines.length;
  };

  try {
    timer = setInterval(poll, 80);
    if (timer && typeof timer.unref === "function") timer.unref();
  } catch {}
  // First read immediately so a fast boot does not wait a full tick.
  try {
    poll();
  } catch {}

  return {
    stop: function () {
      try {
        stopped = true;
        if (timer !== null) clearInterval(timer);
        timer = null;
      } catch {}
    },
  };
}

/** Install `handle` as the live splash; destroys a previous one. Never throws. */
function __dshsSetSplash(handle) {
  try {
    if (__dshsSplash) {
      try {
        __dshsSplash.destroy();
      } catch {}
    }
    __dshsSplash = handle && typeof handle.set === "function" ? handle : null;
  } catch {}
  return __dshsSplash;
}

/** Forward a patch to the live splash; no-op when there is none. Never throws. */
function __dshsSplashSet(patch) {
  try {
    if (__dshsSplash) __dshsSplash.set(patch);
  } catch {}
}

/** Attach the real-window mount task so the splash hands off on settle. */
function __dshsSplashAttachMount(mountTask) {
  try {
    if (__dshsSplash) __dshsSplash.attachMount(mountTask);
  } catch {}
}

/** Close the splash early (startup failure / recovery route). Never throws. */
function __dshsSplashClose() {
  try {
    if (!__dshsSplash) return;
    const handle = __dshsSplash;
    __dshsSplash = null;
    handle.destroy();
  } catch {}
}
