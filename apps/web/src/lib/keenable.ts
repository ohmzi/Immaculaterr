/** Turns a failed Keenable connection test into a message the user can act on. */
export function describeKeenableTestError(error: unknown): string {
  const message = (error instanceof Error ? error.message : String(error)).toLowerCase();
  if (message.includes('http 401') || message.includes('http 403')) {
    return 'Keenable API key is incorrect.';
  }
  if (message.includes('http 402')) return 'Your Keenable account is out of credit.';
  if (message.includes('http 429')) return 'Keenable is limiting requests. Try again shortly.';
  return 'Couldn’t connect to Keenable. Check your API key.';
}
