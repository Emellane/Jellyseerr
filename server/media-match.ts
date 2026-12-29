// Identity matching shared by Radarr / Sonarr / Jellyfin catalog lookups.
//
// A common title must never override conflicting numeric identifiers: a remake or a
// same-named series from another year is a different work. When a numeric identifier
// is missing on one side, fall back to an exact normalized title and require the
// release years to agree whenever both sides know them.

export interface MediaIdentity {
  tmdbId?: unknown;
  tvdbId?: unknown;
  title?: unknown;
  originalTitle?: unknown;
  alternateTitles?: unknown;
  year?: unknown;
  releaseYear?: unknown;
  releaseDate?: unknown;
  productionYear?: unknown;
}

export function parsePositiveId(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

export function normalizeMediaTitle(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase().replace(/\s+/g, " ") : "";
}

function extractYear(value: unknown): string {
  if (typeof value === "number" && Number.isInteger(value) && value > 1800 && value < 3000) {
    return String(value);
  }
  if (typeof value !== "string") return "";
  const match = value.match(/(?:^|\D)((?:18|19|20)\d{2})(?:\D|$)/);
  return match ? match[1] : "";
}

function collectYears(identity: MediaIdentity): Set<string> {
  const years = new Set<string>();
  for (const raw of [identity.year, identity.releaseYear, identity.productionYear, identity.releaseDate]) {
    const year = extractYear(raw);
    if (year) years.add(year);
  }
  return years;
}

function collectTitles(identity: MediaIdentity): Set<string> {
  const titles = new Set<string>();
  const main = normalizeMediaTitle(identity.title);
  if (main) titles.add(main);
  const original = normalizeMediaTitle(identity.originalTitle);
  if (original) titles.add(original);
  if (Array.isArray(identity.alternateTitles)) {
    for (const alt of identity.alternateTitles) {
      const title = normalizeMediaTitle(
        typeof alt === "string" ? alt : (alt as { title?: unknown } | null)?.title
      );
      if (title) titles.add(title);
    }
  }
  return titles;
}

function titlesAndYearsCompatible(a: MediaIdentity, b: MediaIdentity): boolean {
  const aTitles = collectTitles(a);
  const bTitles = collectTitles(b);
  let sharedTitle = false;
  for (const title of aTitles) {
    if (bTitles.has(title)) {
      sharedTitle = true;
      break;
    }
  }
  if (!sharedTitle) return false;

  const aYears = collectYears(a);
  const bYears = collectYears(b);
  if (aYears.size === 0 || bYears.size === 0) return true;
  for (const year of aYears) {
    if (bYears.has(year)) return true;
  }
  return false;
}

export function matchesMovieIdentity(target: MediaIdentity, candidate: MediaIdentity): boolean {
  const targetTmdb = parsePositiveId(target.tmdbId);
  const candidateTmdb = parsePositiveId(candidate.tmdbId);
  if (targetTmdb !== null && candidateTmdb !== null) {
    return targetTmdb === candidateTmdb;
  }
  return titlesAndYearsCompatible(target, candidate);
}

export function matchesSeriesIdentity(target: MediaIdentity, candidate: MediaIdentity): boolean {
  const targetTmdb = parsePositiveId(target.tmdbId);
  const candidateTmdb = parsePositiveId(candidate.tmdbId);
  if (targetTmdb !== null && candidateTmdb !== null) {
    return targetTmdb === candidateTmdb;
  }
  const targetTvdb = parsePositiveId(target.tvdbId);
  const candidateTvdb = parsePositiveId(candidate.tvdbId);
  if (targetTvdb !== null && candidateTvdb !== null) {
    return targetTvdb === candidateTvdb;
  }
  return titlesAndYearsCompatible(target, candidate);
}
