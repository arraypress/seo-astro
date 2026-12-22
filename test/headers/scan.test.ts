/**
 * @arraypress/seo-astro/headers/scan — test suite.
 *
 * The scanner reads a built site and the policy it produces is only as good as
 * what it notices, so most of these pin down a thing it must SEE (an unquoted
 * attribute, a loader's string URL) or must IGNORE (JSON-LD, a picture's
 * srcset, a same-origin path).
 */

import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { autoCsp, hashSource, mergeScans, scanDir, scanHtml } from '../../src/headers/scan.js';
import { buildCSP } from '../../src/headers/core.js';

const sha = (t: string) => `'sha256-${createHash('sha256').update(t).digest('base64')}'`;

// ── hashing ────────────────────────────────────────────

describe('hashSource', () => {
	it('matches the CSP hash of the exact text, quoted', () => {
		expect(hashSource("alert('x')")).toBe(sha("alert('x')"));
	});

	it('supports sha384', () => {
		expect(hashSource('x', 'sha384')).toMatch(/^'sha384-/);
	});
});

// ── scanHtml: inline blocks ────────────────────────────

describe('scanHtml inline blocks', () => {
	it('hashes inline scripts, including unquoted type=module', () => {
		const s = scanHtml('<script>a()</script><script type=module>b()</script>');
		expect([...s.scripts]).toEqual([sha('a()'), sha('b()')]);
	});

	it('ignores JSON-LD and other data blocks', () => {
		const s = scanHtml('<script type="application/ld+json">{"@type":"Thing"}</script>');
		expect(s.scripts.size).toBe(0);
	});

	it('does not hash a script with src', () => {
		const s = scanHtml('<script src="/_astro/x.js"></script>');
		expect(s.scripts.size).toBe(0);
	});

	it('hashes inline styles, preserving whitespace exactly', () => {
		const s = scanHtml('<style id="p">\n:root{--a:1}\n</style>');
		expect([...s.styles]).toEqual([sha('\n:root{--a:1}\n')]);
	});

	it('dedupes the same block across a page', () => {
		const s = scanHtml('<script>a()</script><script>a()</script>');
		expect(s.scripts.size).toBe(1);
	});
});

// ── scanHtml: origins ──────────────────────────────────

describe('scanHtml origins', () => {
	it('records third-party origins by directive', () => {
		const s = scanHtml(`
			<script src="https://cdn.example.com/a.js"></script>
			<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">
			<link rel="preload" as="font" href="https://fonts.example.com/f.woff2" crossorigin>
			<iframe src="https://www.youtube-nocookie.com/embed/x"></iframe>
			<form action="https://formspree.io/f/abc" method="post"></form>
			<video src="https://media.example.com/v.mp4"></video>
		`);
		expect([...s.sources.scriptSrc]).toEqual(['https://cdn.example.com']);
		expect([...s.sources.styleSrc]).toEqual(['https://fonts.googleapis.com']);
		expect([...s.sources.fontSrc]).toEqual(['https://fonts.example.com']);
		expect([...s.sources.frameSrc]).toEqual(['https://www.youtube-nocookie.com']);
		expect([...s.sources.formAction]).toEqual(['https://formspree.io']);
		expect([...s.sources.mediaSrc]).toEqual(['https://media.example.com']);
	});

	it('ignores same-origin and relative URLs', () => {
		const s = scanHtml('<script src="/_astro/a.js"></script><link rel=stylesheet href="./x.css"><form action="/api/contact"></form>');
		expect(s.sources.scriptSrc.size).toBe(0);
		expect(s.sources.styleSrc.size).toBe(0);
		expect(s.sources.formAction.size).toBe(0);
	});

	it('does not treat a preconnect hint as a source', () => {
		const s = scanHtml('<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>');
		expect(s.sources.fontSrc.size).toBe(0);
	});

	it("reads a loader's script URL out of inline code", () => {
		const s = scanHtml(`<script>if(ok){var s=document.createElement('script');s.defer=true;s.src="https://plausible.io/js/script.js";document.head.appendChild(s);}</script>`);
		expect([...s.sources.scriptSrc]).toEqual(['https://plausible.io']);
	});

	it('resolves a protocol-relative loader URL to https', () => {
		const s = scanHtml(`<script>var s=document.createElement('script');s.src='//gc.zgo.at/count.js';</script>`);
		expect([...s.sources.scriptSrc]).toEqual(['https://gc.zgo.at']);
	});

	it('does not mistake an image .src for a script source', () => {
		const s = scanHtml(`<script>var i=new Image();i.src='https://pixel.example.com/p.gif';</script>`);
		expect(s.sources.scriptSrc.size).toBe(0);
	});

	it("skips a <picture>'s srcset sources", () => {
		const s = scanHtml('<picture><source srcset="https://img.example.com/a.avif" type="image/avif"></picture>');
		expect(s.sources.mediaSrc.size).toBe(0);
	});

	it('counts inline handlers and javascript: links', () => {
		const s = scanHtml('<button onclick="go()">x</button><a href="javascript:void(0)">y</a><a href="/x">z</a>');
		expect(s.handlers).toBe(1);
		expect(s.jsUrls).toBe(1);
	});

	it('counts an element with several handlers once', () => {
		expect(scanHtml('<img onload="a()" onerror="b()" alt="">').handlers).toBe(1);
	});
});

// ── scanHtml: markup quoted in attributes ──────────────

describe('scanHtml reads attributes whole', () => {
	it('hashes no script that is only a code sample in an attribute', () => {
		const s = scanHtml(`<button data-code="<script>alert('x')</script>">Copy</button><script>real()</script>`);
		expect([...s.scripts]).toEqual([sha('real()')]);
	});

	it('hashes no style quoted in an attribute', () => {
		expect(scanHtml(`<pre data-snippet='<style>a{}</style>'></pre>`).styles.size).toBe(0);
	});

	it('counts no handler written inside a value', () => {
		const s = scanHtml(`<div data-code="<audio onplay={start} src=x>" title="a onclick=b"></div>`);
		expect(s.handlers).toBe(0);
	});

	it('takes no origin from a tag inside a value', () => {
		const s = scanHtml(`<code data-example='<script src="https://evil.example.com/x.js"></script>'></code>`);
		expect(s.sources.scriptSrc.size).toBe(0);
	});

	it('reads a > inside a quoted value as part of it', () => {
		const s = scanHtml(`<a title="a > b" href="javascript:go()">x</a><script>c()</script>`);
		expect(s.jsUrls).toBe(1);
		expect([...s.scripts]).toEqual([sha('c()')]);
	});

	it('skips scripts in comments, and markup inside a textarea', () => {
		const s = scanHtml(`<!-- <script>old()</script> --><textarea><script>typed()</script></textarea>`);
		expect(s.scripts.size).toBe(0);
	});

	it('hashes a script whose code contains tags as strings', () => {
		const code = `el.innerHTML = '<b onclick="x">' + '<style>p{}</style>';`;
		const s = scanHtml(`<script>${code}</script>`);
		expect([...s.scripts]).toEqual([sha(code)]);
		expect(s.styles.size).toBe(0);
		expect(s.handlers).toBe(0);
	});
});

// ── data-csp declarations ──────────────────────────────

describe('data-csp', () => {
	it('adds what a component declares for runtime loads', () => {
		const s = scanHtml('<section data-csp="frame-src https://www.youtube-nocookie.com; connect-src https://api.github.com https://*.bsky.app">');
		expect([...s.sources.frameSrc]).toEqual(['https://www.youtube-nocookie.com']);
		expect([...s.sources.connectSrc]).toEqual(['https://api.github.com', 'https://*.bsky.app']);
		expect(s.badDeclarations).toEqual([]);
	});

	it('normalises a trailing slash', () => {
		const s = scanHtml('<div data-csp="connect-src https://mastodon.social/">');
		expect([...s.sources.connectSrc]).toEqual(['https://mastodon.social']);
	});

	it('accepts schemes as well as origins', () => {
		const s = scanHtml('<div data-csp="media-src blob: https:; img-src data:; connect-src wss: https://api.example.com">');
		expect([...s.sources.mediaSrc]).toEqual(['blob:', 'https:']);
		expect([...s.sources.imgSrc]).toEqual(['data:']);
		expect([...s.sources.connectSrc]).toEqual(['wss:', 'https://api.example.com']);
		expect(s.badDeclarations).toEqual([]);
	});

	it("refuses blob: and data: in script-src, and schemes it doesn't know", () => {
		const s = scanHtml('<div data-csp="script-src data: blob: https:; img-src http: javascript: filesystem:">');
		expect([...s.sources.scriptSrc]).toEqual(['https:']);
		expect(s.badDeclarations).toEqual(['script-src data:', 'script-src blob:', 'img-src http:', 'img-src javascript:', 'img-src filesystem:']);
	});

	it('puts a declared scheme in the policy', () => {
		const c = buildCSP(autoCsp(scanHtml('<div data-csp="media-src blob:">')));
		expect(c).toMatch(/media-src 'self' blob:/);
	});

	it("refuses keywords, paths, http and unknown directives", () => {
		const s = scanHtml(`<div data-csp="script-src 'unsafe-inline' https://a.com/x.js http://b.com; sandbox allow-scripts; frame-src">`);
		expect(s.sources.scriptSrc.size).toBe(0);
		expect(s.badDeclarations).toEqual(["script-src 'unsafe-inline'", 'script-src https://a.com/x.js', 'script-src http://b.com', 'sandbox allow-scripts', 'frame-src']);
	});

	it('reaches the policy through autoCsp', () => {
		const c = buildCSP(autoCsp(scanHtml('<button data-csp="frame-src https://www.youtube-nocookie.com">')));
		expect(c).toMatch(/frame-src 'self' https:\/\/www\.youtube-nocookie\.com/);
	});
});

// ── merging + directories ──────────────────────────────

describe('mergeScans / scanDir', () => {
	it('unions hashes and origins across pages', () => {
		const m = mergeScans([scanHtml('<script>a()</script>'), scanHtml('<script>b()</script><script>a()</script>')]);
		expect(m.pages).toBe(2);
		expect(m.scripts.size).toBe(2);
	});

	it('walks nested .html files and nothing else', () => {
		const dir = mkdtempSync(join(tmpdir(), 'sh-scan-'));
		mkdirSync(join(dir, 'blog'));
		writeFileSync(join(dir, 'index.html'), '<script>a()</script>');
		writeFileSync(join(dir, 'blog', 'index.html'), '<script>b()</script>');
		writeFileSync(join(dir, 'app.js'), '<script>not html</script>');
		const s = scanDir(dir);
		expect(s.pages).toBe(2);
		expect(s.scripts.size).toBe(2);
	});
});

// ── autoCsp ────────────────────────────────────────────

describe('autoCsp', () => {
	const scan = scanHtml(`
		<script>boot()</script>
		<style>:root{--a:1}</style>
		<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">
		<script>var s=document.createElement('script');s.src='https://www.googletagmanager.com/gtag/js?id=G-1';</script>
	`);
	const csp = buildCSP(autoCsp(scan));

	it('puts script hashes on script-src, with no unsafe-inline', () => {
		expect(csp).toMatch(new RegExp(`script-src 'self'[^;]*${sha('boot()').replace(/[+/=]/g, '\\$&')}`));
		expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
	});

	it("drops style-src 'unsafe-inline' for hashes and allows style attributes", () => {
		expect(csp).not.toMatch(/style-src [^;]*'unsafe-inline'/);
		expect(csp).toMatch(/style-src 'self' https:\/\/fonts\.googleapis\.com 'sha256-/);
		expect(csp).toMatch(/style-src-attr 'unsafe-inline'/);
	});

	it('adds known provider companions', () => {
		expect(csp).toMatch(/font-src 'self' https:\/\/fonts\.gstatic\.com/);
		expect(csp).toMatch(/connect-src [^;]*https:\/\/\*\.google-analytics\.com/);
	});

	it('lets every third-party script origin connect home', () => {
		expect(csp).toMatch(/connect-src 'self' https:\/\/www\.googletagmanager\.com/);
	});

	it("doesn't name an image host that img-src's https: already admits", () => {
		const c = buildCSP(autoCsp(scanHtml('<img src="https://img.example.com/a.png" alt="">')));
		expect(c).toMatch(/img-src 'self' data: https:;/);
	});

	it('adds to your arrays rather than replacing them', () => {
		const c = buildCSP(autoCsp(scan, { auto: true, connectSrc: ["'self'", 'https://api.example.com'] }));
		expect(c).toMatch(/connect-src 'self' https:\/\/api\.example\.com https:\/\/www\.googletagmanager\.com/);
		expect(c).not.toMatch(/\bauto\b/);
	});

	it("emits no hashes on a directive you gave 'unsafe-inline'", () => {
		const c = buildCSP(autoCsp(scan, { styleSrc: ["'self'", "'unsafe-inline'"] }));
		expect(c).toMatch(/style-src 'self' 'unsafe-inline' https:\/\/fonts\.googleapis\.com;/);
	});

	it('starts media-src from default-src, and omits it when nothing was found', () => {
		expect(csp).not.toMatch(/media-src/);
		const c = buildCSP(autoCsp(scanHtml('<video src="https://media.example.com/v.mp4"></video>')));
		expect(c).toMatch(/media-src 'self' https:\/\/media\.example\.com/);
	});
});
