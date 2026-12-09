#!/usr/bin/env node
/*
 * dsh-boot-splash — insertions generator.
 *
 * Reads the CURRENT shipped bundles, asserts every anchor occurs exactly once,
 * and emits the two machine/human artifacts consumed by the PowerShell patcher:
 *
 *   desktop/patch/insertions.json    exact anchors + payload lines + file hashes
 *   desktop/patch/main-insertions.md human-readable spec (anchors, `+` code)
 *
 * Run from anywhere:
 *   <node> desktop/patch/gen-insertions.mjs [--app "D:\DSH\DSH Desktop\resources\app"]
 *
 * The generator never writes to the app. Re-run it after every app update; the
 * recorded sha256 values are what apply-desktop-patch.ps1 uses to warn when the
 * target moved underneath this patch.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const desktopDir = resolve(here, "..");
const projectDir = resolve(desktopDir, "..");

/**
 * Read one `--name value` command-line argument.
 * @param name argument name without the leading dashes
 * @param fallback value when the argument is absent
 * @returns the argument value or the fallback
 */
function arg(name, fallback) {
	const index = process.argv.indexOf(`--${name}`);
	if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1];
	return fallback;
}

/**
 * Locate the installed DSH Desktop app root: explicit --app, then
 * DSH_DESKTOP_APP, then the installer's usual locations.
 * @param explicit value of --app (may be empty)
 * @returns absolute app root
 */
function resolveAppRoot(explicit) {
	const candidates = [
		explicit,
		process.env.DSH_DESKTOP_APP,
		process.env.ProgramFiles && join(process.env.ProgramFiles, "DSH Desktop", "resources", "app"),
		process.env["ProgramFiles(x86)"] && join(process.env["ProgramFiles(x86)"], "DSH Desktop", "resources", "app"),
		process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Programs", "DSH Desktop", "resources", "app"),
		"D:\\DSH\\DSH Desktop\\resources\\app",
	].filter(Boolean);
	for (const candidate of candidates) {
		if (existsSync(join(candidate, "package.json"))) return resolve(candidate);
	}
	console.error("cannot locate the installed DSH Desktop app; pass --app <resources/app> or set DSH_DESKTOP_APP");
	process.exit(2);
}

const appRoot = resolveAppRoot(arg("app", ""));
const mainPath = join(appRoot, "lib", "main.js");
const hostPath = join(appRoot, "lib", "host-process-entry.js");
const pkgPath = join(appRoot, "package.json");
const htmlSource = join(desktopDir, "startup-splash.html");
const mainLibPath = join(here, "main-insert-lib.js");
const hostLibPath = join(here, "host-insert.js");
const outJson = join(here, "insertions.json");
const outMd = join(here, "main-insertions.md");

for (const required of [mainPath, hostPath, pkgPath, htmlSource, mainLibPath, hostLibPath]) {
  if (!existsSync(required)) {
    console.error(`missing required file: ${required}`);
    process.exit(2);
  }
}

const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const readLines = (path) => {
  const text = readFileSync(path, "utf8");
  if (text.includes("\r\n")) throw new Error(`${path}: expected LF line endings`);
  const lines = text.split("\n");
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  return { text, lines };
};
const payloadOf = (path) => readLines(path).lines;

const main = readLines(mainPath);
const host = readLines(hostPath);
const appPackage = JSON.parse(readFileSync(pkgPath, "utf8"));

/** Locate `anchor` as a contiguous run of whole lines; must be unique. */
function locate(label, file, anchor) {
  const hits = [];
  for (let start = 0; start + anchor.length <= file.lines.length; start++) {
    let match = true;
    for (let k = 0; k < anchor.length; k++) {
      if (file.lines[start + k] !== anchor[k]) {
        match = false;
        break;
      }
    }
    if (match) hits.push(start);
  }
  if (hits.length !== 1) {
    throw new Error(`${label}: anchor must match exactly once, matched ${hits.length} times`);
  }
  return hits[0];
}

