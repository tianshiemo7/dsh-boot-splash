/* dsh-boot-splash — Host-side boot-progress reporter (JSONL sidecar).
 *
 * Inject verbatim into app/lib/host-process-entry.js at module scope (the patch
 * generator wraps it in `/* dsh-boot-splash:begin host-helpers *\/` … markers,
 * right after the file's import block). Two call sites are inserted into
 * `bootDesktopHost()`:
 *
 *   1. start  — before `boot(...)`: `let dshsHostProgress = null;`
 *               inside the prepare callback: `dshsHostProgress = await __dshsHostProgress(hostCtx, options);`
 *   2. ready  — after `profileBoot.markReady()`: `if (dshsHostProgress) dshsHostProgress.ready();`
 *
 * Transport (frozen interface — do NOT change the line shape):
 *   <userData>/startup-progress.jsonl, one JSON object per line:
 *   {"t":<epoch ms>,"seq":<n>,"stage":"services|plugins|window|ui|ready",
 *    "done":<int>,"total":<int>,"name":"<loader entry name>"}
 *
 * userData is `dirname(dirname(options.logDirectory))`; the Host receives
 * `logDirectory = join(desktopUserDataDir, "logs", "host")` from the desktop
 * supervisor, so the file lands exactly where the Electron main process tails it.
 *
 * Hard requirements honoured here:
 *   - no new module imports (node:fs / node:path are resolved through
 *     `process.getBuiltinModule`, with a dynamic `import()` fallback);
 *   - the file is truncated once per boot, then append-only, no fsync;
 *   - every write is wrapped so a reporter failure can NEVER fail host boot;
 *   - the poll timer is unref'd so it cannot hold the Host process open;
 *   - `internal/plugin` / `internal/status` (verified present in cordis 4.0.5:
 *     node_modules/@deepseek-ai/cordis/src/fiber.ts:302 and :586, declared at
 *     src/events.ts:331 and :333) are NOT used: `internal/plugin` fires before
 *     dependencies resolve, so a PENDING fiber would be counted as loaded.
 *     Instead we poll the loader tree, which yields an accurate done/total:
 *     `hostCtx.loader.entries()` (node_modules/@deepseek-ai/cordis-plugin-loader/
 *     src/config/tree.ts:26-33) plus `entry.fiber.state === FiberState.ACTIVE`.
 */

/**
 * Start the JSONL reporter for one Host generation.
 *
 * @param hostCtx - the Cordis context passed into `boot()`'s prepare callback.
 * @param options - `DesktopHostOptions` (only `logDirectory` is read).
 * @returns { ready(): void, stop(): void } | null — null means "no reporter",
 *          in which case the splash simply keeps its earlier milestone text.
 */
async function __dshsHostProgress(hostCtx, options) {
  try {
    const builtin = function (id) {
      try {
        if (typeof process.getBuiltinModule === "function") return process.getBuiltinModule(id);
      } catch {}
      return null;
    };
    let fs = builtin("node:fs");
    let path = builtin("node:path");
    if (!fs) {
      try {
        fs = await import("node:fs");
      } catch {
        return null;
      }
    }
    if (!path) {
      try {
        path = await import("node:path");
      } catch {
        return null;
      }
    }
    if (!fs || !path || typeof fs.appendFileSync !== "function") return null;

    const logDirectory =
      options && typeof options.logDirectory === "string" ? options.logDirectory : "";
    if (logDirectory === "") return null;

    let userDataDir = "";
    try {
      userDataDir = path.dirname(path.dirname(logDirectory));
    } catch {
      return null;
    }
    if (!userDataDir) return null;

    let file = "";
    try {
      file = path.join(userDataDir, "startup-progress.jsonl");
    } catch {
      return null;
    }

    // cordis FiberState: PENDING=0, LOADING=1, ACTIVE=2, FAILED=3, DISPOSED=4,
    // UNLOADING=5 (node_modules/@deepseek-ai/cordis/src/fiber.ts:147-154).
    const FIBER_ACTIVE = 2;
    const WRITE_INTERVAL_MS = 120;
    const POLL_INTERVAL_MS = 120;

    let sequence = 0;
    let timer = null;
    let stopped = false;
    let lastDone = -1;
    let lastWriteAt = 0;
    let knownTotal = 0;

    const write = function (stage, done, total, name) {
      try {
        if (stopped) return;
        sequence += 1;
        const line =
          JSON.stringify({
            t: Date.now(),
            seq: sequence,
            stage: stage,
            done: done | 0,
            total: total | 0,
            name: typeof name === "string" ? name : "",
          }) + "\n";
        fs.appendFileSync(file, line, "utf8");
      } catch {}
    };

    try {
      fs.mkdirSync(userDataDir, { recursive: true });
    } catch {}
    try {
      fs.writeFileSync(file, "", "utf8"); // one reporter per boot: truncate
    } catch {}
    write("services", 0, 0, "");

    /** Count loader entries whose fiber has reached ACTIVE. Entries are the
     *  configured plugin rows; groups are not plugins and disabled rows never
     *  load, so both are excluded from the denominator. */
    const snapshot = function () {
      try {
        let done = 0;
        let total = 0;
        let name = "";
        for (const entry of hostCtx.loader.entries()) {
          let skip = true;
          try {
            skip =
              !entry ||
              !entry.options ||
              Boolean(entry.options.group) ||
              Boolean(entry.disabled);
          } catch {
            skip = true;
          }
          if (skip) continue;
          total += 1;
          try {
            const fiber = entry.fiber;
            if (fiber && fiber.state === FIBER_ACTIVE) {
              done += 1;
              const entryName = entry.options.name;
              if (typeof entryName === "string" && entryName !== "") name = entryName;
            }
          } catch {}
        }
        return { done: done, total: total, name: name };
      } catch {
        return null;
      }
    };

    const poll = function () {
      try {
        if (stopped) return;
        const now = Date.now();
        if (now - lastWriteAt < WRITE_INTERVAL_MS) return;
        const current = snapshot();
        if (!current) return;
        if (current.total > 0) knownTotal = current.total;
        if (current.done === lastDone) return; // nothing changed: no write
        lastDone = current.done;
        lastWriteAt = now;
        write("plugins", current.done, knownTotal, current.name);
      } catch {}
    };

    try {
      timer = setInterval(poll, POLL_INTERVAL_MS);
      if (timer && typeof timer.unref === "function") timer.unref();
    } catch {
      timer = null;
    }

    const stop = function () {
      try {
        stopped = true;
        if (timer !== null) clearInterval(timer);
        timer = null;
      } catch {}
    };

    return {
      /** The Host tree is settled: publish the terminal stage and stop polling. */
      ready: function () {
        try {
          write("ready", knownTotal, knownTotal, "");
        } catch {}
        try {
          stop();
        } catch {}
      },
      stop: stop,
    };
  } catch {
    return null;
  }
}
