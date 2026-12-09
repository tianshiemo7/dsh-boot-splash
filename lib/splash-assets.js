/*
 * GENERATED FILE — do not edit.
 * Source of truth: assets/splash.{css,fragment.html,driver.js,inpage.js}
 * Regenerate with: node scripts/build-assets.mjs
 *
 * The host half pushes these strings into the served index.html through
 * `webserver/index-inject` rows, which the webserver renders as text before
 * any script of the page executes.
 */
export const SPLASH_STYLE = `/*
 * dsh-boot-splash — shared visual language for both startup surfaces.
 *
 * Source of truth for:
 *   - the in-page overlay injected into the served Web GUI index.html
 *   - the native Electron startup window (lib/native-ui/startup-splash.html)
 *
 * Design rules (mirrors the shipped DSH boot card in
 * @deepseek-ai/dsh-web-frontend/dist/assets/index-*.css):
 *   - monochrome type on the canvas colour, one business-blue accent dot
 *   - 16px / 600 / letter-spacing .08em wordmark
 *   - 12px status, 11px tertiary detail, tabular numerals for elapsed time
 *   - token first, literal fallback second, so it paints before the theme
 *     client bundle installs --dsw-alias-* (Phase 0) and stays in sync after.
 */

.dshs {
	/* Phase 1 (theme client bundle installed) → Phase 0 (host boot style) → literal */
	--dshs-bg: var(--dsw-alias-bg-base, var(--dsh-boot-bg, #fff));
	--dshs-fg: var(--dsw-alias-label-primary, var(--dsh-boot-label-primary, #0f1115));
	--dshs-fg-2: var(--dsw-alias-label-secondary, var(--dsh-boot-label-secondary, #61666b));
	--dshs-fg-3: var(--dsw-alias-label-tertiary, var(--dsh-boot-label-tertiary, #81858c));
	--dshs-line: var(--dsw-alias-border-l2, var(--dsh-boot-border, rgb(0 0 0 / 10%)));
	--dshs-accent: var(--dsw-alias-state-business-primary, #4176e6);
	--dshs-font: var(
		--dsw-font-family,
		-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB",
		"Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif
	);
	--dshs-mono: var(
		--ds-font-family-code,
		"SF Mono", "JetBrains Mono", "Fira Code", Consolas, "Liberation Mono", Menlo, Courier,
		"PingFang SC", "Microsoft YaHei"
	);
	--dshs-ease: cubic-bezier(0.22, 1, 0.36, 1);

	position: fixed;
	inset: 0;
	z-index: 2147483000;
	display: grid;
	place-items: center;
	box-sizing: border-box;
	padding: 32px;
	background: var(--dshs-bg);
	color: var(--dshs-fg);
	font-family: var(--dshs-font);
	-webkit-font-smoothing: antialiased;
	text-rendering: optimizeLegibility;
	opacity: 1;
	transition: opacity 260ms ease;
}

/* The native startup window is transparent around the card: its own body
   paints the canvas colour, and the page must not double-paint it. */
.dshs[data-dshs-surface="window"] {
	background: transparent;
}

.dshs[data-dshs-finishing="true"] {
	opacity: 0;
}

/* Explicit theme override for the native window (no theme tokens available
   before the Host boots); the in-page overlay never sets this attribute. */
[data-dshs-theme="light"] .dshs,
.dshs[data-dshs-theme="light"] {
	--dshs-bg: #fff;
	--dshs-fg: #0f1115;
	--dshs-fg-2: #61666b;
	--dshs-fg-3: #81858c;
	--dshs-line: rgb(0 0 0 / 10%);
	--dshs-accent: #4176e6;
}

[data-dshs-theme="dark"] .dshs,
.dshs[data-dshs-theme="dark"] {
	--dshs-bg: #151517;
	--dshs-fg: #f9fafb;
	--dshs-fg-2: #cfd3d6;
	--dshs-fg-3: #adb2b8;
	--dshs-line: rgb(255 255 255 / 12%);
	--dshs-accent: #7aaaff;
}

.dshs-card {
	display: flex;
	flex-direction: column;
	align-items: stretch;
	width: 300px;
	max-width: 100%;
	gap: 16px;
	animation: dshs-rise 420ms var(--dshs-ease) both;
}

@keyframes dshs-rise {
	from {
		opacity: 0;
		transform: translateY(8px);
	}
	to {
		opacity: 1;
		transform: none;
	}
}

.dshs-mark {
	font-size: 16px;
	line-height: 24px;
	font-weight: 600;
	letter-spacing: 0.08em;
	text-transform: uppercase;
	text-align: center;
	color: var(--dshs-fg);
	animation: dshs-breathe 3s ease-in-out infinite;
}

@keyframes dshs-breathe {
	0%,
	100% {
		opacity: 1;
	}
	50% {
		opacity: 0.82;
	}
}

/* ---- progress bar ------------------------------------------------------ */

.dshs-bar {
	position: relative;
	height: 2px;
	border-radius: 999px;
	overflow: hidden;
	background: var(--dshs-line);
}

.dshs-bar-fill {
	position: absolute;
	inset: 0 auto 0 0;
	width: calc(var(--dshs-progress, 0) * 100%);
	border-radius: inherit;
	background: var(--dshs-fg);
	transition: width 720ms var(--dshs-ease);
}

.dshs-bar-fill::after {
	content: "";
	position: absolute;
	inset: 0;
	background: linear-gradient(
		90deg,
		transparent 0%,
		rgb(255 255 255 / 0.55) 50%,
		transparent 100%
	);
	transform: translateX(-120%);
	animation: dshs-scan 1.9s linear infinite;
}

@keyframes dshs-scan {
	to {
		transform: translateX(120%);
	}
}

/* Unknown progress: a short segment sweeps the track instead of a fill. */
.dshs-bar[data-indeterminate="true"] .dshs-bar-fill {
	width: 32%;
	transition: none;
	animation: dshs-sweep 1.5s var(--dshs-ease) infinite;
}

.dshs-bar[data-indeterminate="true"] .dshs-bar-fill::after {
	display: none;
}

@keyframes dshs-sweep {
	0% {
		transform: translateX(-110%);
	}
	100% {
		transform: translateX(320%);
	}
}

/* ---- status line ------------------------------------------------------- */

.dshs-meta {
	display: flex;
	align-items: center;
	gap: 8px;
	min-width: 0;
}

.dshs-sigil {
	position: relative;
	flex: none;
	width: 5px;
	height: 5px;
	border-radius: 50%;
	background: var(--dshs-accent);
}

.dshs-sigil::after {
	content: "";
	position: absolute;
	inset: -3px;
	border-radius: inherit;
	border: 1px solid var(--dshs-accent);
	opacity: 0;
	animation: dshs-sigil 1.8s ease-out infinite;
}

@keyframes dshs-sigil {
	0% {
		opacity: 0.55;
		transform: scale(0.6);
	}
	70%,
	100% {
		opacity: 0;
		transform: scale(1.35);
	}
}

.dshs-status {
	flex: 1 1 auto;
	min-width: 0;
	font-size: 12px;
	line-height: 18px;
	color: var(--dshs-fg-2);
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
	transition: color 200ms ease;
}

.dshs-elapsed {
	flex: none;
	font-size: 11px;
	line-height: 16px;
	color: var(--dshs-fg-3);
	font-variant-numeric: tabular-nums;
	font-feature-settings: "tnum" 1;
}

/* ---- current loading detail ------------------------------------------- */

.dshs-detail {
	min-height: 16px;
	font-family: var(--dshs-mono);
	font-size: 11px;
	line-height: 16px;
	color: var(--dshs-fg-3);
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
	transition: opacity 180ms ease;
}

.dshs-detail:empty {
	opacity: 0;
}

/* ---- stage rail -------------------------------------------------------- */

.dshs-steps {
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 18px;
	margin: 0;
	padding: 0;
	list-style: none;
}

.dshs-step {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	font-size: 11px;
	line-height: 16px;
	color: var(--dshs-fg-3);
	transition:
		color 260ms ease,
		opacity 260ms ease;
}

.dshs-step-dot {
	position: relative;
	width: 4px;
	height: 4px;
	border-radius: 50%;
	background: currentColor;
	opacity: 0.45;
	transition:
		opacity 260ms ease,
		box-shadow 260ms ease,
		background 260ms ease;
}

.dshs-step[data-state="done"] {
	color: var(--dshs-fg-2);
}

.dshs-step[data-state="done"] .dshs-step-dot {
	opacity: 1;
}

.dshs-step[data-state="active"] {
	color: var(--dshs-fg);
}

.dshs-step[data-state="active"] .dshs-step-dot {
	background: var(--dshs-accent);
	opacity: 1;
	box-shadow: 0 0 0 3px color-mix(in srgb, var(--dshs-accent) 22%, transparent);
}

/* ---- terminal states --------------------------------------------------- */

.dshs[data-dshs-state="done"] .dshs-sigil {
	background: var(--dshs-fg);
}

.dshs[data-dshs-state="done"] .dshs-sigil::after {
	animation: none;
}

@media (prefers-reduced-motion: reduce) {
	.dshs-card,
	.dshs-mark,
	.dshs-bar-fill::after,
	.dshs-sigil::after,
	.dshs-bar[data-indeterminate="true"] .dshs-bar-fill {
		animation: none;
	}

	.dshs-mark {
		background-image: none;
		-webkit-text-fill-color: currentColor;
	}

	.dshs-bar-fill {
		transition: none;
	}
}
`;
export const SPLASH_MARKUP = `<div class="dshs" data-dshs data-dshs-state="loading" role="status" aria-live="polite" aria-busy="true">
	<div class="dshs-card">
		<div class="dshs-mark" data-dshs-mark>HARNESS</div>
		<div class="dshs-bar" data-dshs-bar data-indeterminate="true" role="progressbar" aria-valuemin="0" aria-valuemax="100">
			<span class="dshs-bar-fill" data-dshs-fill></span>
		</div>
		<div class="dshs-meta">
			<span class="dshs-sigil" data-dshs-sigil aria-hidden="true"></span>
			<span class="dshs-status" data-dshs-status>正在启动</span>
			<span class="dshs-elapsed" data-dshs-elapsed>0.0s</span>
		</div>
		<div class="dshs-detail" data-dshs-detail></div>
		<ol class="dshs-steps" data-dshs-steps>
			<li class="dshs-step" data-step="engine" data-state="active"><span class="dshs-step-dot" aria-hidden="true"></span>服务</li>
			<li class="dshs-step" data-step="plugins" data-state="pending"><span class="dshs-step-dot" aria-hidden="true"></span>插件</li>
			<li class="dshs-step" data-step="ui" data-state="pending"><span class="dshs-step-dot" aria-hidden="true"></span>界面</li>
		</ol>
	</div>
</div>
`;
export const SPLASH_DRIVER = `/*
 * dsh-boot-splash — surface-agnostic driver.
 *
 * Two callers:
 *   - the injected in-page script (assets/splash.inpage.js)
 *   - the native Electron splash window (desktop/startup-splash.html)
 *
 * The markup comes from assets/splash.fragment.html, the look from
 * assets/splash.css. This file only moves state into that markup, so both
 * surfaces are guaranteed to look and behave the same.
 */
(function (global) {
	"use strict";

	var STEP_ORDER = ["engine", "plugins", "ui"];

	function pick(root, selector) {
		return root.querySelector(selector);
	}

	function setText(node, value) {
		if (!node) return;
		var next = value == null ? "" : String(value);
		if (node.textContent === next) return;
		node.textContent = next;
	}

	function clamp(value) {
		if (typeof value !== "number" || !isFinite(value)) return null;
		if (value < 0) return 0;
		if (value > 1) return 1;
		return value;
	}

	function formatElapsed(ms) {
		var seconds = Math.max(0, ms) / 1000;
		if (seconds < 60) return seconds.toFixed(1) + "s";
		var minutes = Math.floor(seconds / 60);
		var rest = Math.floor(seconds % 60);
		return String(minutes) + ":" + (rest < 10 ? "0" : "") + String(rest);
	}

	/**
	 * Attach to an existing splash fragment.
	 * @param root element or selector
	 * @param options { startedAt?: number, theme?: 'dark'|'light'|null, tick?: boolean }
	 */
	function create(root, options) {
		options = options || {};
		var el = typeof root === "string" ? global.document.querySelector(root) : root;
		if (!el) return null;
		var nodes = {
			root: el,
			fill: pick(el, "[data-dshs-fill]"),
			bar: pick(el, "[data-dshs-bar]"),
			status: pick(el, "[data-dshs-status]"),
			detail: pick(el, "[data-dshs-detail]"),
			elapsed: pick(el, "[data-dshs-elapsed]")
		};
		var steps = {};
		Array.prototype.forEach.call(el.querySelectorAll("[data-step]"), function (node) {
			steps[node.getAttribute("data-step")] = node;
		});
		var startedAt = typeof options.startedAt === "number" ? options.startedAt : Date.now();
		var ticker = null;
		var finished = false;
		var state = { progress: null, status: "", detail: "", step: null, theme: options.theme || null };

		function applyTheme(theme) {
			if (theme === "dark" || theme === "light") el.setAttribute("data-dshs-theme", theme);
			else el.removeAttribute("data-dshs-theme");
		}

		function paintElapsed() {
			setText(nodes.elapsed, formatElapsed(Date.now() - startedAt));
		}

		function paintProgress() {
			if (!nodes.bar) return;
			if (state.progress === null) {
				nodes.bar.setAttribute("data-indeterminate", "true");
				nodes.bar.removeAttribute("aria-valuenow");
			} else {
				nodes.bar.setAttribute("data-indeterminate", "false");
				nodes.bar.setAttribute("aria-valuenow", String(Math.round(state.progress * 100)));
				el.style.setProperty("--dshs-progress", String(state.progress));
			}
		}

		function paintSteps() {
			STEP_ORDER.forEach(function (name, index) {
				var node = steps[name];
				if (!node) return;
				var order = STEP_ORDER.indexOf(state.step);
				var next = "pending";
				if (order === -1) next = "pending";
				else if (index < order) next = "done";
				else if (index === order) next = "active";
				node.setAttribute("data-state", next);
			});
		}

		function startTicker() {
			if (options.tick === false || ticker !== null) return;
			ticker = global.setInterval(paintElapsed, 100);
			paintElapsed();
		}

		function stopTicker() {
			if (ticker === null) return;
			global.clearInterval(ticker);
			ticker = null;
		}

		applyTheme(state.theme);
		paintProgress();
		paintSteps();
		startTicker();

		var handle = {
			el: el,

			/** @param patch { progress?: number|null, status?: string, detail?: string, step?: string, theme?: string, done?: string } */
			set: function (patch) {
				if (!patch || finished) return handle;
				if (Object.prototype.hasOwnProperty.call(patch, "progress")) {
					var next = clamp(patch.progress);
					if (next !== null && state.progress !== null && next < state.progress) next = state.progress;
					state.progress = next;
					paintProgress();
				}
				if (Object.prototype.hasOwnProperty.call(patch, "status")) {
					state.status = patch.status == null ? "" : String(patch.status);
					setText(nodes.status, state.status);
				}
				if (Object.prototype.hasOwnProperty.call(patch, "detail")) {
					state.detail = patch.detail == null ? "" : String(patch.detail);
					if (nodes.detail) {
						nodes.detail.style.opacity = "0";
						setText(nodes.detail, state.detail);
						global.requestAnimationFrame(function () {
							if (nodes.detail) nodes.detail.style.opacity = "";
						});
					}
				}
				if (Object.prototype.hasOwnProperty.call(patch, "step")) {
					state.step = patch.step;
					paintSteps();
				}
				if (Object.prototype.hasOwnProperty.call(patch, "theme")) {
					state.theme = patch.theme;
					applyTheme(state.theme);
				}
				if (patch.done === "true" || patch.done === true) {
					state.progress = 1;
					state.step = null;
					paintProgress();
					el.setAttribute("data-dshs-state", "done");
					el.setAttribute("aria-busy", "false");
					STEP_ORDER.forEach(function (name) {
						if (steps[name]) steps[name].setAttribute("data-state", "done");
					});
				}
				return handle;
			},

			getState: function () {
				return { progress: state.progress, status: state.status, detail: state.detail, step: state.step, theme: state.theme };
			},

			/** Fade out and remove; resolves when the node is gone. */
			finish: function (delay) {
				if (finished) return Promise.resolve(true);
				finished = true;
				stopTicker();
				var wait = typeof delay === "number" ? delay : 0;
				return new Promise(function (resolve) {
					global.setTimeout(function () {
						el.setAttribute("data-dshs-finishing", "true");
						global.setTimeout(function () {
							if (el.parentNode) el.parentNode.removeChild(el);
							resolve(true);
						}, 280);
					}, wait);
				});
			},

			destroy: function () {
				finished = true;
				stopTicker();
				if (el.parentNode) el.parentNode.removeChild(el);
			},

			isFinished: function () {
				return finished;
			}
		};

		return handle;
	}

	global.DshSplash = { create: create, formatElapsed: formatElapsed };
})(typeof window !== "undefined" ? window : this);
`;
export const SPLASH_INPAGE = `/*
 * dsh-boot-splash — in-page orchestration.
 *
 * Injected into the served Web GUI index.html by the plugin's host half
 * (webserver/index-inject rows), so it paints with the document itself —
 * before the shell module, before any client plugin bundle.
 *
 * Responsibilities:
 *   1. keep the splash visible from first paint,
 *   2. drive it with the shell's own plugin-activation progress
 *      (--dsh-boot-arc on [data-dsh-boot-spinner], 72deg → 288deg),
 *   3. hand over to the client half (lib/client.js) via \`window.__DSHS_PAGE__\`
 *      for the semantic phases (connection / workspace),
 *   4. never cover a boot failure: the shell's "Failed to load plugins" card
 *      wins immediately, and a 45 s deadline removes the overlay regardless.
 */
(function () {
	"use strict";

	if (window.__DSHS_PAGE__) return;

	var doc = document;
	var startedAt = Date.now();
	var splash = null;
	var finished = false;
	var shellArcSeen = -1;
	var semantic = { connected: false, workspace: false, sessions: false };

	function splashNode() {
		return doc.querySelector("[data-dshs]");
	}

	function bootCard() {
		var root = doc.getElementById("root");
		if (!root) return null;
		return root.querySelector(":scope > [data-dsh-boot]");
	}

	function appCommitted() {
		var root = doc.getElementById("root");
		if (!root) return false;
		if (root.querySelector(":scope > [data-dsh-boot]") !== null) return false;
		return root.childElementCount > 0;
	}

	function bootFailed() {
		var node = doc.querySelector("[data-dsh-boot]");
		if (!node) return false;
		if (node.querySelector('[class*="failed"]')) return true;
		var text = node.textContent || "";
		return text.indexOf("Failed to load plugins") !== -1 || text.indexOf("插件加载失败") !== -1;
	}

	function arcProgress() {
		var spinner = doc.querySelector("[data-dsh-boot-spinner]");
		if (!spinner) return null;
		var raw = spinner.style.getPropertyValue("--dsh-boot-arc");
		if (!raw) return null;
		var match = /(-?\\d+(?:\\.\\d+)?)deg/.exec(raw);
		if (!match) return null;
		var deg = Number(match[1]);
		if (!isFinite(deg)) return null;
		// The shell writes 72deg + 216deg * (activated / total).
		var fraction = (deg - 72) / 216;
		if (fraction < 0) fraction = 0;
		if (fraction > 1) fraction = 1;
		return fraction;
	}

	function describe() {
		if (semantic.workspace) return { status: "正在载入工作区", step: "ui" };
		if (semantic.sessions) return { status: "正在载入会话", step: "ui" };
		if (semantic.connected) return { status: "正在载入界面", step: "ui" };
		return { status: "正在激活界面插件", step: "plugins" };
	}

	function paint(fromShell) {
		if (!splash || finished) return;
		var phase = describe();
		var patch = {
			status: phase.status,
			step: phase.step
		};
		if (fromShell !== null && fromShell !== undefined) {
			// 0 → 0.82 while the module roster activates, then the semantic
			// phases carry the bar to completion.
			var mapped = 0.06 + fromShell * 0.76;
			if (mapped > (splash.getState().progress || 0)) patch.progress = mapped;
		}
		if (shellArcSeen >= 0) {
			patch.detail = "已激活 " + String(Math.round(shellArcSeen * 100)) + "% 界面插件";
		}
		splash.set(patch);
	}

	function hide() {
		if (finished || !splash) return;
		finished = true;
		splash.set({ progress: 1, done: true });
		var wait = 220;
		splash.finish(wait);
		if (observer) observer.disconnect();
		window.__DSHS_PAGE__.finished = true;
	}

	function checkCommit() {
		if (finished) return;
		if (bootFailed()) {
			// The failure card owns the screen: get out of its way immediately.
			finished = true;
			if (splash) splash.destroy();
			if (observer) observer.disconnect();
			return;
		}
		if (appCommitted()) {
			hide();
			return;
		}
		var arc = arcProgress();
		if (arc !== null && arc !== shellArcSeen) {
			shellArcSeen = arc;
			paint(arc);
		} else {
			paint(null);
		}
	}

	var observer = null;

	function start() {
		var node = splashNode();
		if (!node) return;
		splash = window.DshSplash.create(node, { startedAt: startedAt });
		if (!splash) return;
		paint(null);

		observer = new MutationObserver(function () {
			checkCommit();
		});
		observer.observe(doc.documentElement, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ["style", "class"]
		});

		// Belt and braces: poll too — the shell writes --dsh-boot-arc through
		// style.setProperty on a node that may not mutate childList.
		var poll = window.setInterval(function () {
			if (finished) {
				window.clearInterval(poll);
				return;
			}
			checkCommit();
		}, 120);

		window.setTimeout(function () {
			if (!finished) {
				if (splash) splash.set({ status: "启动时间较长，正在继续等待", detail: "可查看 Desktop 日志了解详情" });
			}
		}, 45000);

		checkCommit();
	}

	window.__DSHS_PAGE__ = {
		finished: false,
		semantic: semantic,
		/** Client half reports an available semantic milestone. */
		mark: function (name) {
			if (finished || !name) return;
			semantic[name] = true;
			paint(null);
		},
		/** Client half hands back control once the app is interactive. */
		ready: function () {
			hide();
		},
		hide: hide,
		isFinished: function () {
			return finished;
		}
	};

	if (doc.readyState === "loading") {
		doc.addEventListener("DOMContentLoaded", start, { once: true });
	} else {
		start();
	}
})();
`;
