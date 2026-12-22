/**
 * @arraypress/seo-astro/headers/html — a small reader for built HTML.
 *
 * The scan has to know where a tag starts and ends and which text is an
 * attribute's value. A regular expression over the source can't: a code
 * sample in `data-code="<script>alert(1)</script>"` reads as a script to
 * hash, and `data-snippet="<audio onplay={…}>"` as an inline handler. This
 * walks the markup the way a browser's tokeniser does, closely enough for
 * build output: comments and doctypes are skipped, quoted values are read
 * whole, and the contents of `<script>`, `<style>` and the other raw-text
 * elements are taken as text up to their closing tag.
 *
 * It reads; it doesn't build a tree or repair anything.
 *
 * @module @arraypress/seo-astro/headers/html
 */

/**
 * Elements whose contents are text, not markup, up to their own end tag.
 * A `<textarea>` or `<title>` holding `<script>` holds the word, not a script.
 */
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes']);

/** Characters that end an attribute name or an unquoted value. */
const SPACE = /[\s]/;

/**
 * Read a start tag's attributes, from just after its name.
 *
 * @param {string} html - The document.
 * @param {number} from - Where the attributes begin.
 * @returns {{attrs: Map<string, string>, end: number}} Lower-cased name →
 *   raw value (`''` for a bare attribute; the first of a repeated name wins,
 *   as in a browser), and the index just past the tag's `>`.
 */
function readAttributes(html, from) {
  const attrs = new Map();
  let i = from;
  while (i < html.length) {
    while (i < html.length && (SPACE.test(html[i]) || html[i] === '/')) i++;
    if (i >= html.length || html[i] === '>') break;

    const nameStart = i;
    while (i < html.length && !SPACE.test(html[i]) && html[i] !== '/' && html[i] !== '>' && (html[i] !== '=' || i === nameStart)) i++;
    const name = html.slice(nameStart, i).toLowerCase();

    while (i < html.length && SPACE.test(html[i])) i++;
    let value = '';
    if (html[i] === '=') {
      i++;
      while (i < html.length && SPACE.test(html[i])) i++;
      const quote = html[i];
      if (quote === '"' || quote === "'") {
        const close = html.indexOf(quote, i + 1);
        const stop = close === -1 ? html.length : close;
        value = html.slice(i + 1, stop);
        i = stop + 1;
      } else {
        const valueStart = i;
        while (i < html.length && !SPACE.test(html[i]) && html[i] !== '>') i++;
        value = html.slice(valueStart, i);
      }
    }
    if (name && !attrs.has(name)) attrs.set(name, value);
  }
  return { attrs, end: Math.min(i + 1, html.length) };
}

/**
 * Where a raw-text element's contents end: the start of its closing tag.
 *
 * @param {string} html - The document.
 * @param {string} name - The element, lower-case.
 * @param {number} from - Where its contents begin.
 * @returns {number} The index of `</name`, or the end of the document.
 */
function rawTextEnd(html, name, from) {
  const close = new RegExp(`</${name}(?=[\\s/>])`, 'ig');
  close.lastIndex = from;
  const m = close.exec(html);
  return m ? m.index : html.length;
}

/**
 * Every start tag in a document, in order.
 *
 * @param {string} html - The document.
 * @returns {Generator<{name: string, attrs: Map<string, string>, text?: string}>}
 *   Each element's lower-cased name and attributes; a raw-text element
 *   (`script`, `style`, …) also carries its exact contents as `text`.
 *
 * @example
 * for (const tag of startTags('<p data-code="<script>x()</script>">hi</p>')) tag.name; // 'p' — and no 'script'
 */
export function* startTags(html) {
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt === -1) return;

    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? html.length : end + 3;
      continue;
    }
    const next = html[lt + 1];
    if (next === '!' || next === '?' || (next === '/' && /[a-z]/i.test(html[lt + 2] ?? ''))) {
      const end = html.indexOf('>', lt + 2);
      i = end === -1 ? html.length : end + 1;
      continue;
    }
    if (!/[a-z]/i.test(next ?? '')) {
      i = lt + 1; // a bare `<` in text
      continue;
    }

    let n = lt + 1;
    while (n < html.length && /[a-z0-9-]/i.test(html[n])) n++;
    const name = html.slice(lt + 1, n).toLowerCase();
    const { attrs, end } = readAttributes(html, n);

    if (RAW_TEXT.has(name)) {
      const stop = rawTextEnd(html, name, end);
      yield { name, attrs, text: html.slice(end, stop) };
      const close = html.indexOf('>', stop);
      i = close === -1 ? html.length : close + 1;
    } else {
      yield { name, attrs };
      i = end;
    }
  }
}
