import { Logger } from '@nestjs/common';
import { KeenableService } from '../web-search/keenable.service';
import { IntegrationsConnectivityMonitorService } from './integrations-connectivity-monitor.service';

function mockResponse(status: number, body = ''): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: jest.fn().mockResolvedValue(body),
  } as unknown as Response;
}

describe('IntegrationsConnectivityMonitorService', () => {
  const fetchMock = jest.fn();
  const prisma = {
    user: { findFirst: jest.fn() },
  };
  const settingsService = {
    getInternalSettings: jest.fn(),
  };

  let service: IntegrationsConnectivityMonitorService;

  beforeEach(() => {
    fetchMock.mockReset();
    (global as { fetch: typeof fetch }).fetch = fetchMock as never;
    prisma.user.findFirst.mockReset().mockResolvedValue({ id: 'user-1' });
    settingsService.getInternalSettings.mockReset().mockResolvedValue({
      settings: {},
      secrets: { tmdb: { apiKey: 'test-key' } },
    });
    service = new IntegrationsConnectivityMonitorService(
      prisma as never,
      settingsService as never,
      new KeenableService(),
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('retries once on a transient TMDB failure within a single poll instead of failing immediately', async () => {
    fetchMock
      .mockResolvedValueOnce(mockResponse(503, 'temporarily unavailable'))
      .mockResolvedValueOnce(mockResponse(200, '{}'));

    await expect(service.poll()).resolves.toBeUndefined();

    // Only TMDB is configured in this test (the other integrations are
    // "not_configured" and short-circuit before calling fetch), so both
    // fetch calls belong to the single TMDB probe: the transient 503 and
    // the fetchWithTransientRetry-driven retry that follows it.
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry on a clean success', async () => {
    fetchMock.mockResolvedValueOnce(mockResponse(200, '{}'));

    await service.poll();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  describe('keenable probe', () => {
    const MINUTE_MS = 60_000;
    let log: jest.SpyInstance;
    let warn: jest.SpyInstance;

    const configure = (apiKey: string, enabled = true) =>
      settingsService.getInternalSettings.mockResolvedValue({
        settings: { keenable: { enabled } },
        secrets: { keenable: { apiKey } },
      });
    const pollAfter = async (minutes: number) => {
      jest.setSystemTime(Date.now() + minutes * MINUTE_MS);
      await service.poll();
    };
    const respondWith = (status: number, body: unknown) =>
      fetchMock.mockImplementation(() =>
        Promise.resolve(new Response(JSON.stringify(body), { status })),
      );

    beforeEach(() => {
      jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout'] });
      log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
      warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      configure('key-1');
      respondWith(200, { results: [] });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('sends nothing while keenable is off', async () => {
      configure('key-1', false);

      await service.poll();

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('asks for one result and reports online', async () => {
      await service.poll();

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(JSON.parse(init.body as string)).toMatchObject({ max_results: 1 });
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining('KEENABLE ONLINE'),
      );
    });

    it('searches at most once an hour', async () => {
      await service.poll();
      await pollAfter(5);
      await pollAfter(54);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await pollAfter(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('searches again on the next poll when the key changes', async () => {
      await service.poll();
      configure('key-2');
      await pollAfter(5);

      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('searches again on the next poll after being switched off and on', async () => {
      await service.poll();
      configure('key-1', false);
      await pollAfter(5);
      configure('key-1');
      await pollAfter(5);

      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('reports offline after two failed searches', async () => {
      respondWith(402, { code: 'insufficient_credits' });

      await service.poll();
      await pollAfter(5);
      expect(warn).not.toHaveBeenCalled();

      await pollAfter(60);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(warn).toHaveBeenCalledWith(
        expect.stringMatching(/KEENABLE OFFLINE.*HTTP 402/),
      );
    });
  });
});
