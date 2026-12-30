import { Logger } from '@nestjs/common';
import { PlexServerService } from './plex-server.service';

describe('PlexServerService playable media verification', () => {
  let service: PlexServerService;
  let fetchMock: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    service = new PlexServerService();
    fetchMock = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  it('treats HTTP 206 as a playable part probe and caches the result by part key', async () => {
    fetchMock.mockResolvedValue(
      new Response('', {
        status: 206,
      }),
    );
    const cache = new Map();

    const first = await service.probePartPlayable({
      baseUrl: 'http://plex.local:32400',
      token: 'plex-token',
      partKey: '/library/parts/123/file.mkv',
      cache,
    });
    const second = await service.probePartPlayable({
      baseUrl: 'http://plex.local:32400',
      token: 'plex-token',
      partKey: '/library/parts/123/file.mkv',
      cache,
    });

    expect(first).toEqual({ playable: true, probeFailureCount: 0 });
    expect(second).toEqual({ playable: true, probeFailureCount: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('verifies a metadata item as playable only when Plex can serve a media part', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          `<?xml version="1.0" encoding="UTF-8"?>
          <MediaContainer size="1">
            <Video ratingKey="movie-1" title="Playable Movie" type="movie">
              <Media id="m1" videoResolution="1080">
                <Part id="p1" key="/library/parts/10/file.mkv" file="/media/movie.mkv" size="10" />
              </Media>
            </Video>
          </MediaContainer>`,
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response('', { status: 200 }));

    const result = await service.verifyPlayableMetadataByRatingKey({
      baseUrl: 'http://plex.local:32400',
      token: 'plex-token',
      ratingKey: 'movie-1',
      partProbeCache: new Map(),
    });

    expect(result).toEqual({ playable: true, probeFailureCount: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('returns verified and metadata-only episode sets separately and records probe failures', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          `<?xml version="1.0" encoding="UTF-8"?>
          <MediaContainer size="2">
            <Video ratingKey="ep-1" parentIndex="1" index="1">
              <Media id="m1">
                <Part id="p1" key="/library/parts/11/file.mkv" file="/media/ep1.mkv" size="11" />
              </Media>
            </Video>
            <Video ratingKey="ep-2" parentIndex="1" index="2">
              <Media id="m2">
                <Part id="p2" key="/library/parts/12/file.mkv" file="/media/ep2.mkv" size="12" />
              </Media>
            </Video>
          </MediaContainer>`,
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response('', { status: 206 }))
      .mockRejectedValueOnce(new Error('socket hang up'))
      .mockRejectedValueOnce(new Error('socket hang up'));

    const result = await service.getVerifiedEpisodeAvailabilityForShowRatingKey(
      {
        baseUrl: 'http://plex.local:32400',
        token: 'plex-token',
        showRatingKey: 'show-1',
        partProbeCache: new Map(),
      },
    );

    expect(Array.from(result.metadataEpisodes)).toEqual(['1:1', '1:2']);
    expect(Array.from(result.verifiedEpisodes)).toEqual(['1:1']);
    expect(result.probeFailureCount).toBe(2);
  });
});

describe('PlexServerService section languages logging', () => {
  let service: PlexServerService;
  let fetchMock: jest.SpiedFunction<typeof fetch>;
  let warnSpy: jest.SpiedFunction<typeof Logger.prototype.warn>;

  beforeEach(() => {
    service = new PlexServerService();
    fetchMock = jest.spyOn(globalThis, 'fetch');
    warnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined as never);
  });

  afterEach(() => {
    fetchMock.mockRestore();
    warnSpy.mockRestore();
  });

  it('does not log a warning when a section does not support the /language endpoint (404)', async () => {
    fetchMock.mockResolvedValue(new Response('not found', { status: 404 }));

    await expect(
      service.listLibraryAudioLanguages({
        baseUrl: 'http://plex.local:32400',
        token: 'plex-token',
        librarySectionKey: '1',
      }),
    ).rejects.toThrow('Plex request failed: HTTP 404');

    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('still logs a warning for unexpected failures on the /language endpoint', async () => {
    fetchMock.mockResolvedValue(new Response('boom', { status: 500 }));

    await expect(
      service.listLibraryAudioLanguages({
        baseUrl: 'http://plex.local:32400',
        token: 'plex-token',
        librarySectionKey: '1',
      }),
    ).rejects.toThrow('Plex request failed: HTTP 500');

    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('-> 500'));
  });
});

describe('PlexServerService entity decoding', () => {
  let fetchMock: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  const request = { baseUrl: 'http://plex.local:32400', token: 'plex-token' };

  it('decodes collection titles and keeps the rating key a string', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        new Response(
          `<MediaContainer size="1" totalSize="1">
            <Directory ratingKey="4501" type="collection" title="&#1608;&#1606;" />
          </MediaContainer>`,
          { status: 200 },
        ),
      ),
    );

    const collections =
      await new PlexServerService().listCollectionsForSectionKey({
        ...request,
        librarySectionKey: '1',
      });

    expect(collections).toEqual([{ ratingKey: '4501', title: 'ون' }]);
  });

  it('decodes titles and file paths in item metadata', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        new Response(
          `<MediaContainer size="1">
            <Video ratingKey="7" type="movie" title="Tom &amp;amp; &#1608;" year="2019">
              <Media id="1" videoResolution="1080">
                <Part id="2" key="/library/parts/2/file.mkv" file="/media/&#1608; &amp; x.mkv" size="10" />
              </Media>
            </Video>
          </MediaContainer>`,
          { status: 200 },
        ),
      ),
    );

    const details = await new PlexServerService().getMetadataDetails({
      ...request,
      ratingKey: '7',
    });

    expect(details?.title).toBe('Tom & و');
    expect(details?.year).toBe(2019);
    expect(details?.media[0]?.parts[0]?.file).toBe('/media/و & x.mkv');
  });

  describe('titles that look like numbers', () => {
    const respondWith = (rows: string) =>
      fetchMock.mockImplementation(() =>
        Promise.resolve(
          new Response(
            `<MediaContainer size="1" totalSize="1">${rows}</MediaContainer>`,
            { status: 200 },
          ),
        ),
      );

    it('lists a collection called 300', async () => {
      respondWith('<Directory ratingKey="43792" title="300" />');

      await expect(
        new PlexServerService().listCollectionsForSectionKey({
          ...request,
          librarySectionKey: '1',
        }),
      ).resolves.toEqual([{ ratingKey: '43792', title: '300' }]);
    });

    it('does not replace a film title with its rating key', async () => {
      respondWith(
        '<Video ratingKey="211704" type="movie" title="1917" year="2019"><Guid id="tmdb://530915" /></Video>',
      );

      await expect(
        new PlexServerService().listMoviesWithTmdbIdsForSectionKey({
          ...request,
          librarySectionKey: '1',
        }),
      ).resolves.toEqual([
        expect.objectContaining({
          ratingKey: '211704',
          title: '1917',
          tmdbId: 530915,
          year: 2019,
        }),
      ]);
    });

    it('does not replace a show title with its rating key', async () => {
      respondWith(
        '<Directory ratingKey="88" type="show" title="24" year="2001"><Guid id="tvdb://76290" /></Directory>',
      );

      await expect(
        new PlexServerService().listShowsWithTvdbIdsForSectionKey({
          ...request,
          librarySectionKey: '3',
        }),
      ).resolves.toEqual([
        expect.objectContaining({ ratingKey: '88', title: '24', year: 2001 }),
      ]);
    });
  });
});

describe('PlexServerService collection mode', () => {
  let fetchMock: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  it.each([-1, 2] as const)(
    'writes collectionMode %i to the collection prefs',
    async (mode) => {
      fetchMock.mockResolvedValue(new Response('', { status: 200 }));

      await new PlexServerService().setCollectionMode({
        baseUrl: 'http://plex.local:32400',
        token: 'plex-token',
        collectionRatingKey: '123',
        mode,
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toContain(
        `/library/metadata/123/prefs?collectionMode=${mode}`,
      );
      expect(init?.method).toBe('PUT');
    },
  );
});
