// Fetches a repository's findings from the Cantina API, following the pagination cursor.
// Endpoint, parameters and response shape are from docs.cantina.security (list_findings).

import { parseFindingList } from './parse.ts';
import type { Finding } from './types.ts';

export interface FetchResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}

export type FetchLike = (
  url: string,
  init: { headers: Record<string, string>; signal?: AbortSignal },
) => Promise<FetchResponse>;

export interface ApiOptions {
  baseUrl: string;
  repositoryId: string;
  apiKey: string;
  fetch?: FetchLike;
  signal?: AbortSignal;
  /** Safety stop; 100 findings per page. */
  maxPages?: number;
}

export interface ApiResult {
  findings: Finding[];
  total: number | null;
  /** True when maxPages was reached before the last page. */
  truncated: boolean;
}

export class CantinaApiError extends Error {
  status: number | undefined;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'CantinaApiError';
    this.status = status;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Pulls the repository UUID out of a pasted ID or Cantina URL. */
export function extractRepositoryId(input: string): string | null {
  const match = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.exec(input);
  return match ? match[0].toLowerCase() : null;
}

/**
 * Address of one page of a repository's findings (100 per page, with their code locations).
 * Throws when the base URL or the repository ID is not usable.
 */
export function findingsUrl(baseUrl: string, repositoryId: string, cursor?: string | null): string {
  const base = baseUrl.trim().replace(/\/+$/, '');
  // Credentials travel with this request, so never plain HTTP (a local test server excepted).
  if (!/^https:\/\//i.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(base)) {
    throw new CantinaApiError('The Cantina base URL must start with https://');
  }
  if (!UUID.test(repositoryId)) {
    throw new CantinaApiError('The repository ID should be the UUID from the repository\'s Cantina URL.');
  }
  const query = new URLSearchParams({ limit: '100', with_files: 'true' });
  if (cursor) query.set('next', cursor);
  return `${base}/api/v0/repositories/${repositoryId.toLowerCase()}/findings?${query}`;
}

export async function fetchFindings(options: ApiOptions): Promise<ApiResult> {
  const doFetch: FetchLike = options.fetch ?? ((url, init) => fetch(url, init));
  const maxPages = options.maxPages ?? 50;

  const findings: Finding[] = [];
  const seen = new Set<string>();
  let total: number | null = null;
  let cursor: string | null = null;

  for (let page = 0; page < maxPages; page++) {
    const url = findingsUrl(options.baseUrl, options.repositoryId, cursor);

    let response: FetchResponse;
    try {
      response = await doFetch(url, {
        headers: { Authorization: `Bearer ${options.apiKey}`, Accept: 'application/json' },
        signal: options.signal,
      });
    } catch (err) {
      throw new CantinaApiError(`Could not reach Cantina: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!response.ok) throw new CantinaApiError(explainStatus(response.status), response.status);

    let payload: unknown;
    try {
      payload = JSON.parse(await response.text());
    } catch {
      throw new CantinaApiError('Cantina returned something that is not JSON.');
    }
    const list = parseFindingList(payload);
    total = list.total ?? total;
    for (const finding of list.findings) {
      if (seen.has(finding.id)) continue;
      seen.add(finding.id);
      findings.push(finding);
    }
    if (!list.next || list.next === cursor || list.findings.length === 0) {
      return { findings, total, truncated: false };
    }
    cursor = list.next;
  }
  return { findings, total, truncated: true };
}

function explainStatus(status: number): string {
  switch (status) {
    case 401:
      return 'Cantina rejected the API key (401). Run "Cantina Lens: Connect to Cantina" to set a new one.';
    case 403:
      return 'This API key is not allowed to read that repository (403).';
    case 404:
      return 'Cantina has no repository with that ID (404). Check cantinaLens.repositoryId.';
    case 429:
      return 'Cantina is rate limiting requests (429). Try again in a moment.';
    default:
      return `The Cantina API returned an error (${status}).`;
  }
}
