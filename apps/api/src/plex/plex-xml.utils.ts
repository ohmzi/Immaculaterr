import { XMLParser } from 'fast-xml-parser';
import { decodePlexTextEntities } from '../lib/title-normalize';

// Attributes that hold free text, where "300" or "007" is a name, not a number.
const TEXT_ATTRIBUTES = new Set([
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
]);

/** Parses Plex XML: text attributes stay strings, other values become numbers or booleans. */
export const plexXmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseAttributeValue: true,
  allowBooleanAttributes: true,
  processEntities: false,
  attributeValueProcessor: (name: string, value: string) => {
    const decoded = decodePlexTextEntities(value);
    // Returning undefined tells the parser to keep the original string as is.
    if (decoded === value && TEXT_ATTRIBUTES.has(name)) return undefined;
    return decoded;
  },
});