const beginMarker = (id) => `/* dsh-boot-splash:begin ${id} */`;
const endMarker = (id) => `/* dsh-boot-splash:end ${id} */`;
const markerPair = (id) => [beginMarker(id), endMarker(id)];

// ---------------------------------------------------------------------------
// Anchors — verbatim lines from the shipped 2.0.18 bundles (tabs included).
// ---------------------------------------------------------------------------

const A = {
  mainElectronImport:
    'import { app, crashReporter, dialog, safeStorage, screen, session, shell, utilityProcess } from "electron";',
  mainIsolatedArm: [
    "\t\tif (process.env.DSH_DESKTOP_ISOLATED_HOST !== \"0\") {",
    '\t\t\tstartupStage = "host-boot";',
    "\t\t\tlifecycleRecorder.transitionStartupStage(startupStage);",
  ],
  mainMount: [
    "\t\tconst [, rendererVerdict] = await Promise.all([runtime.mountScheduled(), rendererBoot]);",
  ],
  mainCatch: ["\t} catch (cause) {", "\t\truntime.stopRendererBootMonitoring();"],
  hostImport:
    'import { t as disableAsarArchiveView } from "./asar-archive-policy-Cah5WU6P.js";',
  hostPrepare: ["\t\tprofileBoot.prepare(hostCtx);"],
  hostReady: ["\tbindHost(ctx);", "\tprofileBoot.markReady();"],
};

for (const [label, anchor] of Object.entries({
  "main.js electron import": [A.mainElectronImport],
  "main.js isolated arm": A.mainIsolatedArm,
  "main.js mount line": A.mainMount,
  "main.js catch": A.mainCatch,
  "host-process-entry.js import": [A.hostImport],
  "host-process-entry.js prepare": A.hostPrepare,
  "host-process-entry.js ready": A.hostReady,
})) {
  const file = label.startsWith("main.js") ? main : host;
  const line = locate(label, file, anchor);
  console.log(`anchor ok: ${label} @ line ${line + 1}`);
}

// ---------------------------------------------------------------------------
// Insertions
// ---------------------------------------------------------------------------

const insertions = [];

insertions.push({
  id: "helpers",
  file: "lib/main.js",
  mode: "after",
  afterLine: 0,
  anchor: [A.mainElectronImport],
  payload: payloadOf(mainLibPath),
  note:
    "Splash helpers at module scope, immediately after main.js's single electron import. " +
    "Adds one extra `import { nativeTheme as __dshsNativeTheme } from \"electron\"` line " +
    "(the only electron symbol main.js does not already import).",
});

insertions.push({
  id: "start",
  file: "lib/main.js",
  mode: "after",
  anchor: A.mainIsolatedArm,
  payload: [
    "\t\t\t__dshsSplash = __dshsSetSplash(openDshSplash({ locale, userDataDir: desktopUserDataDir }));",
    "\t\t\tif (__dshsSplash) __dshsSplash.tailStart(desktopUserDataDir);",
  ],
  note:
    "Start of the silent phase (host-boot), immediately before `await startIsolatedDesktopHost({`. " +
    "Creates the splash and starts tailing <userData>/startup-progress.jsonl.",
});

insertions.push({
  id: "mount",
  file: "lib/main.js",
  mode: "replace",
  anchor: A.mainMount,
  payload: [
    "\t\tconst __dshsWindowMount = runtime.mountScheduled();",
    "\t\t__dshsSplashAttachMount(__dshsWindowMount);",
    "\t\tconst [, rendererVerdict] = await Promise.all([__dshsWindowMount, rendererBoot]);",
  ],
  note:
    "Hand-off: keep a handle on the mount task so the splash can report the window/ui " +
    "milestone and finish when page-load completes. Behaviour of the original line is unchanged.",
});

insertions.push({
  id: "fail",
  file: "lib/main.js",
  mode: "after",
  afterLine: 0,
  anchor: A.mainCatch,
  payload: ["\t\t__dshsSplashClose();"],
  note:
    "Failure path: close the splash before the recovery window opens (the catch of start()).",
});

