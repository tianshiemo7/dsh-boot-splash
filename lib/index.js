/**
 * dsh-boot-splash — host half.
 *
 * Contributes the full splash (style + markup + driver + in-page orchestration)
 * to every served index.html through the webserver's structured
 * `webserver/index-inject` table. Rows are rendered into the HTML **text**
 * before any page script runs, which is the only way to paint a splash before
 * the shell module executes.
 *
 * Contract references (DSH Desktop 2.0.18 / dsh 0.2.1-rc.2):
 *   - the event and row renderer: @deepseek-ai/dsh-host-webserver/lib/index.js
 *     (`collectIndexInjections`, `renderRow(markup)`, `renderIndexInjections`)
 *   - the row order used by the shipped theme plugin:
 *     @deepseek-ai/dsh-client-ui-theme/lib/index.js (`bootThemeInjections`,
 *     registered with `prepend: true`)
 *   - the Desktop precedent for host-injected early-boot DOM:
 *     dsh-plugin-desktop `desktopBootRecoveryInjections`.
 *
 * A splash is cosmetic: nothing in this file may throw into the Host.
 */

import {
	SPLASH_DRIVER,
	SPLASH_INPAGE,
	SPLASH_MARKUP,
	SPLASH_STYLE,
} from "./splash-assets.js";

/** Stable Cordis plugin name (also used as the Loader row id in cordis.patch.yml). */
export const name = "boot-splash";

/** Only the web server's index-injection table is needed. */
export const inject = ["webServer"];

/**
 * Phase-0 dark palette.
 *
 * The theme plugin's head row (`bootThemeStyle`) defines `--dsh-boot-bg` but not
 * the label tokens; the full `--dsw-alias-*` set only appears once the theme
 * *client bundle* materializes. The splash stylesheet prefers the theme tokens
 * and falls back to literals tuned for the light palette, so until the theme
 * bundle arrives a dark-preferred window would paint dark text on the dark
 * canvas. This bridge maps `body[data-ds-dark-theme]` — which the theme's body
 * script sets before the shell module runs — onto the same values the frozen
 * stylesheet uses for its explicit dark theme. Values are copied verbatim from
 * assets/splash.css's `[data-dshs-theme="dark"]` block.
 */
const PHASE0_DARK_CSS = [
	"body[data-ds-dark-theme] .dshs{",
	"--dshs-bg:#151517;",
	"--dshs-fg:#f9fafb;",
	"--dshs-fg-2:#cfd3d6;",
	"--dshs-fg-3:#adb2b8;",
	"--dshs-line:rgb(255 255 255 / 12%);",
	"--dshs-accent:#7aaaff;",
	"}",
].join("");

/** Tables already populated by this module instance (one fresh table per index render). */
const INJECTED_TABLES = new WeakSet();

/**
 * One ordered row set for a single index render.
 *
 * `renderIndexInjections` inserts head rows right after `<head>` and body rows
 * right after `<body>`, in table order, so this array's order **is** the page
 * order: the style is in the document before the markup is parsed, and the
 * markup exists before its driver and orchestrator execute. Because the theme
 * plugin registers its row listener with `prepend: true` and activates from an
 * earlier bundle layer, its head style and its `data-ds-dark-theme` body script
 * are already in the table ahead of ours on a Desktop boot; this function never
 * prepends and therefore never reorders the theme's palette rows.
 *
 * @returns {Array<object>} webserver `IndexInjection` rows.
 */
function indexRows() {
	return [
		{ kind: "style", text: SPLASH_STYLE + PHASE0_DARK_CSS },
		{ kind: "html", placement: "body", html: SPLASH_MARKUP },
		{ kind: "script", placement: "body", text: SPLASH_DRIVER },
		{ kind: "script", placement: "body", text: SPLASH_INPAGE },
	];
}

/**
 * Best-effort Host log without assuming a logger exists on every context.
 * @param {object} ctx Cordis context.
 * @param {unknown} cause swallowed failure.
 */
function warnOnce(ctx, cause) {
	try {
		ctx?.logger?.warn?.("[dsh-boot-splash] index injection failed", cause);
	} catch {
		/* never throw from the splash */
	}
}

/**
 * Cordis plugin body.
 *
 * Registers one `webserver/index-inject` listener, owned by this fiber, and
 * populates each fresh table exactly once. The handler itself never throws so a
 * malformed table can never fail an index response.
 *
 * @param {object} ctx Cordis context, with `webServer` guaranteed by `inject`.
 */
export function apply(ctx) {
	try {
		ctx.effect(() => {
			const dispose = ctx.on("webserver/index-inject", (table) => {
				try {
					if (!Array.isArray(table)) return;
					if (INJECTED_TABLES.has(table)) return;
					INJECTED_TABLES.add(table);
					table.push(...indexRows());
				} catch (cause) {
					warnOnce(ctx, cause);
				}
			});
			return typeof dispose === "function" ? dispose : undefined;
		}, "dsh-boot-splash: webserver/index-inject");
	} catch (cause) {
		warnOnce(ctx, cause);
	}
}
