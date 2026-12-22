/**
 * @arraypress/seo-astro/headers/core — test suite.
 *
 * Four groups, all framework-free: `buildCSP` and `buildHSTS` unit tests, and
 * `buildHeaders` / `headersFile` tests covering the static-host path — the
 * `_headers` file a Cloudflare Pages or Netlify deploy serves at the edge.
 */

import { describe, expect, it } from 'vitest';
import { buildCSP, buildHSTS, buildHeaders, headersFile } from '../../src/headers/core.js';

// ── buildCSP ───────────────────────────────────────────

describe('buildCSP defaults', () => {
  it('emits the full strict-default policy when called with no args', () => {
    const csp = buildCSP();
    expect(csp).toMatch(/default-src 'self'/);
    expect(csp).toMatch(/script-src 'self'/);
    expect(csp).toMatch(/style-src 'self' 'unsafe-inline'/);
    expect(csp).toMatch(/img-src 'self' data: https:/);
    expect(csp).toMatch(/object-src 'none'/);
    expect(csp).toMatch(/frame-ancestors 'self'/);
    expect(csp).toMatch(/upgrade-insecure-requests$/);
  });

  it('separates directives with "; "', () => {
    const csp = buildCSP();
    expect(csp).toMatch(/'self'; script-src/);
  });

  it('emits upgrade-insecure-requests last, without a value suffix', () => {
    const csp = buildCSP();
    expect(csp).toMatch(/; upgrade-insecure-requests$/);
  });
});

describe('buildCSP overrides', () => {
  it('replaces defaults when arrays are provided', () => {
    const csp = buildCSP({
      scriptSrc: ["'self'", 'https://challenges.cloudflare.com'],
    });
    expect(csp).toMatch(/script-src 'self' https:\/\/challenges\.cloudflare\.com/);
    // Other directives still have their defaults.
    expect(csp).toMatch(/default-src 'self'/);
  });

  it('omits a directive when the array is empty', () => {
    const csp = buildCSP({ frameSrc: [] });
    expect(csp).not.toMatch(/frame-src/);
  });

  it('omits upgrade-insecure-requests when disabled', () => {
    const csp = buildCSP({ upgradeInsecureRequests: false });
    expect(csp).not.toMatch(/upgrade-insecure-requests/);
  });

  it('emits custom directives with raw names', () => {
    const csp = buildCSP({
      custom: {
        'report-uri': ['/csp-report'],
        'require-trusted-types-for': ["'script'"],
      },
    });
    expect(csp).toMatch(/report-uri \/csp-report/);
    expect(csp).toMatch(/require-trusted-types-for 'script'/);
  });

  it('emits directives in a stable order', () => {
    const a = buildCSP();
    const b = buildCSP();
    expect(a).toBe(b);
  });
});

// ── buildHSTS ──────────────────────────────────────────

describe('buildHSTS', () => {
  it('defaults to 1 year, this host only, no preload', () => {
    expect(buildHSTS()).toBe('max-age=31536000');
    expect(buildHSTS(true)).toBe('max-age=31536000');
  });

  it('adds includeSubDomains when asked', () => {
    expect(buildHSTS({ includeSubDomains: true })).toBe('max-age=31536000; includeSubDomains');
  });

  it('leaves includeSubDomains off in the headers by default', () => {
    expect(buildHeaders()['Strict-Transport-Security']).toBe('max-age=31536000');
  });

  it('emits preload when enabled', () => {
    const hsts = buildHSTS({ maxAge: 63072000, includeSubDomains: true, preload: true });
    expect(hsts).toBe('max-age=63072000; includeSubDomains; preload');
  });

  it('accepts a custom max-age', () => {
    expect(buildHSTS({ maxAge: 3600 })).toBe('max-age=3600');
  });
});


