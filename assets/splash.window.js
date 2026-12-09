/*
 * dsh-boot-splash — native startup window page script.
 *
 * Runs inside lib/native-ui/startup-splash.html (file://, no network). The
 * Electron main process owns the state: it calls
 *   window.__DSHS_WINDOW__.set({ progress, status, detail, step, theme })
 * through webContents.executeJavaScript. This script only owns the local
 * clock and the theme hand-off.
 */
(function () {
	"use strict";

	var query = new URLSearchParams(location.search);
	var theme = query.get("theme");
	var startedAt = Number(query.get("startedAt"));

	function applyPageTheme(value) {
		if (value === "dark" || value === "light") document.documentElement.setAttribute("data-theme", value);
	}

	applyPageTheme(theme);

	var splash = window.DshSplash.create("[data-dshs]", {
		startedAt: isFinite(startedAt) && startedAt > 0 ? startedAt : Date.now(),
		theme: theme,
		tick: false
	});

	var elapsedTimer = setInterval(function () {
		if (!splash) return;
		var el = document.querySelector("[data-dshs-elapsed]");
		if (el) el.textContent = window.DshSplash.formatElapsed(Date.now() - (isFinite(startedAt) && startedAt > 0 ? startedAt : Date.now()));
	}, 100);

	window.__DSHS_WINDOW__ = {
		set: function (patch) {
			if (!splash || !patch) return;
			if (Object.prototype.hasOwnProperty.call(patch, "theme")) applyPageTheme(patch.theme);
			splash.set(patch);
		},
		/** Final "done" state, then fade; the main process destroys the window. */
		finish: function () {
			clearInterval(elapsedTimer);
			if (!splash) return;
			splash.set({ progress: 1, done: true });
			splash.finish(0);
		},
		/** Called by the main process right before destroy: no animation needed. */
		destroy: function () {
			clearInterval(elapsedTimer);
			if (splash) splash.destroy();
		}
	};
})();
