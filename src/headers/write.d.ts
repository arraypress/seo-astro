/**
 * @arraypress/seo-astro/headers/write — TypeScript definitions.
 */
import type { CSPConfig, SecurityHeadersConfig } from './core.js';
import type { ScanResult } from './scan.js';

/** Cloudflare rejects a `_headers` line over this many characters. */
export const CF_LINE_LIMIT: number;

/**
 * `'auto'` derives the policy from the finished build: inline script and
 * style hashes plus every third-party origin found. `{ auto: true, … }` uses
 * your arrays as the base and adds the findings on top.
 */
export type AutoCSP = 'auto' | (CSPConfig & { auto: true });

/** Headers config for a built site: `csp` and `cspReportOnly` may be derived from it. */
export interface BuildHeadersConfig extends Omit<SecurityHeadersConfig, 'csp' | 'cspReportOnly'> {
  /** Default `'auto'`. */
  csp?: CSPConfig | AutoCSP | false;
  cspReportOnly?: CSPConfig | AutoCSP | false;
}

export interface WriteHeadersOptions {
  /** Path pattern the headers apply to. Default `'/*'`. */
  path?: string;
  /** Output filename. Default `'_headers'`. */
  filename?: string;
  /** A scan of the build already made; scanned from the directory when omitted. */
  scan?: ScanResult;
}

/** Something to tell the person building. */
export interface HeadersNote {
  level: 'info' | 'warn';
  message: string;
}

export interface WriteHeadersResult {
  /** The file written. */
  file: string;
  /** Its full contents, including any rules that were already there. */
  body: string;
  /** How many headers this run added. */
  headers: number;
  /** What the scan found and anything worth a warning, in order. */
  notes: HeadersNote[];
}

/**
 * Write the security headers file into a static build's output directory,
 * appending to one copied in from `public/`.
 */
export function writeHeadersFile(
  dir: string,
  config?: BuildHeadersConfig,
  options?: WriteHeadersOptions,
): WriteHeadersResult;
