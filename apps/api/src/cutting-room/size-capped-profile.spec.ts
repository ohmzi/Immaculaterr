import {
  buildSizeBlockFormat,
  buildSizeCappedProfile,
  buildSizeCappedSpec,
  buildSizePreferenceFormat,
} from './size-capped-profile';

describe('size-capped-profile', () => {
  it('builds a block format with a SizeSpecification over the cap', () => {
    const format = buildSizeBlockFormat('Block >10GB', 10) as {
      name: string;
      specifications: Array<{
        implementation: string;
        fields: Array<{ name: string; value: number }>;
      }>;
    };
    expect(format.name).toBe('Block >10GB');
    expect(format.specifications).toHaveLength(1);
    expect(format.specifications[0].implementation).toBe('SizeSpecification');
    expect(format.specifications[0].fields).toEqual([
      { name: 'min', value: 10 },
      { name: 'max', value: 10000 },
    ]);
  });

  it('builds a preference format spanning the sweet spot', () => {
    const format = buildSizePreferenceFormat('1-2GB', 1, 2) as {
      specifications: Array<{ fields: Array<{ name: string; value: number }> }>;
    };
    expect(format.specifications[0].fields).toEqual([
      { name: 'min', value: 1 },
      { name: 'max', value: 2 },
    ]);
  });

  it('builds a block format for releases below a minimum', () => {
    const format = buildSizeBlockFormat('Block <5GB', 0, 5) as {
      specifications: Array<{
        name: string;
        fields: Array<{ name: string; value: number }>;
      }>;
    };
    expect(format.specifications[0].name).toBe('Between 0 and 5 GB');
    expect(format.specifications[0].fields).toEqual([
      { name: 'min', value: 0 },
      { name: 'max', value: 5 },
    ]);
  });

  describe('buildSizeCappedSpec', () => {
    it("keeps today's movie profile for the default window", () => {
      expect(buildSizeCappedSpec('movie', 0, 10)).toEqual({
        profileName: 'Immaculaterr 10GB Movie Cap',
        blockFormats: [
          { name: 'Immaculaterr: Block >10GB Movie', minGb: 10, maxGb: 10000 },
        ],
        idealFormatName: null,
        idealMinGb: 0,
        idealMaxGb: 0,
      });
    });

    it("keeps today's episode profile for the default window", () => {
      expect(buildSizeCappedSpec('episode', 0, 3)).toEqual({
        profileName: 'Immaculaterr 3GB Episode Cap',
        blockFormats: [
          { name: 'Immaculaterr: Block >3GB Episode', minGb: 3, maxGb: 10000 },
        ],
        idealFormatName: 'Immaculaterr: 1-2GB Episode Sweet Spot',
        idealMinGb: 1,
        idealMaxGb: 2,
      });
    });

    it('blocks both sides of a movie window', () => {
      expect(buildSizeCappedSpec('movie', 5, 15)).toMatchObject({
        profileName: 'Immaculaterr 5-15GB Movie Cap',
        blockFormats: [
          { name: 'Immaculaterr: Block >15GB Movie', minGb: 15, maxGb: 10000 },
          { name: 'Immaculaterr: Block <5GB Movie', minGb: 0, maxGb: 5 },
        ],
      });
    });

    it('drops the episode sweet spot when a minimum is set', () => {
      expect(buildSizeCappedSpec('episode', 1, 4)).toMatchObject({
        profileName: 'Immaculaterr 1-4GB Episode Cap',
        blockFormats: [
          { name: 'Immaculaterr: Block >4GB Episode', minGb: 4, maxGb: 10000 },
          { name: 'Immaculaterr: Block <1GB Episode', minGb: 0, maxGb: 1 },
        ],
        idealFormatName: null,
      });
    });

    it('drops the episode sweet spot when it would exceed the maximum', () => {
      expect(buildSizeCappedSpec('episode', 0, 1.5)).toMatchObject({
        profileName: 'Immaculaterr 1.5GB Episode Cap',
        idealFormatName: null,
      });
    });
  });

  describe('buildSizeCappedProfile', () => {
    const schema = {
      id: 0,
      name: '',
      upgradeAllowed: false,
      cutoff: 0,
      minFormatScore: 5,
      cutoffFormatScore: 5,
      items: [
        { quality: { id: 0, name: 'Unknown' }, items: [], allowed: false },
        { quality: { id: 24, name: 'WORKPRINT' }, items: [], allowed: false },
        {
          id: 1001,
          name: 'WEB 720p',
          items: [
            { quality: { id: 14, name: 'WEBRip-720p' }, allowed: false },
            { quality: { id: 5, name: 'WEBDL-720p' }, allowed: false },
          ],
          allowed: false,
        },
        {
          id: 1002,
          name: 'WEB 1080p',
          items: [
            { quality: { id: 15, name: 'WEBRip-1080p' }, allowed: false },
            { quality: { id: 3, name: 'WEBDL-1080p' }, allowed: false },
          ],
          allowed: false,
        },
        { quality: { id: 7, name: 'Bluray-1080p' }, items: [], allowed: false },
        { quality: { id: 30, name: 'Remux-1080p' }, items: [], allowed: false },
        { quality: { id: 22, name: 'BR-DISK' }, items: [], allowed: false },
        { quality: { id: 31, name: 'Raw-HD' }, items: [], allowed: false },
      ],
      formatItems: [],
      language: { id: 1, name: 'Any' },
    };
    const formats = [
      { id: 7, name: 'Block >10GB Movie' },
      { id: 3, name: 'Some other format' },
    ];

    const profile = buildSizeCappedProfile({
      name: 'Size Cap',
      schema,
      formats,
      formatScores: new Map([[7, -10000]]),
    }) as Record<string, unknown> & {
      items: Array<{ allowed: boolean; quality?: { name: string } }>;
      formatItems: Array<{ format: number; score: number }>;
    };

    it('allows sensible qualities and blocks disc images and unknowns', () => {
      const byName = new Map(
        profile.items.map((item) => [
          (item as { name?: string }).name ?? item.quality?.name ?? '',
          item.allowed,
        ]),
      );
      expect(byName.get('Unknown')).toBe(false);
      expect(byName.get('BR-DISK')).toBe(false);
      expect(byName.get('Raw-HD')).toBe(false);
      expect(byName.get('WORKPRINT')).toBe(false);
      expect(byName.get('WEB 720p')).toBe(true);
      expect(byName.get('WEB 1080p')).toBe(true);
      expect(byName.get('Bluray-1080p')).toBe(true);
      expect(byName.get('Remux-1080p')).toBe(true);
    });

    it('cuts off at the group containing WEBDL-1080p and enables upgrades', () => {
      expect(profile['cutoff']).toBe(1002);
      expect(profile['upgradeAllowed']).toBe(true);
    });

    it('scores the block format -10000 and everything else 0', () => {
      expect(profile.formatItems).toEqual([
        { format: 7, name: 'Block >10GB Movie', score: -10000 },
        { format: 3, name: 'Some other format', score: 0 },
      ]);
      expect(profile['minFormatScore']).toBe(0);
      expect(profile['cutoffFormatScore']).toBe(0);
    });

    it('names the profile and drops the schema id', () => {
      expect(profile['name']).toBe('Size Cap');
      expect(profile['id']).toBeUndefined();
    });

    it('does not mutate the schema it was given', () => {
      expect(schema.name).toBe('');
      expect(schema.items[3].allowed).toBe(false);
    });
  });
});
