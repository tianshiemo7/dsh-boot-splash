/*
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
 *   3. hand over to the client half (lib/client.js) via `window.__DSHS_PAGE__`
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
		var match = /(-?\d+(?:\.\d+)?)deg/.exec(raw);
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