insertions.push({
  id: "host-helpers",
  file: "lib/host-process-entry.js",
  mode: "after",
  afterLine: 0,
  anchor: [A.hostImport],
  payload: [
    "/** dsh-boot-splash: live Host reporter for this boot generation (module scope: one boot per Host process). */",
    "let __dshsHostReporter = null;",
    "",
    ...payloadOf(hostLibPath),
  ],
  note:
    "Host-side JSONL reporter at module scope, after the import block. Uses no new imports " +
    "(node:fs / node:path come from process.getBuiltinModule with a dynamic import fallback).",
});

insertions.push({
  id: "host-start",
  file: "lib/host-process-entry.js",
  mode: "after",
  anchor: A.hostPrepare,
  payload: ["\t\t__dshsHostReporter = await __dshsHostProgress(hostCtx, options);"],
  note:
    "Inside bootDesktopHost's prepare callback: truncate <userData>/startup-progress.jsonl and " +
    "emit stage:\"services\", then poll the loader tree for plugin progress.",
});

insertions.push({
  id: "host-ready",
  file: "lib/host-process-entry.js",
  mode: "after",
  anchor: A.hostReady,
  payload: [
    "\tif (__dshsHostReporter) {",
    "\t\ttry {",
    "\t\t\t__dshsHostReporter.ready();",
    "\t\t} catch {}",
    "\t}",
  ],
  note:
    "After the Cordis tree settles (profileBoot.markReady()): emit stage:\"ready\" and stop polling.",
});

// ---------------------------------------------------------------------------
// Sanity: markers must not already be present anywhere.
// ---------------------------------------------------------------------------

for (const insertion of insertions) {
  const file = insertion.file === "lib/main.js" ? main.text : host.text;
  for (const marker of [beginMarker(insertion.id), endMarker(insertion.id)]) {
    if (file.includes(marker)) {
      console.error(`refusing to generate: ${insertion.file} already contains ${marker}`);
      process.exit(3);
    }
  }
}

const manifest = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  generator: "desktop/patch/gen-insertions.mjs",
  appVersion: appPackage.version,
  sourceFiles: {
    "lib/main.js": { sha256: sha256(mainPath), lines: main.lines.length },
    "lib/host-process-entry.js": { sha256: sha256(hostPath), lines: host.lines.length },
  },
  html: {
    from: "desktop/startup-splash.html",
    to: "lib/native-ui/startup-splash.html",
    sha256: sha256(htmlSource),
    bytes: readFileSync(htmlSource).length,
    requiresSymbol: "__DSHS_WINDOW__",
  },
  symbols: {
    createDesktopLocalWindow: "y",
    revealApplication: "x",
    auxiliaryWindowChromeOptions: "S",
    auxiliaryWindowHasCustomFrame: "C",
    source: 'lib/main.js:20 imports from "./electron-runtime-Be7e-XQ5.js" (export map at its line 4395)',
  },
  insertions: insertions.map((insertion) => ({
    id: insertion.id,
    file: insertion.file,
    mode: insertion.mode,
    anchor: insertion.anchor,
    ...(insertion.afterLine === undefined ? {} : { afterLine: insertion.afterLine }),
    payload: insertion.payload,
    markers: { begin: beginMarker(insertion.id), end: endMarker(insertion.id) },
    note: insertion.note,
  })),
};

