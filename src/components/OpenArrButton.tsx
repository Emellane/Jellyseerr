import React from 'react';
import { ExternalLink } from 'lucide-react';

export interface OpenArrButtonProps {
  mediaType: 'movie' | 'tv';
  radarrId?: number | string | null;
  sonarrId?: number | string | null;
  tmdbId?: number | string | null;
  titleSlug?: string | null;
  radarrBaseUrl?: string | null;
  sonarrBaseUrl?: string | null;
  externalUrl?: string | null;
  highlight?: boolean;
  className?: string;
}

function joinBaseUrl(baseUrl: string, path: string): string {
  const cleanBase = baseUrl.trim().replace(/\/+$/, '');
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `${cleanBase}${cleanPath}`;
}

/**
 * Contextual "Open in Radarr / Sonarr" button.
 * - Uses internal media slug / IDs and preserves reverse-proxy subpaths configured on base URLs.
 * - Opens directly on the media page when available, falls back to app home with a clear tooltip.
 * - Renders disabled when the target service URL is not configured.
 */
export const OpenArrButton: React.FC<OpenArrButtonProps> = ({
  mediaType,
  radarrId,
  sonarrId,
  tmdbId,
  titleSlug,
  radarrBaseUrl,
  sonarrBaseUrl,
  externalUrl,
  highlight = false,
  className = '',
}) => {
  const isMovie = mediaType === 'movie';
  const serviceName = isMovie ? 'Radarr' : 'Sonarr';
  const baseUrl = (isMovie ? radarrBaseUrl : sonarrBaseUrl)?.trim() || '';
  const internalId = isMovie ? radarrId : sonarrId;

  let href = '';
  let isDeepLink = false;

  if (externalUrl && /^https?:\/\//i.test(externalUrl)) {
    href = externalUrl;
    isDeepLink = /\/(movie|series)\/[^/?#]+/i.test(externalUrl);
  } else if (baseUrl && /^https?:\/\//i.test(baseUrl)) {
    const rawSlug = typeof titleSlug === 'string' ? titleSlug.trim() : '';
    const safeSlug = /^[a-zA-Z0-9._-]+$/.test(rawSlug) ? rawSlug : '';
    const safeTmdb = tmdbId && /^\d+$/.test(String(tmdbId).trim()) ? String(tmdbId).trim() : '';
    const safeInternal = internalId && /^\d+$/.test(String(internalId).trim()) ? String(internalId).trim() : '';
    if (isMovie) {
      const target = safeSlug || safeTmdb || safeInternal;
      if (target) {
        href = joinBaseUrl(baseUrl, `/movie/${encodeURIComponent(target)}`);
        isDeepLink = true;
      } else {
        href = joinBaseUrl(baseUrl, '/');
      }
    } else {
      if (safeSlug) {
        href = joinBaseUrl(baseUrl, `/series/${encodeURIComponent(safeSlug)}`);
        isDeepLink = true;
      } else {
        href = joinBaseUrl(baseUrl, '/');
      }
    }
  }

  const baseStyles =
    'px-2.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 transition-all border shrink-0 whitespace-nowrap';

  if (!href) {
    return (
      <span
        aria-disabled="true"
        title={`${serviceName} non configuré`}
        className={`${baseStyles} bg-[#09090b] text-zinc-600 border-zinc-800/80 cursor-not-allowed ${className}`}
      >
        <ExternalLink size={11} />
        <span className="hidden sm:inline">{serviceName}</span>
      </span>
    );
  }

  const tooltip = isDeepLink
    ? `Ouvrir la fiche dans ${serviceName}`
    : `Identifiant ${serviceName} introuvable — ouvre la page d'accueil de ${serviceName}`;

  const activeStyles = highlight
    ? 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-200 border-amber-500/35 hover:border-amber-400/60'
    : 'bg-[#09090b] hover:bg-zinc-900 text-zinc-200 border-zinc-800 hover:border-zinc-600';

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={tooltip}
      className={`${baseStyles} ${activeStyles} cursor-pointer no-underline ${className}`}
    >
      <ExternalLink size={11} />
      <span className="hidden sm:inline">{serviceName}</span>
    </a>
  );
};
