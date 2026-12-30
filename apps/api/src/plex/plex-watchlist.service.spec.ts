import { PlexWatchlistService } from './plex-watchlist.service';

describe('PlexWatchlistService non-Latin titles', () => {
  let fetchMock: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        new Response(
          `<MediaContainer size="2">
            <Video ratingKey="a1" type="movie" title="&#1608;&#1606;" year="2019" />
            <Video ratingKey="a2" type="movie" title="???" year="2019" />
          </MediaContainer>`,
          { status: 200 },
        ),
      ),
    );
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  it('decodes titles and keeps the year a number', async () => {
    const { items } = await new PlexWatchlistService().listWatchlist({
      token: 'token',
      kind: 'movie',
    });

    expect(items[0]).toEqual({
      ratingKey: 'a1',
      title: 'ون',
      year: 2019,
      type: 'movie',
    });
  });

  it.each([
    ['the same Arabic title', 'ون', 1],
    ['a different Arabic title', 'رحلة', 0],
    ['a title without letters or digits', '!!!', 0],
  ])('looks up %s', async (_name, title, attempted) => {
    const result =
      await new PlexWatchlistService().removeMovieFromWatchlistByTitle({
        token: 'token',
        title,
        year: 2019,
        dryRun: true,
      });

    expect(result.attempted).toBe(attempted);
  });

  it('keeps a film whose title is a number', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        new Response(
          `<MediaContainer size="1">
            <Video ratingKey="a3" type="movie" title="1917" year="2019" />
          </MediaContainer>`,
          { status: 200 },
        ),
      ),
    );

    const { items } = await new PlexWatchlistService().listWatchlist({
      token: 'token',
      kind: 'movie',
    });

    expect(items).toEqual([
      { ratingKey: 'a3', title: '1917', year: 2019, type: 'movie' },
    ]);
  });
});
