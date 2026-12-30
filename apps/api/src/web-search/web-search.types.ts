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
