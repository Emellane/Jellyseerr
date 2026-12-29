/**
 * Image performance helpers for sharp responsive TMDB srcset/sizes and idle next-batch prefetching.
 */

export const POSTER_SIZES = '(max-width: 640px) 170px, (max-width: 1024px) 220px, 215px';
export const BACKDROP_SIZES = '(max-width: 640px) 400px, (max-width: 1024px) 780px, 1280px';

const TMDB_SIZE_RE = /\/t\/p\/(w\d+|original)\//;

// Default stock poster used as a visual fallback when a media item has no artwork yet.
const PLACEHOLDER_POSTER_RE = /images\.unsplash\.com\/photo-1536440136628-849c177e76a1/i;

export function isPlaceholderPosterUrl(url?: string | null): boolean {
  return Boolean(url && PLACEHOLDER_POSTER_RE.test(url));
}

export function getTmdbPosterSrc(url?: string, preferred: 'w154' | 'w185' | 'w342' | 'w500' = 'w342'): string {
  if (!url) return '';
  if (url.includes('image.tmdb.org/t/p/')) {
    return url.replace(TMDB_SIZE_RE, `/t/p/${preferred}/`);
  }
  return url;
}

export function getTmdbPosterSrcSet(url?: string): string | undefined {
  if (!url || !url.includes('image.tmdb.org/t/p/')) return undefined;
  const w342 = url.replace(TMDB_SIZE_RE, '/t/p/w342/');
  const w500 = url.replace(TMDB_SIZE_RE, '/t/p/w500/');
  return `${w342} 342w, ${w500} 500w`;
}

export function getTmdbBackdropSrc(url?: string, preferred: 'w780' | 'w1280' = 'w1280'): string {
  if (!url) return '';
  if (url.includes('image.tmdb.org/t/p/')) {
    return url.replace(TMDB_SIZE_RE, `/t/p/${preferred}/`);
  }
  return url;
}

export function getTmdbBackdropSrcSet(url?: string): string | undefined {
  if (!url || !url.includes('image.tmdb.org/t/p/')) return undefined;
  const w780 = url.replace(TMDB_SIZE_RE, '/t/p/w780/');
  const w1280 = url.replace(TMDB_SIZE_RE, '/t/p/w1280/');
  return `${w780} 780w, ${w1280} 1280w`;
}

const prefetchedUrls = new Set<string>();

/**
 * Prefetch upcoming poster images during browser idle time to make infinite scrolling feel instant.
 */
export function prefetchPosters(urls: Array<string | undefined | null>, limit = 12): void {
  if (typeof window === 'undefined') return;
  const targetSize: 'w342' | 'w500' = (window.devicePixelRatio || 1) > 1.5 && window.innerWidth >= 640 ? 'w500' : 'w342';
  const queue = urls
    .filter((u): u is string => Boolean(u && u.includes('image.tmdb.org/t/p/')))
    .map((u) => getTmdbPosterSrc(u, targetSize))
    .filter((u) => !prefetchedUrls.has(u))
    .slice(0, limit);

  if (queue.length === 0) return;

  const run = () => {
    for (const src of queue) {
      prefetchedUrls.add(src);
      const img = new Image();
      img.decoding = 'async';
      img.src = src;
    }
  };

  if ('requestIdleCallback' in window) {
    (window as any).requestIdleCallback(run, { timeout: 1500 });
  } else {
    setTimeout(run, 150);
  }
}