writeFileSync(outJson, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
console.log(`wrote ${outJson}`);

// ---------------------------------------------------------------------------
// Human-readable spec
// ---------------------------------------------------------------------------

const md = [];
md.push("# dsh-boot-splash — main-process insertions (generated)");
md.push("");
md.push(
  "Generated by `desktop/patch/gen-insertions.mjs` from the shipped bundles. **Do not edit by hand**: " +
    "re-run the generator after every app update.",
);
md.push("");
md.push(
	"* App root: the selected `resources/app` of the installed DSH Desktop (resolved locally at generation time, not recorded in this file).",
);
md.push(`* App version: **${manifest.appVersion}**`);
md.push(`* Generated: ${manifest.generatedAt}`);
md.push("");
md.push("## Source files (recorded hashes — the patcher warns if they move)");
md.push("");
md.push("| File | Lines | sha256 |");
md.push("|---|---|---|");
for (const [file, info] of Object.entries(manifest.sourceFiles)) {
  md.push(`| \`${file}\` | ${info.lines} | \`${info.sha256}\` |`);
}
md.push("");
md.push("## Asset");
md.push("");
md.push(
  `\`desktop/startup-splash.html\` → \`lib/native-ui/startup-splash.html\` ` +
    `(${manifest.html.bytes} bytes, sha256 \`${manifest.html.sha256}\`, must expose \`${manifest.html.requiresSymbol}\`).`,
);
md.push("");
md.push("## Symbols the injected code relies on (already imported by `lib/main.js`)");
md.push("");
md.push("| Symbol | Local name in `lib/main.js` | Source |");
md.push("|---|---|---|");
for (const [symbol, local] of Object.entries(manifest.symbols)) {
  if (symbol === "source") continue;
  md.push(`| \`${symbol}\` | \`${local}\` | \`lib/main.js:20\` (electron-runtime chunk export map) |`);
}
md.push("");
md.push(
  "`nativeTheme` is the one electron symbol `main.js` does not import; the `helpers` insertion adds " +
    "a second `import … from \"electron\"` line so the splash can match the OS theme and follow " +
    "`nativeTheme` \"updated\" events.",
);
md.push("");
md.push("## Insertions");
md.push("");
md.push("Markers: every insertion is wrapped in");
md.push("");
md.push("```js");
md.push("/* dsh-boot-splash:begin <id> */");
md.push("— payload —");
md.push("/* dsh-boot-splash:end <id> */");
md.push("```");
md.push("");
md.push("so the patcher can detect an already-patched tree and `verify-patch.ps1` can assert each pair exactly once.");
md.push("");

for (const insertion of manifest.insertions) {
  const file = insertion.file === "lib/main.js" ? main.lines : host.lines;
  const start = locate(insertion.id, { lines: file }, insertion.anchor);
  const first = start + 1;
  const last = start + insertion.anchor.length;
  md.push(`### \`${insertion.id}\` — \`${insertion.file}\``);
  md.push("");
  md.push(insertion.note);
  md.push("");
  md.push(`Pre-edit anchor: lines **${first}–${last}** (${insertion.mode === "replace" ? "replaced" : `insert after line ${insertion.afterLine === undefined ? last : start + insertion.afterLine + 1}`}).`);
  md.push("");
  md.push("```diff");
  if (insertion.mode === "replace") {
    md.push("@@ anchor @@");
    for (const line of insertion.anchor) md.push(`-${line}`);
    md.push(`+${insertion.markers.begin}`);
    for (const line of insertion.payload) md.push(`+${line}`);
    md.push(`+${insertion.markers.end}`);
  } else {
    const at = insertion.afterLine === undefined ? insertion.anchor.length - 1 : insertion.afterLine;
    for (let k = 0; k < insertion.anchor.length; k++) {
      md.push(` ${insertion.anchor[k]}`);
      if (k === at) {
        md.push(`+${insertion.markers.begin}`);
        for (const line of insertion.payload) md.push(`+${line}`);
        md.push(`+${insertion.markers.end}`);
      }
    }
  }
  md.push("```");
  md.push("");
}

md.push("## Apply order");
md.push("");
md.push(
  "`apply-desktop-patch.ps1` copies the asset first, then applies insertions in the order listed in " +
    "`insertions.json` (each step re-reads the file, re-locates its anchor, and asserts it still occurs " +
    "exactly once). Every modified file is backed up and `node --check`ed before anything is committed; " +
    "a failed check rolls the whole tree back.",
);
md.push("");

writeFileSync(outMd, `${md.join("\n")}\n`, "utf8");
console.log(`wrote ${outMd}`);

