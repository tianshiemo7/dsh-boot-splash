/*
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
