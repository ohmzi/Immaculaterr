export type WebSearchConfig =
  | { provider: 'google'; apiKey: string; searchEngineId: string }
  | { provider: 'keenable'; apiKey: string };

function readField(doc: Record<string, unknown>, section: string, key: string) {
  const value = doc[section];
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

function readString(
  doc: Record<string, unknown>,
  section: string,
  key: string,
): string {
  const value = readField(doc, section, key);
  return typeof value === 'string' ? value.trim() : '';
}

/** Keenable wins when it is enabled and has a key; otherwise Google if fully configured. */
export function resolveWebSearchConfig(
  settings: Record<string, unknown>,
  secrets: Record<string, unknown>,
): WebSearchConfig | null {
  const keenableApiKey = readString(secrets, 'keenable', 'apiKey');
  if (readField(settings, 'keenable', 'enabled') === true && keenableApiKey) {
    return { provider: 'keenable', apiKey: keenableApiKey };
  }

  const apiKey = readString(secrets, 'google', 'apiKey');
  const searchEngineId = readString(settings, 'google', 'searchEngineId');
  if (
    readField(settings, 'google', 'enabled') === true &&
    apiKey &&
    searchEngineId
  ) {
    return { provider: 'google', apiKey, searchEngineId };
  }
  return null;
}
