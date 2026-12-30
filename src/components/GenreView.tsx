import React, { useState, useEffect, useRef } from 'react';
import { 
  ChevronLeft, 
  X, 
  Star, 
  Check, 
  Clock, 
  Loader2, 
  Film, 
  Tv, 
  AlertTriangle
} from 'lucide-react';
import { MediaItem, MediaRequest } from '../types';
import { useI18n } from '../i18n';
import { FollowButton } from './FollowButton';

export type GenreFilterType =
  | 'genre'
  | 'studio'
  | 'network'
  | 'keyword'
  | 'language'
  | 'trending'
  | 'popular_movies'
  | 'upcoming_movies'
  | 'popular_series'
  | 'upcoming_series';

interface GenreViewProps {
  filterType: GenreFilterType;
  filterId: number | string;
  filterName: string;
  mediaType?: 'movie' | 'tv' | 'all';
  onBack: () => void;
  onSelectMedia: (media: MediaItem) => void;
  requests?: MediaRequest[];
  currentUserId?: string;
}

export const GenreView: React.FC<GenreViewProps> = ({
  filterType,
  filterId,
  filterName,
  mediaType: initialMediaType = 'movie',
  onBack,
  onSelectMedia,
  requests = [],
  currentUserId
}) => {
  const { t, lang } = useI18n();
  const [mediaType, setMediaType] = useState<'movie' | 'tv' | 'all'>(initialMediaType);
  const [items, setItems] = useState<MediaItem[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [sortBy, setSortBy] = useState<'popularity' | 'date' | 'rating' | 'title'>('popularity');
  
  const observerTarget = useRef<HTMLDivElement>(null);
  const loadingMoreLockRef = useRef(false);
  const loadMoreDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fetchAbortRef = useRef<AbortController | null>(null);

  // Map Movie <-> TV TMDB genre IDs when switching mediaType toggle
  const resolveEffectiveGenreId = (id: number, targetType: 'movie' | 'tv'): number => {
    const movieToTv: Record<number, number> = {
      28: 10759,   // Action -> Action & Adventure
      12: 10759,   // Adventure -> Action & Adventure
      878: 10765,  // Science-Fiction -> Sci-Fi & Fantasy
      14: 10765,   // Fantasy -> Sci-Fi & Fantasy
      10752: 10768,// War -> War & Politics
      53: 9648,    // Thriller -> Mystery (closest TV genre on TMDB)
      27: 9648,    // Horror -> Mystery (closest TV genre on TMDB)
    };
    const tvToMovie: Record<number, number> = {
      10759: 28,   // Action & Adventure -> Action
      10765: 878,  // Sci-Fi & Fantasy -> Science-Fiction
      10768: 10752,// War & Politics -> War
    };
    if (targetType === 'tv') return movieToTv[id] ?? id;
    return tvToMovie[id] ?? id;
  };

  // Fetch items for given page (with AbortController to prevent stale filter overwrites)
  const fetchPage = async (pageNum: number, isInitial: boolean = false) => {
    if (isInitial) {
      if (fetchAbortRef.current) fetchAbortRef.current.abort();
      fetchAbortRef.current = new AbortController();
      setLoading(true);
    } else {
      setLoadingMore(true);
    }
    const signal = fetchAbortRef.current?.signal;

    try {
      let url = '';
      if (filterType === 'genre') {
        const type = mediaType === 'tv' ? 'tv' : 'movie';
        const effectiveGenreId = resolveEffectiveGenreId(Number(filterId), type);
        url = `/api/media/discover/genre?type=${type}&genreId=${effectiveGenreId}&page=${pageNum}`;
      } else if (filterType === 'studio') {
        url = `/api/media/discover/studio/${filterId}?page=${pageNum}`;
      } else if (filterType === 'network') {
        url = `/api/media/discover/network/${filterId}?page=${pageNum}`;
      } else if (filterType === 'keyword') {
        const type = mediaType === 'tv' ? 'tv' : 'movie';
        url = `/api/media/discover/keyword/${filterId}?type=${type}&page=${pageNum}`;
      } else if (filterType === 'language') {
        const type = mediaType === 'tv' ? 'tv' : 'movie';
        url = `/api/media/discover/language/${encodeURIComponent(String(filterId))}?type=${type}&page=${pageNum}`;
      } else if (filterType === 'trending') {
        url = `/api/media/trending?page=${pageNum}`;
      } else if (filterType === 'popular_movies') {
        url = `/api/media/movies/popular?page=${pageNum}`;
      } else if (filterType === 'upcoming_movies') {
        url = `/api/media/movies/upcoming?page=${pageNum}`;
      } else if (filterType === 'popular_series') {
        url = `/api/media/series/popular?page=${pageNum}`;
      } else if (filterType === 'upcoming_series') {
        url = `/api/media/series/upcoming?page=${pageNum}`;
      }

      const sep = url.includes('?') ? '&' : '?';
      const res = await fetch(`${url}${sep}lang=${lang}`, signal ? { signal } : undefined);
      if (signal?.aborted) return;
      if (res.ok) {
        const data = await res.json();
        // The query may have changed/was aborted while the JSON body was being read.
        if (signal?.aborted) return;
        const newResults: MediaItem[] = data.results || [];

        if (isInitial) {
          setItems(newResults);
        } else {
          setItems(prev => {
            const existingIds = new Set(prev.map(i => i.id));
            const uniqueNew = newResults.filter(i => !existingIds.has(i.id));
            return [...prev, ...uniqueNew];
          });
        }

        // Stop paginating immediately when an empty or partial final page is returned
        if (newResults.length === 0 || newResults.length < 15) {
          setTotalPages(pageNum);
        } else {
          setTotalPages(data.totalPages || 50);
        }
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      console.error('Erreur lors du chargement des résultats par genre:', err);
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
        setLoadingMore(false);
        loadingMoreLockRef.current = false;
      }
    }
  };

  // Reset page & list when filters change
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
    setPage(1);
    loadingMoreLockRef.current = false;
    fetchPage(1, true);
    return () => {
      if (fetchAbortRef.current) {
        fetchAbortRef.current.abort();
        fetchAbortRef.current = null;
      }
    };
  }, [filterType, filterId, mediaType, lang]);

  // Infinite Scroll Observer (anticipated trigger + debounce + sync lock, matching Movies page)
  useEffect(() => {
    const hasMore = page < totalPages;
    if (!observerTarget.current || !hasMore || loading) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && !loading && !loadingMore && !loadingMoreLockRef.current && page < totalPages) {
          if (loadMoreDebounceRef.current) clearTimeout(loadMoreDebounceRef.current);
          loadMoreDebounceRef.current = setTimeout(() => {
            if (loadingMoreLockRef.current || loading || loadingMore || page >= totalPages) return;
            loadingMoreLockRef.current = true;
            const nextPage = page + 1;
            setPage(nextPage);
            fetchPage(nextPage, false);
          }, 120);
        }
      },
      { rootMargin: '900px 0px' }
    );

    const target = observerTarget.current;
    observer.observe(target);

    return () => {
      observer.disconnect();
      if (loadMoreDebounceRef.current) {
        clearTimeout(loadMoreDebounceRef.current);
        loadMoreDebounceRef.current = null;
      }
    };
  }, [loading, loadingMore, page, totalPages]);

  // Sort local items (preserve native TMDB order when sortBy === 'popularity')
  const sortedItems = sortBy === 'popularity'
    ? items
    : [...items].sort((a, b) => {
        if (sortBy === 'date') {
          const dateA = new Date(a.releaseDate || '1970-01-01').getTime();
          const dateB = new Date(b.releaseDate || '1970-01-01').getTime();
          return dateB - dateA;
        }
        if (sortBy === 'rating') {
          return (b.rating || 0) - (a.rating || 0);
        }
        if (sortBy === 'title') {
          return a.title.localeCompare(b.title);
        }
        return 0;
      });

  // Render Status indicator pill
  const renderStatusPill = (status?: string) => {
    if (status === 'available') {
      return (
        <span className="w-6 h-6 rounded-full bg-emerald-500 text-slate-950 flex items-center justify-center shadow-lg border border-emerald-300/40" title={t('status.available')}>
          <Check size={13} strokeWidth={3.5} />
        </span>
      );
    }
    if (status === 'partially_available') {
      return (
        <span className="w-6 h-6 rounded-full bg-amber-500 text-zinc-950 flex items-center justify-center shadow-lg border border-amber-300/60 text-[10px] font-bold" title={t('status.partially_available')}>
          ½
        </span>
      );
    }
    if (status === 'error') {
      return (
        <span className="w-6 h-6 rounded-full bg-amber-500 text-zinc-950 flex items-center justify-center shadow-lg border border-amber-300/60" title={t('status.error')}>
          <AlertTriangle size={12} strokeWidth={3} />
        </span>
      );
    }
    if (status === 'downloading') {
      return (
        <span className="w-6 h-6 rounded-full bg-blue-500 text-white flex items-center justify-center shadow-lg border border-blue-300/50" title={t('status.downloading')}>
          <Loader2 size={12} strokeWidth={3} className="animate-spin" />
        </span>
      );
    }
    if (status === 'requested' || status === 'approved' || status === 'pending') {
      return (
        <span className="w-6 h-6 rounded-full bg-zinc-900/95 text-zinc-200 border border-zinc-700 flex items-center justify-center shadow-lg" title={t('status.requested')}>
          <Clock size={12} />
        </span>
      );
    }
    if (status === 'declined') {
      return (
        <span className="w-6 h-6 rounded-full bg-rose-500 text-white flex items-center justify-center shadow-lg border border-rose-400/40" title={t('status.declined')}>
          <X size={12} strokeWidth={3} />
        </span>
      );
    }
    return null;
  };

  const isCatalogSection = [
    'trending',
    'popular_movies',
    'upcoming_movies',
    'popular_series',
    'upcoming_series',
  ].includes(filterType);

  const mainCategoryTitle = isCatalogSection
    ? filterName
    : filterType === 'genre'
    ? mediaType === 'movie'
      ? t('common.movies')
      : t('common.seriesPlural')
    : filterType === 'language'
    ? t('detail.originalLanguage')
    : filterType === 'studio'
    ? 'Studio'
    : filterType === 'network'
    ? (lang === 'en' ? 'Network' : 'Diffuseur')
    : (lang === 'en' ? 'Tag / Keyword' : 'Tag / Mot-clé');

  const sectionSubtitle =
    filterType === 'trending'
      ? (lang === 'en' ? 'Most popular movies and series this week' : 'Films et séries les plus populaires cette semaine')
      : filterType === 'popular_movies'
      ? (lang === 'en' ? 'Most watched and requested movies right now' : 'Les films les plus regardés et demandés du moment')
      : filterType === 'upcoming_movies'
      ? (lang === 'en' ? 'Upcoming theatrical releases to discover and pre-request' : 'Prochaines sorties cinéma à découvrir et pré-demander')
      : filterType === 'popular_series'
      ? (lang === 'en' ? 'Most popular TV series right now' : 'Les séries TV les plus populaires du moment')
      : filterType === 'upcoming_series'
      ? (lang === 'en' ? 'Currently airing and upcoming TV series' : 'Séries actuellement en diffusion et nouveautés à venir')
      : filterType === 'language'
      ? (lang === 'en' ? 'Browse movies and series in this original language' : 'Tous les films et séries dans cette langue originale')
      : (lang === 'en' ? 'Explore catalog by genre & filters' : 'Exploration du catalogue par genre & filtres');

  return (
    <div className="space-y-6 pb-16 text-gray-100 font-sans">
      {/* Header bar */}
      <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <button
            onClick={onBack}
            className="p-2.5 rounded-xl bg-[#09090b] hover:bg-zinc-900 text-zinc-300 hover:text-white border border-zinc-800 hover:border-zinc-600 transition-colors cursor-pointer group"
            title="Retour"
          >
            <ChevronLeft size={18} className="group-hover:-translate-x-0.5 transition-transform" />
          </button>

          <div className="text-left">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
                {mainCategoryTitle}
              </h1>
              {!isCatalogSection && (
                <span className="px-2.5 py-0.5 rounded-md bg-[#09090b] text-zinc-200 border border-zinc-800 text-xs font-bold font-mono">
                  {filterName}
                </span>
              )}
              {items.length > 0 && (
                <span className="px-2 py-0.5 rounded-md bg-[#09090b] text-zinc-400 border border-zinc-800 text-[10px] font-mono font-bold">
                  {items.length} titres
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-400 mt-0.5">{sectionSubtitle}</p>
          </div>
        </div>

        {/* Filter Controls & Dropdowns */}
        <div className="flex flex-wrap items-center gap-2.5">
          {(filterType === 'studio' || filterType === 'network' || filterType === 'genre') && (
            <FollowButton
              followType={filterType}
              targetId={filterId}
              name={filterName}
              meta={{ mediaType: filterType === 'network' ? 'tv' : mediaType }}
              userId={currentUserId}
            />
          )}
          {(filterType === 'genre' || filterType === 'keyword' || filterType === 'language') && (
            <div className="flex items-center bg-[#09090b] p-1 rounded-xl border border-zinc-800">
              <button
                onClick={() => setMediaType('movie')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer ${
                  mediaType === 'movie'
                    ? 'bg-white text-zinc-950'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Film size={13} />
                <span>{t('common.movies')}</span>
              </button>
              <button
                onClick={() => setMediaType('tv')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer ${
                  mediaType === 'tv'
                    ? 'bg-white text-zinc-950'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Tv size={13} />
                <span>{t('common.seriesPlural')}</span>
              </button>
            </div>
          )}

          {/* Sort Dropdown */}
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as any)}
            className="bg-[#09090b] text-zinc-200 text-xs font-semibold px-3 py-2 rounded-xl border border-zinc-800 outline-none cursor-pointer focus:border-zinc-500"
          >
            <option value="popularity">Ordre par défaut</option>
            <option value="date">Date de sortie</option>
            <option value="rating">Note TMDB</option>
            <option value="title">Titre A-Z</option>
          </select>
        </div>
      </div>

      {/* Grid of Media Items */}
      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
          {Array.from({ length: 18 }).map((_, idx) => (
            <div 
              key={idx} 
              className="aspect-[2/3] rounded-xl bg-[#111113]/80 animate-pulse border border-zinc-800"
            />
          ))}
        </div>
      ) : sortedItems.length > 0 ? (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {(page < totalPages && sortedItems.length >= 6
              ? sortedItems.slice(0, Math.floor(sortedItems.length / 6) * 6)
              : sortedItems
            ).map((item) => {
              const year = item.releaseDate ? item.releaseDate.split('-')[0] : '';
              return (
                <div
                  key={item.id}
                  onClick={() => onSelectMedia(item)}
                  className="group cursor-pointer flex flex-col"
                >
                  <div className="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-[#111113] border border-zinc-800 shadow-md group-hover:shadow-black/40 group-hover:border-zinc-500 transition-all">
                    {item.posterUrl && !item.posterUrl.includes('unsplash.com') ? (
                      <img
                        src={item.posterUrl}
                        alt={item.title}
                        loading="lazy"
                        decoding="async"
                        width={200}
                        height={300}
                        onError={(e) => {
                          const img = e.currentTarget;
                          if (img.dataset.fallbackApplied === 'true') {
                            img.onerror = null;
                            return;
                          }
                          img.dataset.fallbackApplied = 'true';
                          const safeTitle = (item.title || 'Media').slice(0, 26).replace(/[&<>'"]/g, '');
                          img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='300' height='450' viewBox='0 0 300 450'><rect width='300' height='450' fill='#111113'/><text x='150' y='215' fill='#52525b' font-family='sans-serif' font-size='13' text-anchor='middle'>Affiche indisponible</text><text x='150' y='240' fill='#a1a1aa' font-family='sans-serif' font-size='15' font-weight='bold' text-anchor='middle'>${safeTitle}</text></svg>`)}`;
                        }}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-[#111113] text-zinc-500 p-4 text-center pb-14">
                        {item.type === 'movie' ? <Film size={28} className="text-zinc-600" /> : <Tv size={28} className="text-zinc-600" />}
                        <span className="text-[11px] font-medium text-zinc-500">Affiche indisponible</span>
                      </div>
                    )}

                    {/* Top-left TYPE BADGE */}
                    <div className="absolute top-2 left-2 z-20">
                      <span
                        className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded shadow-md backdrop-blur-md ${
                          item.type === 'movie'
                            ? 'bg-black/80 backdrop-blur-md text-zinc-100 border border-zinc-700'
                            : 'bg-zinc-800 text-white border border-zinc-700'
                        }`}
                      >
                        {item.type === 'movie' ? t('common.movieUpper') : t('common.seriesUpper')}
                      </span>
                    </div>

                    {/* Top-right Status Pill */}
                    <div className="absolute top-2 right-2 z-20">
                      {renderStatusPill(item.status)}
                    </div>

                    {/* Hover Overlay */}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/40 to-transparent opacity-0 group-hover:opacity-100 transition-opacity p-3 flex flex-col justify-end z-10">
                      <p className="text-white font-bold text-xs line-clamp-2">{item.title}</p>
                      <div className="flex items-center justify-between text-[10px] text-gray-300 font-mono mt-1">
                        {year && <span>{year}</span>}
                        {item.rating > 0 && (
                          <div className="flex items-center gap-1 text-amber-400">
                            <Star size={10} className="fill-amber-400" />
                            <span>{item.rating.toFixed(1)}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Loader indicator when fetching next pages */}
          {loadingMore && (
            <div className="flex items-center justify-center py-8 text-zinc-300 gap-2">
              <Loader2 size={24} className="animate-spin" />
              <span className="text-xs font-mono">Chargement d'éléments supplémentaires...</span>
            </div>
          )}

          {/* Trigger div for IntersectionObserver */}
          {page < totalPages && <div ref={observerTarget} className="h-2 w-full" />}
        </>
      ) : (
        <div className="p-12 text-center text-gray-400 text-sm bg-[#111113]/40 rounded-xl border border-zinc-800">
          Aucun média trouvé pour ce genre.
        </div>
      )}
    </div>
  );
};
