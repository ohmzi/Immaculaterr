import {
  WEB_SEARCH_PROVIDER_NAMES,
  type WebSearchResult,
} from './web-search.types';

/** Label for job reports; reports written before Keenable existed carry no provider. */
export function webSearchProviderLabel(provider: unknown): string {
  return provider === 'keenable'
    ? WEB_SEARCH_PROVIDER_NAMES.keenable
    : WEB_SEARCH_PROVIDER_NAMES.google;
}

export function formatWebSearchResultsForPrompt(
  results: WebSearchResult[],
): string {
  const lines: string[] = [];
  for (let i = 0; i < results.length; i += 1) {
    const r = results[i];
    const title = (r.title || '').trim();
    const snippet = (r.snippet || '').trim();
    const link = (r.link || '').trim();
    if (!title && !snippet) continue;
    if (!link) continue;
    lines.push(
      [
        `${i + 1}. ${title || '(untitled)'}`.trim(),
        snippet ? `Snippet: ${snippet}` : null,
        `Link: ${link}`,
      ]
        .filter(Boolean)
        .join('\n'),
    );
    lines.push(''); // spacer
  }
  return lines.join('\n').trim();
}
