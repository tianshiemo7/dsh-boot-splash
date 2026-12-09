#!/usr/bin/env node
/*
 * Unit harness for the injected sidebar tail (__dshsTailProgress).
 *
 * Reproduces the exact "previous boot's terminal line closes the splash"
 * scenario and prints every push() the tail makes, so the stale-file fix can
 * be checked without booting Electron.
 *
 * Usage: node verify/tail-test.mjs
 */
import { readFileSync, writeFileSync, appendFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const source = readFileSync(new URL("../desktop/patch/main-insert-lib.js", import.meta.url), "utf8");
const start = source.indexOf("function __dshsTailProgress");
if (start < 0) throw new Error("__dshsTailProgress not found");
const endMarker = "\n/** Install `handle` as the live splash";
const end = source.indexOf(endMarker, start);
if (end < 0) throw new Error("tail function end not found");
const code = source.slice(start, end);

const factory = new Function("statSync", "readFileSync", "join", `${code}\nreturn __dshsTailProgress;`);
const { statSync, readFileSync: readFileSyncNode } = await import("node:fs");
const tailFn = factory(statSync, readFileSyncNode, join);

const dir = mkdtempSync(join(tmpdir(), "dshs-tail-"));
const file = join(dir, "startup-progress.jsonl");
// A full previous boot: services → plugins → ready.
writeFileSync(
	file,
	[
		JSON.stringify({ t: 1, seq: 1, stage: "services", done: 0, total: 0, name: "" }),
		JSON.stringify({ t: 2, seq: 2, stage: "plugins", done: 163, total: 180, name: "@acme/last" }),
		JSON.stringify({ t: 3, seq: 3, stage: "ready", done: 180, total: 180, name: "" }),
		"",
	].join("\n"),
	"utf8",
);

const pushes = [];
const finishes = [];
const strings = {
	launch: "正在启动",
	services: "正在准备服务",
	plugins: "正在加载插件",
	window: "正在打开窗口",
	ui: "正在加载界面",
	pluginsDetail: (done, total, name) => `${done}/${total} ${name}`,
};
const tail = tailFn(dir, strings, (patch) => pushes.push(patch), () => finishes.push(Date.now()));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

await wait(200);
const afterStale = { pushes: JSON.stringify(pushes), finishes: finishes.length };

// The new boot: the Host truncates, then writes its own stages.
writeFileSync(file, "", "utf8");
await wait(150);
appendFileSync(file, `${JSON.stringify({ t: 10, seq: 1, stage: "services", done: 0, total: 0, name: "" })}\n`, "utf8");
await wait(150);
appendFileSync(file, `${JSON.stringify({ t: 11, seq: 2, stage: "plugins", done: 0, total: 1, name: "" })}\n`, "utf8");
await wait(150);
appendFileSync(file, `${JSON.stringify({ t: 12, seq: 3, stage: "plugins", done: 163, total: 180, name: "@deepseek-ai/dsh-tool-session-query" })}\n`, "utf8");
await wait(150);
appendFileSync(file, `${JSON.stringify({ t: 13, seq: 4, stage: "ready", done: 180, total: 180, name: "" })}\n`, "utf8");
await wait(250);
tail.stop();

console.log("after tail start (stale file present):");
console.log("  pushes  =", afterStale.pushes);
console.log("  finishes=", afterStale.finishes, "(must be 0)");
console.log("after the new boot's lines:");
for (const push of pushes) console.log("  push:", JSON.stringify(push));
console.log("finishes=", finishes.length, "(must stay 0: attachMount owns the close)");
if (afterStale.finishes !== 0) {
	console.error("FAIL: stale terminal line finished the splash");
	process.exitCode = 1;
} else if (finishes.length !== 0) {
	console.error("FAIL: a sidecar line finished the splash");
	process.exitCode = 1;
} else if (!pushes.some((p) => p.status === strings.plugins)) {
	console.error("FAIL: plugins stage never reached");
	process.exitCode = 1;
} else {
	console.log("OK");
}
