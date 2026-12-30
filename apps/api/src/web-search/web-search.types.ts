export type WebSearchProviderId = 'google' | 'keenable';

export type WebSearchResult = {
  title: string;
  snippet: string;
  link: string;
};

export type WebSearchResponse = {
  results: WebSearchResult[];
  meta: { requested: number; returned: number };
};

export const WEB_SEARCH_PROVIDER_NAMES: Record<WebSearchProviderId, string> = {
  google: 'Google',
  keenable: 'Keenable',
};
