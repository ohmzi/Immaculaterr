import { plexXmlParser } from './plex-xml.utils';

const parseVideo = (attributes: string): Record<string, unknown> => {
  const xml = plexXmlParser.parse(
    `<MediaContainer><Video ${attributes} /></MediaContainer>`,
  ) as { MediaContainer: { Video: Record<string, unknown> } };
  return xml.MediaContainer.Video;
};

describe('plexXmlParser', () => {
  it.each(['300', '1917', '007', '9.10', '1e3', '0x10', '+1', 'true', 'False'])(
    'keeps the title "%s" exactly as Plex sent it',
    (title) => {
      expect(parseVideo(`title="${title}"`).title).toBe(title);
    },
  );

  it.each([
    'title',
    'parentTitle',
    'grandparentTitle',
    'librarySectionTitle',
    'subtitle',
    'tag',
    'name',
    'friendlyName',
    'username',
    'userName',
    'email',
    'invitedEmail',
    'file',
    'path',
  ])('keeps %s as text', (name) => {
    expect(parseVideo(`${name}="007"`)[name]).toBe('007');
  });

  it('still decodes entities in text', () => {
    expect(parseVideo('title="&#49;&#57;&#49;&#55;"').title).toBe('1917');
    expect(parseVideo('title="Tom &amp; Jerry"').title).toBe('Tom & Jerry');
  });

  it('still turns numeric fields into numbers', () => {
    expect(
      parseVideo(
        'ratingKey="7" year="2019" addedAt="1700000000" rating="7.5" size="10" allowSync="1"',
      ),
    ).toEqual({
      ratingKey: 7,
      year: 2019,
      addedAt: 1700000000,
      rating: 7.5,
      size: 10,
      allowSync: 1,
    });
  });
});
