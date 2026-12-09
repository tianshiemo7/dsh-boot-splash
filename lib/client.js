/**
 * dsh-boot-splash — browser half.
 *
 * The visual and the in-page orchestrator are already in the document: the host
 * half (lib/index.js) injects the style, markup, driver `window.DshSplash` and
 * the orchestrator `window.__DSHS_PAGE__` through `webserver/index-inject`
 * rows, so they run before this bundle is even fetched. This module is the
 * *semantic* half of the hand-off:
 *
 *   1. report optional client services becoming usable
 *      (connection connected / session baseline ready / workspace available),
 *   2. hide the overlay once the React app actually commits (the shell removes
 *      `#root > [data-dsh-boot]` in the same commit that paints the app), and
 *   3. tear everything down with the Cordis fiber.
 *
 * It is a plain-DOM CJS-style bundle: no `require()` calls, no React, no
 * platform-seed imports. That is deliberate — `window.__ModuleLoader__`'s seed
 * table is the only module base a bundle may use for free, and an empty
 * dependency set means this plugin can never fail the boot audit.
 *
 * The exported `inject` is intentionally empty: the shell fails the whole page
 * when a roster entry declares a service it never receives, so all optional
 * services are read with `ctx.get()` instead (never exported).
 */

window.__ModuleLoader__.load({
	id: "dsh-boot-splash",
	factory: (require) => {
		const module = { exports: {} };

		const name = "boot-splash";
		const inject = [];

		/** App-commit safety deadline: never keep the overlay after the app should be up. */
		const SAFETY_DEADLINE_MS = 30000;

		/**
		 * Read the in-page orchestrator without assuming the host rows were applied.
		 * @returns {object|undefined}
		 */
		function pageApi() {
			try {
				return typeof window === "undefined" ? undefined : window.__DSHS_PAGE__;
			} catch {
				return undefined;
			}
		}

		/**
		 * @param {object|undefined} page orchestrator.
		 * @returns {boolean} true when there is nothing left to do.
		 */
		function pageFinished(page) {
			if (!page) return true;
			try {
				if (page.finished === true) return true;
				if (typeof page.isFinished === "function" && page.isFinished() === true) return true;
			} catch {
				return true;
			}
			return false;
		}

		/**
		 * Read one optional client service. Cordis `get()` returns undefined for a
		 * service no plugin provides, and never throws for an absent one.
		 * @param {object} ctx client Cordis context.
		 * @param {string} key service name.
		 * @returns {unknown}
		 */
		function service(ctx, key) {
			try {
				return typeof ctx.get === "function" ? ctx.get(key) : undefined;
			} catch {
				return undefined;
			}
		}

		/**
		 * Wire the semantic milestones and the app-commit hand-off.
		 * @param {object} ctx client Cordis context.
		 */
		function apply(ctx) {
			try {
				const page = pageApi();
				if (pageFinished(page)) return;

				/** @type {Array<() => void>} */
				const cleanups = [];
				let finished = false;

				/**
				 * Report one available milestone to the in-page orchestrator.
				 * @param {string} milestone `connected` | `sessions` | `workspace`.
				 */
				function mark(milestone) {
					if (finished) return;
					try {
						page.mark(milestone);
					} catch {
						/* the splash is cosmetic */
					}
				}

				/** Hand control to the in-page orchestrator exactly once. */
				function finish() {
					if (finished) return;
					finished = true;
					try {
						page.ready();
					} catch {
						try {
							page.hide();
						} catch {
							/* the splash is cosmetic */
						}
					}
					runCleanups();
				}

				/** Release every resource this fiber owns. Idempotent. */
				function runCleanups() {
					while (cleanups.length > 0) {
						const release = cleanups.pop();
						try {
							release();
						} catch {
							/* the splash is cosmetic */
						}
					}
				}

				/**
				 * Register a disposer (subscriptions and observers all return one).
				 * @param {unknown} release
				 */
				function own(release) {
					if (typeof release === "function") cleanups.push(release);
				}

				// ---- optional semantic milestones ---------------------------------

				const connection = service(ctx, "connection");
				const connectionState = connection && connection.state;
				if (connectionState && typeof connectionState.getSnapshot === "function") {
					const checkConnection = () => {
						try {
							if (connectionState.getSnapshot() === "connected") mark("connected");
						} catch {
							/* the splash is cosmetic */
						}
					};
					checkConnection();
					if (typeof connectionState.subscribe === "function") {
						own(connectionState.subscribe(checkConnection));
					}
				}

				const sessions = service(ctx, "sessions");
				const sessionList = sessions && sessions.list;
				if (sessionList && typeof sessionList.getSnapshot === "function") {
					const checkSessions = () => {
						try {
							const snapshot = sessionList.getSnapshot();
							if (snapshot && snapshot.phase === "ready") mark("sessions");
						} catch {
							/* the splash is cosmetic */
						}
					};
					checkSessions();
					if (typeof sessionList.subscribe === "function") {
						own(sessionList.subscribe(checkSessions));
					}
				}

				// Workspace membership is published by the workspace service itself;
				// its presence is the only granularity the client tree exposes.
				if (service(ctx, "workspaces")) mark("workspace");

				// ---- app-commit hand-off ------------------------------------------

				const doc = window.document;
				const root = doc.getElementById("root");

				/**
				 * True once the React app owns #root: the shell's framework-free boot
				 * card is gone and the container has content.
				 * @returns {boolean}
				 */
				function appCommitted() {
					try {
						if (!root) return false;
						if (root.querySelector(":scope > [data-dsh-boot]") !== null) return false;
						return root.childElementCount > 0;
					} catch {
						return false;
					}
				}

				if (typeof MutationObserver === "function") {
					const observer = new MutationObserver(() => {
						if (appCommitted()) finish();
					});
					observer.observe(doc.documentElement, { childList: true, subtree: true });
					own(() => observer.disconnect());
				}

				const deadline = setTimeout(() => {
					finish();
				}, SAFETY_DEADLINE_MS);
				own(() => clearTimeout(deadline));

				if (appCommitted()) finish();

				// ---- lifecycle ----------------------------------------------------
				// Cordis effects run immediately and own the returned disposer.
				if (typeof ctx.effect === "function") {
					ctx.effect(() => runCleanups);
				}
			} catch {
				/* never throw out of a client plugin: a thrown apply fails the boot audit */
			}
		}

		module.exports = { name, inject, apply };
		return module.exports;
	},
});
