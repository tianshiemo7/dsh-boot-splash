#!/usr/bin/env node
/*
 * Host-half unit test: run the plugin's `apply()` against a fake Cordis context,
 * collect the `webserver/index-inject` rows, render them with the SHIPPED
 * webserver renderer, and assert the served index.html really carries the
 * splash style / markup / driver / orchestrator in the right order.
 *
 * No Electron, no Host, no restart. Usage:
 *   node verify/inject-test.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(here, "..");

/** Locate the installed app root: DSH_DESKTOP_APP, then the usual locations. */
function resolveAppRoot() {
	const candidates = [
		process.env.DSH_DESKTOP_APP,
		process.env.ProgramFiles && join(process.env.ProgramFiles, "DSH Desktop", "resources", "app"),
		process.env["ProgramFiles(x86)"] && join(process.env["ProgramFiles(x86)"], "DSH Desktop", "resources", "app"),
		process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Programs", "DSH Desktop", "resources", "app"),
		"D:\\DSH\\DSH Desktop\\resources\\app",
	].filter(Boolean);
	for (const candidate of candidates) {
		if (existsSync(join(candidate, "package.json"))) return resolve(candidate);
	}
	console.error("cannot locate the installed DSH Desktop app; set DSH_DESKTOP_APP");
	process.exit(2);
}

const appRoot = resolveAppRoot();
const evidenceDir = join(here, "evidence");
mkdirSync(evidenceDir, { recursive: true });

const frontend = join(appRoot, "node_modules", "@deepseek-ai", "dsh-web-frontend", "dist", "index.html");
const webserverUrl = pathToFileURL(join(appRoot, "node_modules", "@deepseek-ai", "dsh-host-webserver", "lib", "index.js")).href;
const pluginUrl = pathToFileURL(join(projectRoot, "lib", "index.js")).href;

const { renderIndexInjections } = await import(webserverUrl);
const plugin = await import(pluginUrl);

/** Minimal Cordis context: one event bus + effects. */
const subscribers = [];
const ctx = {
	effect(fn) {
		const dispose = fn();
		return typeof dispose === "function" ? dispose : () => {};
	},
	on(event, handler) {
		if (event === "webserver/index-inject") subscribers.push(handler);
		return () => {
			const index = subscribers.indexOf(handler);
			if (index >= 0) subscribers.splice(index, 1);
		};
	},
	logger: { warn() {} },
	get() {
		return undefined;
	},
};

plugin.apply(ctx);

const table = [];
for (const subscribe of subscribers) subscribe(table);
console.log(`rows pushed: ${table.length} (${table.map((row) => row.kind ?? "?").join(", ")})`);

const html = readFileSync(frontend, "utf8");
const served = renderIndexInjections(html, table);
writeFileSync(join(evidenceDir, "injected-index.html"), served, "utf8");

const checks = [];
const check = (name, condition, detail = "") => checks.push({ name, ok: Boolean(condition), detail });

check("style row carries the splash CSS", served.includes(".dshs") && served.includes("--dshs-progress"));
check("body markup is present", served.includes("data-dshs") && served.includes("HARNESS"));
check("driver is present before the orchestrator", served.indexOf("global.DshSplash =") >= 0 && served.indexOf("global.DshSplash =") < served.indexOf("window.DshSplash.create"));
check("orchestrator is present", served.includes("window.__DSHS_PAGE__") && served.includes("MutationObserver"));
const bodyAt = served.indexOf("<body");
const markupAt = served.indexOf('class="dshs"');
const styleAt = served.indexOf("<style>");
check("style lands inside <head>", styleAt > 0 && styleAt < bodyAt, `style@${styleAt} body@${bodyAt}`);
check("markup lands inside <body>", markupAt > bodyAt, `markup@${markupAt} body@${bodyAt}`);
check("markup precedes the boot-readiness tail", served.indexOf("__DSH_BOOT_READY__") > markupAt, "");
check("app root still present", served.includes('id="root"'));
check("original module entry preserved", served.includes('type="module"') && served.includes("assets/index-"));
check("exactly one splash root", (served.match(/class="dshs"/g) ?? []).length === 1);

let failed = 0;
for (const item of checks) {
	console.log(`  [${item.ok ? "ok" : "FAIL"}] ${item.name}${item.detail ? ` - ${item.detail}` : ""}`);
	if (!item.ok) failed++;
}
console.log(`\nserved index written to ${join(evidenceDir, "injected-index.html")} (${served.length} bytes)`);
if (failed > 0) {
	console.error(`${failed} check(s) failed`);
	process.exitCode = 1;
} else {
	console.log("INJECTION VERIFIED");
}

