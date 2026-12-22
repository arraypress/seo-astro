/**
 * @arraypress/seo-astro/headers/write
 *
 * Write a `_headers` file into a finished static build, the way Cloudflare
 * (Pages, and Workers static assets) and Netlify read it.
 *
 * Why a file rather than middleware: on Cloudflare, a static-assets deploy with
 * no server script serves requests for free. Adding middleware to set headers
 * adds a script and makes every request billable. `_headers` is applied at the
 * edge for nothing.
 *
 * CSP has three modes:
 *
 *   - `csp: 'auto'` (the default here) — scan the build, hash every inline
 *     script and style, allow every third-party origin the pages load from,
 *     and write ONE site-wide policy. Strict, and safe with Astro's
 *     `<ClientRouter />`, because the union covers every page a visitor can
 *     swap to.
 *   - `csp: { … }` — a policy you write yourself. `{ auto: true, … }` combines
 *     the two: your arrays as the base, the scan's findings on top.
 *   - `csp: false` — no CSP header, for when something else owns the policy.
 *
 * Framework-free and Node-only. `seo()` calls this at the end of the build.
 *
 * @module @arraypress/seo-astro/headers/write
 *
 * @example
 * import { writeHeadersFile } from './write.js';
 *
 * const { notes } = writeHeadersFile('dist');
 * for (const n of notes) console[n.level === 'warn' ? 'warn' : 'log'](n.message);
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { headersFile } from './core.js';
import { autoCsp, scanDir } from './scan.js';

/** Cloudflare rejects a `_headers` line over this many characters. */
export const CF_LINE_LIMIT = 2000;

/**
 * Whether a CSP option asks for the policy to be derived from the build.
 *
 * @param {*} value - A `csp` or `cspReportOnly` option.
 * @returns {boolean} True for `'auto'` or `{ auto: true, … }`.
 */
const isAuto = (value) => value === 'auto' || (value != null && typeof value === 'object' && value.auto === true);

/**
 * Pluralise a count for a log line.
 *
 * @param {number} n - The count.
 * @param {string} one - The singular noun.
 * @param {string} [many] - The plural, when it isn't `one + 's'`.
 * @returns {string} e.g. `1 page`, `3 pages`.
 */
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Resolve `'auto'` CSP options against a scan of the build, and describe what
 * the scan found.
 *
 * @param {Object} config - The headers config, `csp`/`cspReportOnly` possibly `'auto'`.
 * @param {import('./scan.d.ts').ScanResult} scan - The scan of the build.
 * @returns {{config: Object, notes: Array<{level: 'info'|'warn', message: string}>}}
 *   The config with concrete CSP objects, and the notes to show.
 */
function resolveAuto(config, scan) {
	const resolved = { ...config };
	for (const key of ['csp', 'cspReportOnly']) {
		if (isAuto(resolved[key])) resolved[key] = autoCsp(scan, resolved[key] === 'auto' ? {} : resolved[key]);
	}

	const sources = [...new Set(Object.values(scan.sources).flatMap((s) => [...s]))];
	/* A `data-csp` scheme (`blob:`) is no origin, so it's counted on its own. */
	const origins = sources.filter((s) => s.includes('://'));
	const schemes = sources.filter((s) => !s.includes('://'));
	const notes = [
		{
			level: 'info',
			message:
				`CSP from ${count(scan.pages, 'page')} — ${count(scan.scripts.size, 'inline script hash', 'inline script hashes')}, ` +
				`${count(scan.styles.size, 'inline style hash', 'inline style hashes')}, ` +
				`${count(origins.length, 'third-party origin')}${origins.length ? ` (${origins.join(', ')})` : ''}` +
				(schemes.length ? `, ${count(schemes.length, 'declared scheme')} (${schemes.join(', ')})` : ''),
		},
	];
	/* The two things a hash policy blocks that no hash can allow. Said at build
	   time because in the browser they fail silently. */
	if (scan.handlers) {
		notes.push({ level: 'warn', message: `${scan.handlers} element(s) use an inline on*= handler — the CSP will block them. Move them into a script.` });
	}
	if (scan.jsUrls) {
		notes.push({ level: 'warn', message: `${scan.jsUrls} link(s) use href="javascript:" — the CSP will block them.` });
	}
	if (scan.badDeclarations.length) {
		notes.push({
			level: 'warn',
			message: `ignored data-csp value(s) — only https origins on fetch/frame/media directives are accepted: ${scan.badDeclarations.join(', ')}`,
		});
	}
	return { config: resolved, notes };
}

