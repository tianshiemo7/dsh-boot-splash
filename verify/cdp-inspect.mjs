#!/usr/bin/env node
/*
 * dsh-boot-splash — DevTools-protocol inspector for the sandbox instance.
 *
 * The sandbox app is launched with --remote-debugging-port; this script then:
 *   1. polls /json/list until the splash page and the application page appear,
 *   2. evaluates a DOM probe on every page every <poll> ms (splash markup,
 *      progress, status, the shell's boot card, app commit, __DSH_BOOT__ rows),
 *   3. saves a PNG per page state change via Page.captureScreenshot, and
 *   4. writes one JSON object per probe to <out>/probe.jsonl.
 *
 * Screenshots come from the renderer itself, so window z-order (Windows
 * foreground lock) cannot hide the splash from verification.
 *
 * Usage:
 *   node verify/cdp-inspect.mjs --port 9333 --out .tmp\cdp --duration 45000
 */
import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import { join, resolve } from "node:path";

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) {
	const key = String(process.argv[i]).replace(/^--/, "");
	args.set(key, process.argv[i + 1]);
}
const port = Number(args.get("port") ?? 9333);
const outDir = resolve(args.get("out") ?? ".tmp/cdp");
const duration = Number(args.get("duration") ?? 45000);
const pollMs = Number(args.get("poll") ?? 250);
const endpoint = `http://127.0.0.1:${port}`;

mkdirSync(outDir, { recursive: true });
const journal = join(outDir, "probe.jsonl");
writeFileSync(journal, "");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const startedAt = Date.now();
let stop = false;
setTimeout(() => { stop = true; }, duration);

/** Fetch the CDP target list; tolerate the port not being up yet. */
async function listTargets() {
	try {
		const response = await fetch(`${endpoint}/json/list`);
		if (!response.ok) return [];
		return await response.json();
	} catch {
		return [];
	}
}

/** Minimal CDP client over the global WebSocket (Node 22+). */
function connect(wsUrl) {
	return new Promise((resolveConnect, reject) => {
		const socket = new WebSocket(wsUrl);
		let nextId = 1;
		const pending = new Map();
		socket.addEventListener("message", (event) => {
			let message;
			try {
				message = JSON.parse(String(event.data));
			} catch {
				return;
			}
			if (message.id !== undefined && pending.has(message.id)) {
				const { resolve: done, reject: fail } = pending.get(message.id);
				pending.delete(message.id);
				if (message.error) fail(new Error(message.error.message));
				else done(message.result);
			}
		});
		socket.addEventListener("open", () => {
			const send = (method, params = {}) =>
				new Promise((done, fail) => {
					const id = nextId++;
					pending.set(id, { resolve: done, reject: fail });
					socket.send(JSON.stringify({ id, method, params }));
					setTimeout(() => {
						if (pending.has(id)) {
							pending.delete(id);
							fail(new Error(`CDP timeout: ${method}`));
						}
					}, 5000).unref?.();
				});
			resolveConnect({ socket, send });
		});
		socket.addEventListener("error", (event) => reject(new Error(`WebSocket error: ${event.message ?? "unknown"}`)));
	});
}