describe('buildHeaders', () => {
  it('returns the full default set', () => {
    const h = buildHeaders();
    expect(h['X-Content-Type-Options']).toBe('nosniff');
    expect(h['X-Frame-Options']).toBe('SAMEORIGIN');
    expect(h['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(h['Content-Security-Policy'].includes("default-src 'self'")).toBeTruthy();
    expect(h['Strict-Transport-Security'].includes('max-age=')).toBeTruthy();
  });

  it('omits anything disabled with false', () => {
    const h = buildHeaders({ csp: false, hsts: false, xFrameOptions: false });
    expect(h['Content-Security-Policy']).toBe(undefined);
    expect(h['Strict-Transport-Security']).toBe(undefined);
    expect(h['X-Frame-Options']).toBe(undefined);
    expect(h['X-Content-Type-Options']).toBe('nosniff');
  });
});

describe('headersFile', () => {
  it('renders a _headers block with two-space indentation', () => {
    const out = headersFile();
    const lines = out.trimEnd().split('\n');
    expect(lines[0]).toBe('/*');
    expect(lines.slice(1).every((l) => l.startsWith('  '))).toBeTruthy();
    expect(out.endsWith('\n')).toBeTruthy();
  });

  it('honours a custom path', () => {
    expect(headersFile({}, { path: '/admin/*' }).startsWith('/admin/*\n')).toBeTruthy();
  });

  it('carries the same values as buildHeaders', () => {
    const out = headersFile({ csp: { scriptSrc: ["'self'"] } });
    const built = buildHeaders({ csp: { scriptSrc: ["'self'"] } });
    for (const [k, v] of Object.entries(built)) {
      expect(out.includes(`  ${k}: ${v}`), `${k} should appear verbatim`).toBeTruthy();
    }
  });
});

describe('cross-origin and legacy headers', () => {
  it('sets COOP by default but not COEP or CORP', () => {
    const h = buildHeaders();
    expect(h['Cross-Origin-Opener-Policy']).toBe('same-origin');
    expect(h['Cross-Origin-Embedder-Policy']).toBe(undefined);
    expect(h['Cross-Origin-Resource-Policy']).toBe(undefined);
  });
  /* COEP breaks every cross-origin resource that hasn't opted in, so it is
   * only worth turning on when crossOriginIsolated is actually needed. */
  it('enables the isolation pair on request', () => {
    const h = buildHeaders({ crossOriginEmbedderPolicy: 'require-corp', crossOriginResourcePolicy: 'same-origin' });
    expect(h['Cross-Origin-Embedder-Policy']).toBe('require-corp');
    expect(h['Cross-Origin-Resource-Policy']).toBe('same-origin');
  });
  it('allows relaxing COOP for OAuth popups', () => {
    expect(buildHeaders({ crossOriginOpenerPolicy: 'same-origin-allow-popups' })['Cross-Origin-Opener-Policy']).toBe('same-origin-allow-popups');
  });
  it('sets X-Permitted-Cross-Domain-Policies to none by default', () => {
    expect(buildHeaders()['X-Permitted-Cross-Domain-Policies']).toBe('none');
  });
  it('omits Origin-Agent-Cluster unless asked', () => {
    expect(buildHeaders()['Origin-Agent-Cluster']).toBe(undefined);
    expect(buildHeaders({ originAgentCluster: true })['Origin-Agent-Cluster']).toBe('?1');
  });
  it('skips any of them with false', () => {
    const h = buildHeaders({ crossOriginOpenerPolicy: false, permittedCrossDomainPolicies: false });
    expect(h['Cross-Origin-Opener-Policy']).toBe(undefined);
    expect(h['X-Permitted-Cross-Domain-Policies']).toBe(undefined);
  });
});

describe('CSP reporting', () => {
  it('sends report-only alongside the enforced policy', () => {
    const h = buildHeaders({ cspReportOnly: { defaultSrc: ["'none'"] } });
    expect(h['Content-Security-Policy'], 'enforced policy still present').toBeTruthy();
    expect(h['Content-Security-Policy-Report-Only'].includes("default-src 'none'")).toBeTruthy();
  });
  it('omits report-only by default', () => {
    expect(buildHeaders()['Content-Security-Policy-Report-Only']).toBe(undefined);
  });
  it('renders Reporting-Endpoints in the documented format', () => {
    const h = buildHeaders({ reportingEndpoints: { csp: 'https://x.com/r', default: 'https://x.com/d' } });
    expect(h['Reporting-Endpoints']).toBe('csp="https://x.com/r", default="https://x.com/d"');
  });
});

// ── Documented escape hatches ──────────────────────────
//
// The strict defaults break two things a real site tends to need. These assert
// the fixes the README gives actually work, so the docs can't drift from them.

describe('gotcha: microphone access', () => {
  it('blocks getUserMedia by default', () => {
    expect(buildHeaders()['Permissions-Policy']).toMatch(/microphone=\(\)/);
  });
  it('can be reopened for an app that records', () => {
    const h = buildHeaders({ permissionsPolicy: 'camera=(), microphone=(self), geolocation=()' });
    expect(h['Permissions-Policy']).toMatch(/microphone=\(self\)/);
  });
});

describe('gotcha: Google Fonts', () => {
  it('blocks them by default', () => {
    const csp = buildCSP();
    expect(!csp.includes('fonts.googleapis.com')).toBeTruthy();
    expect(!csp.includes('fonts.gstatic.com')).toBeTruthy();
  });
  it('allows them when both directives are extended', () => {
    const csp = buildCSP({
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
    });
    expect(csp).toMatch(/style-src[^;]*https:\/\/fonts\.googleapis\.com/);
    expect(csp).toMatch(/font-src[^;]*https:\/\/fonts\.gstatic\.com/);
  });
});
