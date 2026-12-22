/**
 * @arraypress/seo-astro/headers/html — test suite.
 *
 * The reader only has to agree with a browser on two things: where a tag ends,
 * and which text is a raw-text element's contents. These pin both down.
 */

import { describe, expect, it } from 'vitest';
import { startTags } from '../../src/headers/html.js';

/** Every start tag as `[name, {attributes}, text?]`, for comparing. */
const read = (html: string) => [...startTags(html)].map((t) => [t.name, Object.fromEntries(t.attrs), ...(t.text === undefined ? [] : [t.text])]);

describe('startTags', () => {
	it('reads double-quoted, single-quoted, unquoted and bare attributes', () => {
		expect(read(`<input type=text value="a b" data-x='c' disabled>`)).toEqual([
			['input', { type: 'text', value: 'a b', 'data-x': 'c', disabled: '' }],
		]);
	});

	it('lower-cases names and keeps the first of a repeated attribute', () => {
		expect(read('<DIV ID="a" id="b"></DIV>')).toEqual([['div', { id: 'a' }]]);
	});

	it('reads markup inside a quoted value as the value', () => {
		expect(read(`<p data-code="<script>x()</script>">hi</p>`)).toEqual([['p', { 'data-code': '<script>x()</script>' }]]);
	});

	it('takes a raw-text element up to its own end tag', () => {
		expect(read('<script>if (a < b) "<div>";</script><b>')).toEqual([
			['script', {}, 'if (a < b) "<div>";'],
			['b', {}],
		]);
	});

	it('ends a raw-text element only at a real end tag', () => {
		expect(read('<style>a{}</styled></style>')).toEqual([['style', {}, 'a{}</styled>']]);
	});

	it('skips comments, doctypes and end tags', () => {
		expect(read('<!doctype html><!-- <img src=x> --></p><br/>')).toEqual([['br', {}]]);
	});

	it('passes over a bare < in text', () => {
		expect(read('1 < 2 <i>')).toEqual([['i', {}]]);
	});

	it('survives a document cut off mid-tag', () => {
		expect(read('<a href="x')).toEqual([['a', { href: 'x' }]]);
		expect(read('<script>never ends')).toEqual([['script', {}, 'never ends']]);
	});
});
