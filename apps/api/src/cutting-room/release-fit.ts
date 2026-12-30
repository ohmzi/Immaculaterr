export type ArrRelease = {
  size?: number;
  rejected?: boolean;
  rejections?: unknown[];
};

const BYTES_PER_GIB = 1024 ** 3;
// Radarr and Sonarr start every rejection about the file on disk this way.
// Those stop applying once the file is deleted; any other rejection does not.
const EXISTING_FILE_REJECTION = /^existing file\b/i;

function isUsableWithoutCurrentFile(release: ArrRelease): boolean {
  if (!release.rejected) return true;
  const rejections = release.rejections ?? [];
  return (
    rejections.length > 0 &&
    rejections.every(
      (reason) =>
        typeof reason === 'string' && EXISTING_FILE_REJECTION.test(reason),
    )
  );
}

/**
 * True when Radarr/Sonarr could grab at least one release inside the window
 * once the current file is gone. Limits match the arr Size condition: GiB,
 * above the minimum and up to the maximum.
 */
export function hasFittingRelease(
  releases: ArrRelease[],
  minGb: number,
  maxGb: number,
): boolean {
  return releases.some(
    (release) =>
      typeof release.size === 'number' &&
      release.size > minGb * BYTES_PER_GIB &&
      release.size <= maxGb * BYTES_PER_GIB &&
      isUsableWithoutCurrentFile(release),
  );
}