/**
 * Append the new rules to a headers file already in the build, warning about
 * any header both would send.
 *
 * Static-site builds copy `public/_headers` into the output first, and it may
 * hold rules this doesn't write (cache-control for hashed assets, say). They
 * are kept rather than clobbered.
 *
 * @param {string} existing - The file already in the build.
 * @param {string} body - The rules this run writes.
 * @param {string} filename - The file's name, for the warning.
 * @returns {{body: string, notes: Array<{level: 'warn', message: string}>}} The combined file and any clash.
 */
function appendTo(existing, body, filename) {
	const ours = body.split('\n').slice(1).map((l) => l.split(':')[0].trim()).filter(Boolean);
	const clash = ours.filter((h) => new RegExp(`^\\s+${h}:`, 'mi').test(existing));
	const notes = clash.length
		? [{ level: 'warn', message: `public/${filename} already sets ${clash.join(', ')} — both will be sent. Remove them from public/${filename}.` }]
		: [];
	return { body: `${existing.replace(/\s*$/, '')}\n\n${body}`, notes };
}

/**
 * Write the security headers file into a static build's output directory.
 *
 * @param {string} dir - The build output directory, e.g. `dist`.
 * @param {Object} [config={}] - A `SecurityHeadersConfig`, where `csp` and
 *   `cspReportOnly` also accept `'auto'` or `{ auto: true, … }`. `csp`
 *   defaults to `'auto'`.
 * @param {Object} [options={}] - Output options.
 * @param {string} [options.path='/*'] - Path pattern the headers apply to.
 *   Cloudflare caps `_headers` at 100 rules; one path is one rule however many
 *   headers it carries.
 * @param {string} [options.filename='_headers'] - Output filename.
 * @param {import('./scan.d.ts').ScanResult} [options.scan] - A scan of the build
 *   already made (say, from pages read once for several jobs). Scanned from
 *   `dir` when needed and not given.
 * @returns {{file: string, body: string, headers: number, notes: Array<{level: 'info'|'warn', message: string}>}}
 *   The path written, its contents, how many headers this run added, and what
 *   to tell the person building.
 * @throws {Error} When the directory can't be read or the file can't be written.
 */
export function writeHeadersFile(dir, config = {}, options = {}) {
	const { path = '/*', filename = '_headers', scan } = options;
	let resolved = { csp: 'auto', ...config };
	const notes = [];

	if (isAuto(resolved.csp) || isAuto(resolved.cspReportOnly)) {
		const auto = resolveAuto(resolved, scan ?? scanDir(dir));
		resolved = auto.config;
		notes.push(...auto.notes);
	}

	const ours = headersFile(resolved, { path });
	const file = join(dir, filename);
	let body = ours;
	if (existsSync(file)) {
		const appended = appendTo(readFileSync(file, 'utf8'), ours, filename);
		body = appended.body;
		notes.push(...appended.notes);
	}
	writeFileSync(file, body);

	const long = body.split('\n').filter((l) => l.length > CF_LINE_LIMIT);
	if (long.length) {
		notes.push({
			level: 'warn',
			message:
				`${long.length} line(s) exceed Cloudflare's ${CF_LINE_LIMIT}-character _headers limit (longest ${Math.max(...long.map((l) => l.length))}). ` +
				`Fewer inline styles shortens the CSP: build.inlineStylesheets: 'never' moves component CSS into files.`,
		});
	}

	/* Every line is one header, bar the leading path and the trailing newline. */
	const headers = ours.trim().split('\n').length - 1;
	notes.push({ level: 'info', message: `wrote ${filename} — ${count(headers, 'header')} on ${path}` });
	return { file, body, headers, notes };
}
