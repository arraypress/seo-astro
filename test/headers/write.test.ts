/**
 * @arraypress/seo-astro/headers/write — test suite.
 *
 * Runs the writer against throwaway build directories, optionally seeded with
 * files (a built page, a `_headers` copied in from public/).
 */

import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeHeadersFile } from '../../src/headers/write.js';
import type { BuildHeadersConfig, WriteHeadersOptions } from '../../src/headers/write.js';
import { mergeScans, scanHtml } from '../../src/headers/scan.js';

/**
 * Write headers into a fresh directory seeded with `files`.
 *
 * @param config - Headers config.
 * @param options - Writer options.
 * @param files - File name → contents to seed.
 * @returns The file written, its notes by level, and the writer's result.
 */
function run(config?: BuildHeadersConfig, options?: WriteHeadersOptions, files: Record<string, string> = {}) {
	const dir = mkdtempSync(join(tmpdir(), 'sh-'));
	for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
	const result = writeHeadersFile(dir, config, options);
	const level = (l: string) => result.notes.filter((n) => n.level === l).map((n) => n.message);
	return {
		body: readFileSync(join(dir, options?.filename ?? '_headers'), 'utf8'),
		info: level('info'),
		warnings: level('warn'),
		result,
	};
}

describe('writeHeadersFile', () => {
	it('writes _headers with the baseline headers', () => {
		const { body } = run();
		const lines = body.trimEnd().split('\n');
		expect(lines[0]).toBe('/*');
		expect(lines.some((l) => l.includes('X-Frame-Options: SAMEORIGIN'))).toBeTruthy();
		expect(lines.some((l) => l.includes('Strict-Transport-Security'))).toBeTruthy();
	});

	it('holds this host alone to HTTPS unless subdomains are asked for', () => {
		expect(run().body).toMatch(/Strict-Transport-Security: max-age=31536000\n/);
		expect(run({ hsts: { includeSubDomains: true } }).body).toMatch(/Strict-Transport-Security: max-age=31536000; includeSubDomains/);
	});

	it("derives the CSP from the build by default ('auto')", () => {
		const { body, info } = run(undefined, undefined, { 'index.html': '<script>boot()</script><style>a{}</style>' });
		expect(body).toMatch(/Content-Security-Policy: [^\n]*script-src 'self' 'sha256-/);
		expect(body).toMatch(/style-src-attr 'unsafe-inline'/);
		expect(info[0]).toMatch(/CSP from 1 page — 1 inline script hash, 1 inline style hash, 0 third-party origins/);
	});

	it('counts a declared scheme apart from the origins', () => {
		const { info } = run(undefined, undefined, { 'index.html': '<div data-csp="media-src blob: https://cdn.example.com"></div>' });
		expect(info[0]).toMatch(/1 third-party origin \(https:\/\/cdn\.example\.com\), 1 declared scheme \(blob:\)$/);
	});

	it('omits CSP with csp: false', () => {
		expect(!run({ csp: false }).body.includes('Content-Security-Policy')).toBeTruthy();
	});

	it('emits a CSP written by hand', () => {
		const { body } = run({ csp: { defaultSrc: ["'self'"] } });
		expect(body.includes("Content-Security-Policy: default-src 'self'")).toBeTruthy();
	});

	it('takes a scan already made instead of reading the directory', () => {
		const scan = mergeScans([scanHtml('<script>fromScan()</script>')]);
		const { body } = run({}, { scan }, { 'index.html': '<script>onDisk()</script>' });
		expect(body.includes(scanHtml('<script>fromScan()</script>').scripts.values().next().value!)).toBeTruthy();
		expect(!body.includes(scanHtml('<script>onDisk()</script>').scripts.values().next().value!)).toBeTruthy();
	});

	it('honours path and filename', () => {
		const { body } = run({ csp: false }, { path: '/assets/*', filename: '_headers.txt' });
		expect(body.trimEnd().split('\n')[0]).toBe('/assets/*');
	});

	it('reports what it wrote', () => {
		const { info, result } = run({ csp: false });
		expect(info.at(-1)).toMatch(/wrote _headers — \d+ headers on \/\*/);
		expect(result.headers).toBe(result.body.trim().split('\n').length - 1);
	});

	it("cspReportOnly: 'auto' trials the same policy without enforcing it", () => {
		const { body } = run({ csp: false, cspReportOnly: 'auto' }, {}, { 'index.html': '<script>boot()</script>' });
		expect(body).toMatch(/Content-Security-Policy-Report-Only: [^\n]*'sha256-/);
		expect(body).not.toMatch(/Content-Security-Policy: /);
	});

	it('warns about inline handlers the policy will block', () => {
		const { warnings } = run({}, {}, { 'index.html': '<button onclick="x()">x</button>' });
		expect(warnings[0]).toMatch(/1 element\(s\) use an inline on\*= handler/);
	});

	/* Static builds copy public/_headers in first; cache rules in it must survive. */
	it('appends to a _headers already in the build', () => {
		const { body, warnings } = run({ csp: false }, {}, { _headers: '/_astro/*\n  Cache-Control: public, max-age=31536000, immutable\n' });
		expect(body).toMatch(/^\/_astro\/\*\n  Cache-Control: [^\n]+\n\n\/\*\n/);
		expect(warnings.length).toBe(0);
	});

	it('warns when public/_headers sets a header it also writes', () => {
		const { warnings } = run({ csp: false }, {}, { _headers: '/*\n  X-Frame-Options: DENY\n' });
		expect(warnings[0]).toMatch(/already sets X-Frame-Options/);
	});

	it("warns past Cloudflare's 2,000-character line limit", () => {
		const pages = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`p${i}.html`, `<script>f${i}()</script>`]));
		const { warnings } = run({}, {}, pages);
		expect(warnings.some((w) => /exceed Cloudflare's 2000-character/.test(w))).toBeTruthy();
	});
});
