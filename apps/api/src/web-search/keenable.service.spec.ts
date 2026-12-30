import { BadGatewayException, Logger } from '@nestjs/common';
import { GoogleService } from '../google/google.service';
import { KeenableService } from './keenable.service';

const API_KEY = 'keen_secret_123';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

describe('KeenableService', () => {
  const originalFetch = global.fetch;
  const fetchMock = jest.fn();
  let service: KeenableService;

  const search = (overrides: { query?: string; numResults?: number } = {}) =>
    service.search({
      apiKey: API_KEY,
      query: 'upcoming movies',
      numResults: 10,
      ...overrides,
    });
  const sentRequest = () => {
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    return {
      url: String(url),
      method: init.method,
      headers: new Headers(init.headers),
      body: JSON.parse(init.body as string) as Record<string, unknown>,
    };
  };

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as never;
    service = new KeenableService();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('posts the query with the key in a header', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { results: [] }));

    await search({ query: ' أفلام 2027 ' });

    const request = sentRequest();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(request.url).toBe('https://api.keenable.ai/v1/search');
    expect(request.method).toBe('POST');
    expect(request.headers.get('X-API-Key')).toBe(API_KEY);
    expect(request.headers.get('Content-Type')).toBe('application/json');
    expect(request.body).toEqual({
      query: 'أفلام 2027',
      max_results: 10,
      snippet_max_length: 300,
    });
  });

  it('asks for at most 50 results', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { results: [] }));

    await expect(search({ numResults: 80 })).resolves.toEqual({
      results: [],
      meta: { requested: 50, returned: 0 },
    });
    expect(sentRequest().body['max_results']).toBe(50);
  });

  it('makes no request when no results are wanted', async () => {
    await expect(search({ numResults: 0 })).resolves.toEqual({
      results: [],
      meta: { requested: 0, returned: 0 },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('maps url to link and drops unusable and duplicate entries', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        results: [
          { title: 'One', url: 'https://a.test', snippet: 'First' },
          { title: 'No snippet', url: 'https://b.test' },
          { title: 'Duplicate', url: 'https://a.test', snippet: 'Again' },
          { title: 'No url', snippet: 'x' },
          { url: 'https://c.test' },
          null,
        ],
      }),
    );

    await expect(search()).resolves.toEqual({
      results: [
        { title: 'One', snippet: 'First', link: 'https://a.test' },
        { title: 'No snippet', snippet: '', link: 'https://b.test' },
      ],
      meta: { requested: 10, returned: 2 },
    });
  });

  it.each([{}, { results: null }, null])(
    'treats a 200 without a results array as no results: %j',
    async (body) => {
      fetchMock.mockResolvedValueOnce(jsonResponse(200, body));

      await expect(search()).resolves.toMatchObject({ results: [] });
    },
  );

  it.each([
    [401, 'invalid_api_key'],
    [402, 'insufficient_credits'],
    [429, 'rate_limit_per_second'],
  ])('reports HTTP %i with its code', async (status, code) => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(jsonResponse(status, { code, message: 'Details' })),
    );

    await expect(search()).rejects.toBeInstanceOf(BadGatewayException);
    await expect(search()).rejects.toThrow(
      new RegExp(`HTTP ${status}.*${code}.*Details`),
    );
  });

  it('reports the status when the error body is not JSON', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response('<html>down</html>', { status: 503 }),
    );

    await expect(search()).rejects.toThrow('Keenable search failed: HTTP 503');
  });

  it('gives up after 15 seconds', async () => {
    jest.useFakeTimers();
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(new Error('This operation was aborted')),
          );
        }),
    );

    const outcome =
      expect(search()).rejects.toBeInstanceOf(BadGatewayException);
    await jest.advanceTimersByTimeAsync(15_000);
    await outcome;
  });

  it('never puts the key in errors or logs', async () => {
    const logged: unknown[] = [];
    for (const level of ['log', 'warn', 'error', 'debug'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...args: unknown[]) => void logged.push(args));
    }
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(401, { message: `Key ${API_KEY} is invalid` }),
      )
      .mockRejectedValueOnce(new Error(`bad header ${API_KEY}`));

    for (let i = 0; i < 2; i += 1) {
      const error = await search().catch((err: unknown) => err);
      expect(error).toBeInstanceOf(BadGatewayException);
      expect((error as Error).message).not.toContain(API_KEY);
    }
    expect(JSON.stringify(logged)).not.toContain(API_KEY);
  });

  it('returns ok with the results from testConnection', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        results: [{ title: 'One', url: 'https://a.test', snippet: 'First' }],
      }),
    );

    await expect(
      service.testConnection({ apiKey: API_KEY, query: 'q', numResults: 1 }),
    ).resolves.toEqual({
      ok: true,
      results: [{ title: 'One', snippet: 'First', link: 'https://a.test' }],
      meta: { requested: 1, returned: 1 },
    });
  });

  it('formats results for the prompt exactly as Google does', () => {
    const results = [
      { title: 'One', snippet: 'First', link: 'https://a.test' },
      { title: '', snippet: 'Untitled', link: 'https://b.test' },
      { title: 'No snippet', snippet: '', link: 'https://c.test' },
    ];

    expect(service.formatForPrompt(results)).toBe(
      new GoogleService().formatForPrompt(results),
    );
    expect(service.formatForPrompt(results)).toContain('Snippet: First');
  });
});