const PROBE = `(() => {
  const splash = document.querySelector('[data-dshs]');
  const root = document.getElementById('root');
  const status = splash && splash.querySelector('[data-dshs-status]');
  const detail = splash && splash.querySelector('[data-dshs-detail]');
  const bar = splash && splash.querySelector('[data-dshs-bar]');
  const steps = splash ? Array.from(splash.querySelectorAll('[data-step]')).map(n => n.getAttribute('data-step') + ':' + n.getAttribute('data-state')) : [];
  const boot = window.__DSH_BOOT__;
  let rows = null;
  try {
    if (Array.isArray(boot)) rows = boot.map(r => r && (r.id || r.name));
    else if (boot && typeof boot === 'object') rows = Object.keys(boot);
  } catch (e) { rows = 'error'; }
  const style = splash ? getComputedStyle(splash) : null;
  return {
    url: location.href,
    title: document.title,
    splashNode: !!splash,
    splashDisplay: style ? style.display : null,
    splashOpacity: style ? style.opacity : null,
    splashFinishing: splash ? splash.getAttribute('data-dshs-finishing') : null,
    progress: splash ? getComputedStyle(splash).getPropertyValue('--dshs-progress').trim() : null,
    indeterminate: bar ? bar.getAttribute('data-indeterminate') : null,
    status: status ? status.textContent : null,
    detail: detail ? detail.textContent : null,
    steps,
    bootCard: !!(root && root.querySelector(':scope > [data-dsh-boot]')),
    rootChildren: root ? root.childElementCount : -1,
    pageApi: !!window.__DSHS_PAGE__,
    pageFinished: !!(window.__DSHS_PAGE__ && window.__DSHS_PAGE__.isFinished && window.__DSHS_PAGE__.isFinished()),
    windowApi: !!window.__DSHS_WINDOW__,
    bootRows: rows,
    hasOurStyle: !!document.getElementById('dsh-splash-style') || Array.from(document.styleSheets).some(s => { try { return Array.from(s.cssRules).some(r => String(r.cssText).includes('dshs')); } catch { return false; } })
  };
})()`;

async function main() {
	const pages = new Map(); // targetId -> { send, label, lastState }
	let probeCount = 0;
	let shotIndex = 0;
	while (!stop) {
		const targets = await listTargets();
		for (const target of targets) {
			if (target.type !== "page") continue;
			if (pages.has(target.id)) continue;
			try {
				const client = await connect(target.webSocketDebuggerUrl);
				await client.send("Runtime.enable");
				await client.send("Page.enable");
				pages.set(target.id, { ...client, label: target.url.startsWith("file:") ? "splash-window" : "app-page", lastState: "" });
				console.log(`attached ${target.id} ${target.url}`);
			} catch (cause) {
				console.log(`attach failed: ${cause instanceof Error ? cause.message : String(cause)}`);
			}
		}
		for (const [id, client] of [...pages.entries()]) {
			const elapsed = Date.now() - startedAt;
			let state;
			try {
				const result = await client.send("Runtime.evaluate", { expression: PROBE, returnByValue: true });
				state = result.result?.value;
			} catch {
				continue;
			}
			if (!state) continue;
			probeCount++;
			const record = { t: new Date().toISOString(), elapsedMs: elapsed, page: client.label, ...state };
			appendFileSync(journal, `${JSON.stringify(record)}\n`);
			const signature = JSON.stringify({
				s: state.splashNode,
				f: state.splashFinishing,
				st: state.status,
				p: state.progress,
				b: state.bootCard,
				r: state.rootChildren,
				pf: state.pageFinished,
				w: state.windowApi
			});
			if (signature !== client.lastState) {
				client.lastState = signature;
				console.log(
					`[${String(elapsed).padStart(6)} ms] ${client.label} splash=${state.splashNode ? "yes" : "no"}` +
						` finishing=${state.splashFinishing} status=${JSON.stringify(state.status)}` +
						` progress=${state.progress} bootCard=${state.bootCard} root=${state.rootChildren}` +
						` pageFinished=${state.pageFinished} windowApi=${state.windowApi}` +
						` rows=${Array.isArray(state.bootRows) ? state.bootRows.length : state.bootRows}` +
						` ourStyle=${state.hasOurStyle}`
				);
				try {
					const shot = await client.send("Page.captureScreenshot", { format: "png" });
					const name = `${client.label}-${String(shotIndex++).padStart(3, "0")}.png`;
					writeFileSync(join(outDir, name), Buffer.from(shot.data, "base64"));
				} catch {
					/* screenshot is best effort */
				}
			}
			// Drop a detached page.
			try {
				if (client.socket.readyState !== 1) pages.delete(id);
			} catch {
				pages.delete(id);
			}
		}
		await sleep(pollMs);
	}
	console.log(`\nprobes=${probeCount} pages=${pages.size} out=${outDir}`);
}

main().catch((cause) => {
	console.error(cause);
	process.exitCode = 1;
});
