import { BadGatewayException, Injectable, Logger } from '@nestjs/common';
import { KEENABLE_SEARCH_URL } from '../app.constants';
import { errToMessage, truncateForLog } from '../log.utils';
import { formatWebSearchResultsForPrompt } from './web-search-format.utils';
import type { WebSearchResponse, WebSearchResult } from './web-search.types';

const REQUEST_TIMEOUT_MS = 15_000;
const MAX_RESULTS = 50;
// Uncapped snippets can be several thousand characters each and end up in the OpenAI prompt.
const SNIPPET_MAX_LENGTH = 300;
const ERROR_DETAIL_MAX_LENGTH = 300;

type KeenableSearchParams = {
  apiKey: string;
  query: string;
  numResults: number;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

@Injectable()
export class KeenableService {
  private readonly logger = new Logger(KeenableService.name);

  async search(params: KeenableSearchParams): Promise<WebSearchResponse> {
    const apiKey = params.apiKey.trim();
    const query = params.query.trim();
    const requested = Math.max(
      0,
      Math.min(MAX_RESULTS, Math.trunc(params.numResults) || 0),
    );
    if (requested === 0) {
      return { results: [], meta: { requested: 0, returned: 0 } };
    }

    this.logger.log(
      `Keenable search: query=${JSON.stringify(query)} wanted=${requested}`,
    );
    const payload = await this.requestSearch({ apiKey, query, requested });
    const results = this.parseResults(payload, requested);
    return { results, meta: { requested, returned: results.length } };
  }

  async testConnection(
    params: KeenableSearchParams,
  ): Promise<{ ok: true } & WebSearchResponse> {
    return { ok: true, ...(await this.search(params)) };
  }

  formatForPrompt(results: WebSearchResult[]): string {
    return formatWebSearchResultsForPrompt(results);
  }

  private async requestSearch(params: {
    apiKey: string;
    query: string;
    requested: number;
  }): Promise<unknown> {
    const { apiKey, query, requested } = params;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(KEENABLE_SEARCH_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-API-Key': apiKey,
        },
        body: JSON.stringify({
          query,
          max_results: requested,
          snippet_max_length: SNIPPET_MAX_LENGTH,
        }),
        signal: controller.signal,
      });
      if (res.ok) return (await res.json()) as unknown;
      const detail = await this.readErrorDetail(res);
      throw new Error(`HTTP ${res.status}${detail ? ` ${detail}` : ''}`);
    } catch (err) {
      const message = errToMessage(err);
      throw new BadGatewayException(
        `Keenable search failed: ${apiKey ? message.replaceAll(apiKey, 'REDACTED') : message}`,
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  private async readErrorDetail(res: Response): Promise<string> {
    const payload = (await res.json().catch(() => null)) as unknown;
    if (!isPlainObject(payload)) return '';
    return truncateForLog(
      [asString(payload['code']), asString(payload['message'])]
        .filter(Boolean)
        .join(': '),
      ERROR_DETAIL_MAX_LENGTH,
    );
  }

  private parseResults(payload: unknown, limit: number): WebSearchResult[] {
    const items =
      isPlainObject(payload) && Array.isArray(payload['results'])
        ? (payload['results'] as unknown[])
        : [];
    const byLink = new Map<string, WebSearchResult>();
    for (const item of items) {
      if (!isPlainObject(item)) continue;
      const title = asString(item['title']);
      const snippet = asString(item['snippet']);
      const link = asString(item['url']);
      if (!link || (!title && !snippet) || byLink.has(link)) continue;
      byLink.set(link, { title, snippet, link });
    }
    return [...byLink.values()].slice(0, limit);
  }
}
