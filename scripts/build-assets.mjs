#!/usr/bin/env node
/*
 * dsh-boot-splash — build step.
 *
 * One source of truth in assets/, two generated artifacts:
 *   lib/splash-assets.js          → ESM string exports consumed by the host half
 *   desktop/startup-splash.html   → standalone page for the native Electron window
 *
 * Run: node scripts/build-assets.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (name) => readFileSync(join(root, "assets", name), "utf8");
const write = (rel, content) => {
	const target = join(root, rel);
	mkdirSync(dirname(target), { recursive: true });
	writeFileSync(target, content, "utf8");
	console.log("wrote", rel, `${content.length} bytes`);
};

const css = read("splash.css");
const markup = read("splash.fragment.html");
const driver = read("splash-driver.js");
const inpage = read("splash.inpage.js");
const windowScript = read("splash.window.js");

/** Escape a chunk of source so it can be embedded in a JS template literal. */
const encode = (text) => text.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${");

const hosted = `/*
 * GENERATED FILE — do not edit.
 * Source of truth: assets/splash.{css,fragment.html,driver.js,inpage.js}
 * Regenerate with: node scripts/build-assets.mjs
 *
 * The host half pushes these strings into the served index.html through
 * \`webserver/index-inject\` rows, which the webserver renders as text before
 * any script of the page executes.
 */
export const SPLASH_STYLE = \`${encode(css)}\`;
export const SPLASH_MARKUP = \`${encode(markup)}\`;
export const SPLASH_DRIVER = \`${encode(driver)}\`;
export const SPLASH_INPAGE = \`${encode(inpage)}\`;
`;
write("lib/splash-assets.js", hosted);

const page = `<!doctype html>
<html lang="zh-CN" data-theme="light">
  <head>
    <meta charset="utf-8" />
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    />
    <title>DeepSeek Harness</title>
    <style>
      html,
      body {
        margin: 0;
        padding: 0;
        height: 100%;
        overflow: hidden;
        background: #fff;
      }
      html[data-theme="dark"],
      html[data-theme="dark"] body {
        background: #151517;
      }
${css}
    </style>
  </head>
  <body>
${markup}
    <script>${driver}</script>
    <script>${windowScript}</script>
  </body>
</html>
`;
write("desktop/startup-splash.html", page);
