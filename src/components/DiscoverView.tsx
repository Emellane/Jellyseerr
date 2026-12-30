import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Check, 
  Clock, 
  Loader2, 
  ChevronLeft, 
  ChevronRight,
  Filter,
  X,
  Star,
  Play,
  Plus,
  AlertTriangle
} from 'lucide-react';
import { MediaItem, MediaRequest } from '../types';
import { useI18n } from '../i18n';
import { getTmdbPosterSrc, getTmdbPosterSrcSet, getTmdbBackdropSrc, getTmdbBackdropSrcSet, POSTER_SIZES, BACKDROP_SIZES } from '../utils/imagePerf';
import {
  WATCHLIST_UPDATED_EVENT,
  fetchUserWatchlist,
  readCachedWatchlist,
  addToUserWatchlist,
  removeFromUserWatchlist,
  isItemInWatchlist,
} from '../utils/watchlist';

interface DiscoverViewProps {
  trendingMedia: MediaItem[];
  requests: MediaRequest[];
  isMediaLoading: boolean;
  selectedGenre: string | null;
  setSelectedGenre: (genre: string | null) => void;
  matchesGenre: (item: MediaItem, genre: string | null) => boolean;
  openRequestModal: (media: MediaItem) => void;
  onOpenManageModal?: (media: MediaItem) => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  handleSearch: (e: React.FormEvent) => void;
  searchResults: MediaItem[];
  hasSearched: boolean;
  isSearching: boolean;
  clearSearch: () => void;
  currentUser: any;
  onOpenGenreView?: (
    filterType: 'genre' | 'studio' | 'network' | 'trending' | 'popular_movies' | 'upcoming_movies' | 'popular_series' | 'upcoming_series',
    filterId: number,
    filterName: string,
    mediaType?: 'movie' | 'tv' | 'all'
  ) => void;
  onOpenCategoryOverview?: (tab: 'studios' | 'networks' | 'tv_genres' | 'movie_genres') => void;
  onNavigateToRequests?: () => void;
  onNavigateToWatchlist?: () => void;
}

// Genre definitions with background artwork and exact color overlays matching Jellyseerr design
const MOVIE_GENRES = [
  { id: 28, name: 'Action', overlay: 'bg-red-800/80', backdrop: 'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=360&q=75&auto=format' },
  { id: 16, name: 'Animation', overlay: 'bg-cyan-600/80', backdrop: 'https://images.unsplash.com/photo-1563089145-599997674d42?w=360&q=75&auto=format' },
  { id: 12, name: 'Aventure', overlay: 'bg-purple-700/80', backdrop: 'https://images.unsplash.com/photo-1464822759023-fed622ff2c3b?w=360&q=75&auto=format' },
  { id: 35, name: 'Comédie', overlay: 'bg-amber-600/80', backdrop: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=360&q=75&auto=format' },
  { id: 80, name: 'Crime', overlay: 'bg-blue-800/80', backdrop: 'https://images.unsplash.com/photo-1478760329108-5c3ed9d495a0?w=360&q=75&auto=format' },
  { id: 99, name: 'Documentaire', overlay: 'bg-stone-700/80', backdrop: 'https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?w=360&q=75&auto=format' },
  { id: 18, name: 'Drame', overlay: 'bg-lime-900/85', backdrop: 'https://images.unsplash.com/photo-1485846234645-a62644f84728?w=360&q=75&auto=format' },
  { id: 10751, name: 'Familial', overlay: 'bg-emerald-600/80', backdrop: 'https://images.unsplash.com/photo-1476703993599-0035a21b17a9?w=360&q=75&auto=format' },
  { id: 14, name: 'Fantastique', overlay: 'bg-sky-600/80', backdrop: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=360&q=75&auto=format' },
  { id: 10752, name: 'Guerre', overlay: 'bg-orange-700/85', backdrop: 'https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=360&q=75&auto=format' },
  { id: 36, name: 'Histoire', overlay: 'bg-amber-900/85', backdrop: 'https://images.unsplash.com/photo-1461360370896-922624d12aa1?w=360&q=75&auto=format' },
  { id: 27, name: 'Horreur', overlay: 'bg-zinc-950/90', backdrop: 'https://images.unsplash.com/photo-1509248961158-e54f6934749c?w=360&q=75&auto=format' },
  { id: 10402, name: 'Musique', overlay: 'bg-indigo-700/80', backdrop: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=360&q=75&auto=format' },
  { id: 9648, name: 'Mystère', overlay: 'bg-violet-900/85', backdrop: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=360&q=75&auto=format' },
  { id: 10749, name: 'Romance', overlay: 'bg-pink-700/80', backdrop: 'https://images.unsplash.com/photo-1518199266791-5375a83190b7?w=360&q=75&auto=format' },
  { id: 878, name: 'Science-Fiction', overlay: 'bg-teal-600/80', backdrop: 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=360&q=75&auto=format' },
  { id: 53, name: 'Thriller', overlay: 'bg-zinc-800/85', backdrop: 'https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=360&q=75&auto=format' },
  { id: 10770, name: 'Téléfilm', overlay: 'bg-rose-900/85', backdrop: 'https://images.unsplash.com/photo-1522869635100-9f4c5e86aa37?w=360&q=75&auto=format' },
  { id: 37, name: 'Western', overlay: 'bg-yellow-800/85', backdrop: 'https://images.unsplash.com/photo-1506744038136-46273834b3fb?w=360&q=75&auto=format' },
];

const TV_GENRES = [
  { id: 10759, name: 'Action & Adventure', overlay: 'bg-purple-800/85', backdrop: 'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=360&q=75&auto=format' },
  { id: 16, name: 'Animation', overlay: 'bg-cyan-600/85', backdrop: 'https://images.unsplash.com/photo-1563089145-599997674d42?w=360&q=75&auto=format' },
  { id: 35, name: 'Comédie', overlay: 'bg-amber-600/85', backdrop: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=360&q=75&auto=format' },
  { id: 80, name: 'Crime', overlay: 'bg-blue-800/85', backdrop: 'https://images.unsplash.com/photo-1478760329108-5c3ed9d495a0?w=360&q=75&auto=format' },
  { id: 99, name: 'Documentaire', overlay: 'bg-emerald-700/85', backdrop: 'https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?w=360&q=75&auto=format' },
  { id: 18, name: 'Drame', overlay: 'bg-lime-900/85', backdrop: 'https://images.unsplash.com/photo-1485846234645-a62644f84728?w=360&q=75&auto=format' },
  { id: 10751, name: 'Familial', overlay: 'bg-emerald-600/85', backdrop: 'https://images.unsplash.com/photo-1476703993599-0035a21b17a9?w=360&q=75&auto=format' },
  { id: 10762, name: 'Kids', overlay: 'bg-pink-600/85', backdrop: 'https://images.unsplash.com/photo-1563089145-599997674d42?w=360&q=75&auto=format' },
  { id: 9648, name: 'Mystère', overlay: 'bg-violet-900/85', backdrop: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=360&q=75&auto=format' },
  { id: 10763, name: 'News', overlay: 'bg-sky-800/85', backdrop: 'https://images.unsplash.com/photo-1504711434969-e33886168f5c?w=360&q=75&auto=format' },
  { id: 10764, name: 'Reality', overlay: 'bg-fuchsia-700/85', backdrop: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=360&q=75&auto=format' },
  { id: 10765, name: 'Science-Fiction & Fantastique', overlay: 'bg-teal-600/85', backdrop: 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=360&q=75&auto=format' },
  { id: 10766, name: 'Soap', overlay: 'bg-amber-900/85', backdrop: 'https://images.unsplash.com/photo-1518199266791-5375a83190b7?w=360&q=75&auto=format' },
  { id: 10767, name: 'Talk', overlay: 'bg-zinc-900', backdrop: 'https://images.unsplash.com/photo-1522869635100-9f4c5e86aa37?w=360&q=75&auto=format' },
  { id: 10768, name: 'War & Politics', overlay: 'bg-orange-800/85', backdrop: 'https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=360&q=75&auto=format' },
  { id: 37, name: 'Western', overlay: 'bg-yellow-800/85', backdrop: 'https://images.unsplash.com/photo-1506744038136-46273834b3fb?w=360&q=75&auto=format' },
];

const STUDIOS = [
  { id: 2, name: 'Walt Disney Pictures' },
  { id: 25, name: '20th Century Studios' },
  { id: 5, name: 'Sony Pictures' },
  { id: 174, name: 'Warner Bros.' },
  { id: 33, name: 'Universal Pictures' },
  { id: 4, name: 'Paramount Pictures' },
  { id: 3, name: 'Pixar' },
  { id: 521, name: 'DreamWorks Animation' },
  { id: 420, name: 'Marvel Studios' },
  { id: 9993, name: 'DC Studios' },
  { id: 41077, name: 'A24' },
];

const NETWORKS = [
  { id: 213, name: 'Netflix' },
  { id: 2739, name: 'Disney+' },
  { id: 1024, name: 'Prime Video' },
  { id: 2552, name: 'Apple TV+' },
  { id: 453, name: 'Hulu' },
  { id: 49, name: 'HBO / Max' },
  { id: 4330, name: 'Paramount+' },
  { id: 3353, name: 'Peacock' },
];

const STUDIO_LOGOS: Record<string, string> = {
  'Walt Disney Pictures': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/wdrCwmRnLFJhEoH8GSfymY85KHT.png',
  '20th Century Fox': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/nM2MfoMqzJQRiSynsDabOtFKetD.png',
  '20th Century Studios': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/nM2MfoMqzJQRiSynsDabOtFKetD.png',
  'Sony Pictures': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/xAb1o9HrSvKBo9mnXC8fJKDNu00.png',
  'Warner Bros.': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/zhD3hhtKB5qyv7ZeL4uLpNxgMVU.png',
  'Universal Pictures': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/8lvHyhjr8oUKOOy2dKXoALWKdp0.png',
  'Paramount Pictures': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/jay6WcMgagAklUt7i9Euwj1pzTF.png',
  'Pixar': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/1TjvGVDMYsj6JBxOAkUHpPEwLf7.png',
  'DreamWorks Animation': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/3BPX5VGBov8SDqTV7wC1L1xShAS.png',
  'Marvel Studios': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/mIkZDuulwMPzESbzF9lg3rD8CcO.png',
  'DC Studios': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/2Tc1P3Ac8M479naPp1kYT3izLS5.png',
  'A24': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/1ZXsGaFPgrgS6ZZGS37AqD5uU12.png',
};

const NETWORK_LOGOS: Record<string, string> = {
  'Netflix': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/wwemzKWzjKYJFfCeiB57q3r4Bcm.png',
  'Disney+': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/1edZOYAfoyZyZ3rklNSiUpXX30Q.png',
  'Prime Video': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/w7HfLNm9CWwRmAMU58udl2L7We7.png',
  'Apple TV+': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/bngHRFi794mnMq34gfVcm9nDxN1.png',
  'Hulu': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/pqUTCleNUiTLAVlelGxUgWn1ELh.png',
  'HBO / Max': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/tuomPhY2UtuPTqqFnKMVHvSb724.png',
  'HBO': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/tuomPhY2UtuPTqqFnKMVHvSb724.png',
  'Paramount+': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/fi83B1oztoS47xxcemFdPMhIzK.png',
  'Peacock': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/gIAcGTjKKr0KOHL5s4O36roJ8p7.png',
};

// Official TMDB Duotone Logo components for Studios
const StudioLogo = ({ name }: { name: string }) => {
  const logoUrl = STUDIO_LOGOS[name];
  if (logoUrl) {
    return (
      <img
        src={logoUrl}
        alt={name}
        loading="lazy"
        decoding="async"
        className="max-h-12 sm:max-h-14 max-w-[140px] sm:max-w-[160px] object-contain"
      />
    );
  }
  return <span className="text-white font-bold text-base">{name}</span>;
};

// Official TMDB Duotone Logo components for Networks
const NetworkLogo = ({ name }: { name: string }) => {
  const logoUrl = NETWORK_LOGOS[name];
  if (logoUrl) {
    return (
      <img
        src={logoUrl}
        alt={name}
        loading="lazy"
        decoding="async"
        className="max-h-11 sm:max-h-12 max-w-[135px] sm:max-w-[155px] object-contain"
      />
    );
  }
  return <span className="text-white font-bold text-base">{name}</span>;
};

export default function DiscoverView({
  trendingMedia,
  requests,
  isMediaLoading,
  selectedGenre,
  setSelectedGenre,
  matchesGenre,
  openRequestModal,
  onOpenManageModal,
  searchQuery,
  setSearchQuery,
  handleSearch,
  searchResults,
  hasSearched,
  isSearching,
  clearSearch,
  currentUser,
  onOpenGenreView,
  onOpenCategoryOverview,
  onNavigateToRequests,
  onNavigateToWatchlist
}: DiscoverViewProps) {
  const { t, lang } = useI18n();
  const [heroIndex, setHeroIndex] = useState(0);
  const [heroPaused, setHeroPaused] = useState(false);
  const [recentFilter, setRecentFilter] = useState<'all' | 'movie' | 'tv'>('all');

  useEffect(() => {
    if (heroPaused) return;
    const timer = setInterval(() => {
      if (!document.hidden) {
        setHeroIndex((prev) => prev + 1);
      }
    }, 8000);
    return () => clearInterval(timer);
  }, [heroPaused]);
  // Independent carousel state for each section
  const [recentlyAdded, setRecentlyAdded] = useState<MediaItem[]>([]);
  const [trending, setTrending] = useState<MediaItem[]>([]);
  const [popularMovies, setPopularMovies] = useState<MediaItem[]>([]);
  const [upcomingMovies, setUpcomingMovies] = useState<MediaItem[]>([]);
  const [popularSeries, setPopularSeries] = useState<MediaItem[]>([]);
  const [upcomingSeries, setUpcomingSeries] = useState<MediaItem[]>([]);
  const [watchlist, setWatchlist] = useState<MediaItem[]>([]);

  // Active filter state (when clicking studio, network, or genre pill)
  const [activeFilterTitle, setActiveFilterTitle] = useState<string | null>(null);
  const [filterResults, setFilterResults] = useState<MediaItem[]>([]);
  const [isFilterLoading, setIsFilterLoading] = useState(false);

  // Loading states per carousel section
  const [loadingStates, setLoadingStates] = useState({
    recentlyAdded: true,
    trending: true,
    popularMovies: true,
    upcomingMovies: true,
    popularSeries: true,
    upcomingSeries: true
  });

  // Carousel refs for smooth horizontal scrolling
  const carouselRefs = {
    recentlyAdded: useRef<HTMLDivElement>(null),
    requests: useRef<HTMLDivElement>(null),
    watchlist: useRef<HTMLDivElement>(null),
    trending: useRef<HTMLDivElement>(null),
    popularMovies: useRef<HTMLDivElement>(null),
    movieGenres: useRef<HTMLDivElement>(null),
    upcomingMovies: useRef<HTMLDivElement>(null),
    studios: useRef<HTMLDivElement>(null),
    popularSeries: useRef<HTMLDivElement>(null),
    tvGenres: useRef<HTMLDivElement>(null),
    upcomingSeries: useRef<HTMLDivElement>(null),
    networks: useRef<HTMLDivElement>(null),
  };

  const scrollContainer = (ref: React.RefObject<HTMLDivElement>, direction: 'left' | 'right') => {
    const el = ref.current;
    if (!el) return;
    const firstCard = el.firstElementChild as HTMLElement | null;
    if (firstCard) {
      const style = window.getComputedStyle(el);
      const gap = parseFloat(style.columnGap || style.gap || '16') || 16;
      const cardStep = firstCard.offsetWidth + gap;
      const visibleCards = Math.max(1, Math.round((el.clientWidth + gap) / cardStep));
      const cardsPerClick = visibleCards >= 4 ? 3 : visibleCards;
      const currentIdx = Math.round(el.scrollLeft / cardStep);
      const targetIdx = direction === 'right' ? currentIdx + cardsPerClick : Math.max(0, currentIdx - cardsPerClick);
      el.scrollTo({ left: targetIdx * cardStep, behavior: 'smooth' });
      return;
    }
    const scrollAmount = direction === 'left' ? -el.clientWidth : el.clientWidth;
    el.scrollBy({ left: scrollAmount, behavior: 'smooth' });
  };

  // Fetch sections from distinct backend endpoints on mount & language change
  useEffect(() => {
    let isMounted = true;

    // 1. Fetch Recently Added
    fetch(`/api/media/recently-added?lang=${lang}`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (isMounted && d?.results) {
          setRecentlyAdded(d.results);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (isMounted) setLoadingStates(prev => ({ ...prev, recentlyAdded: false }));
      });

    // 2. Fetch Trending (All week)
    fetch(`/api/media/trending?lang=${lang}`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (isMounted && d?.results) {
          setTrending(d.results);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (isMounted) setLoadingStates(prev => ({ ...prev, trending: false }));
      });

    // 3. Fetch Popular Movies
    fetch(`/api/media/movies/popular?lang=${lang}`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (isMounted && d?.results) {
          setPopularMovies(d.results);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (isMounted) setLoadingStates(prev => ({ ...prev, popularMovies: false }));
      });

    // 4. Fetch Upcoming Movies
    fetch(`/api/media/movies/upcoming?lang=${lang}`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (isMounted && d?.results) {
          setUpcomingMovies(d.results);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (isMounted) setLoadingStates(prev => ({ ...prev, upcomingMovies: false }));
      });

    // 5. Fetch Popular Series
    fetch(`/api/media/series/popular?lang=${lang}`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (isMounted && d?.results) {
          setPopularSeries(d.results);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (isMounted) setLoadingStates(prev => ({ ...prev, popularSeries: false }));
      });

    // 6. Fetch Upcoming Series
    fetch(`/api/media/series/upcoming?lang=${lang}`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (isMounted && d?.results) {
          setUpcomingSeries(d.results);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (isMounted) setLoadingStates(prev => ({ ...prev, upcomingSeries: false }));
      });

    return () => { isMounted = false; };
  }, [lang]);

  // Sync Watchlist from per-user SQLite backend (with offline cache & legacy localStorage migration)
  useEffect(() => {
    let cancelled = false;
    const userId = currentUser?.id;

    setWatchlist(readCachedWatchlist(userId));

    const refreshFromServer = () => {
      if (!userId) return;
      fetchUserWatchlist(lang, userId).then((items) => {
        if (!cancelled) setWatchlist(items);
      });
    };

    const syncFromLocalCache = () => {
      if (!cancelled) setWatchlist(readCachedWatchlist(userId));
    };

    refreshFromServer();
    window.addEventListener(WATCHLIST_UPDATED_EVENT, syncFromLocalCache);

    return () => {
      cancelled = true;
      window.removeEventListener(WATCHLIST_UPDATED_EVENT, syncFromLocalCache);
    };
  }, [currentUser?.id, lang]);

  // Handlers for Studio, Network & Genre pill clicks
  const handleSelectGenrePill = async (genreId: number, genreName: string, type: 'movie' | 'tv') => {
    if (onOpenGenreView) {
      onOpenGenreView('genre', genreId, genreName, type);
      return;
    }
    setActiveFilterTitle(`${type === 'movie' ? 'Films' : 'Séries'} — ${genreName}`);
    setIsFilterLoading(true);
    try {
      const res = await fetch(`/api/media/discover/genre?type=${type}&genreId=${genreId}`);
      const data = await res.json();
      setFilterResults(data.results || []);
    } catch (err) {
      console.error(err);
      setFilterResults([]);
    } finally {
      setIsFilterLoading(false);
    }
  };

  const handleSelectStudio = async (studioId: number, studioName: string) => {
    if (onOpenGenreView) {
      onOpenGenreView('studio', studioId, studioName, 'movie');
      return;
    }
    setActiveFilterTitle(`Studio — ${studioName}`);
    setIsFilterLoading(true);
    try {
      const res = await fetch(`/api/media/discover/studio/${studioId}`);
      const data = await res.json();
      setFilterResults(data.results || []);
    } catch (err) {
      console.error(err);
      setFilterResults([]);
    } finally {
      setIsFilterLoading(false);
    }
  };

  const handleSelectNetwork = async (networkId: number, networkName: string) => {
    if (onOpenGenreView) {
      onOpenGenreView('network', networkId, networkName, 'tv');
      return;
    }
    setActiveFilterTitle(`Diffuseur — ${networkName}`);
    setIsFilterLoading(true);
    try {
      const res = await fetch(`/api/media/discover/network/${networkId}`);
      const data = await res.json();
      setFilterResults(data.results || []);
    } catch (err) {
      console.error(err);
      setFilterResults([]);
    } finally {
      setIsFilterLoading(false);
    }
  };

  const clearFilter = () => {
    setActiveFilterTitle(null);
    setFilterResults([]);
  };

  // Card status dot rendering helper (Top Right corner)
  const renderCardStatusIndicator = (status?: string) => {
    switch (status) {
      case 'available':
        return (
          <div className="absolute top-2.5 right-2.5 flex items-center justify-center bg-emerald-500 text-slate-950 w-5.5 h-5.5 rounded-full shadow-lg border border-emerald-400/40 z-20" title={t('status.available')}>
            <Check size={12} strokeWidth={3.5} />
          </div>
        );
      case 'partially_available':
      case 'partially':
        return (
          <div className="absolute top-2.5 right-2.5 flex items-center justify-center bg-amber-500 text-zinc-950 w-5.5 h-5.5 rounded-full shadow-lg border border-amber-300/60 z-20" title={t('status.partially_available')}>
            <Clock size={11} strokeWidth={3} />
          </div>
        );
      case 'error':
        return (
          <div className="absolute top-2.5 right-2.5 flex items-center justify-center bg-amber-500 text-zinc-950 w-5.5 h-5.5 rounded-full shadow-lg border border-amber-300/60 z-20" title={t('status.error')}>
            <AlertTriangle size={11} strokeWidth={3} />
          </div>
        );
      case 'downloading':
        return (
          <div className="absolute top-2.5 right-2.5 flex items-center justify-center bg-blue-500 text-white w-5.5 h-5.5 rounded-full shadow-lg border border-blue-300/50 z-20" title={t('status.downloading')}>
            <Loader2 size={11} strokeWidth={3} className="animate-spin" />
          </div>
        );
      case 'pending':
      case 'requested':
      case 'approved':
        return (
          <div className="absolute top-2.5 right-2.5 flex items-center justify-center bg-zinc-900/95 text-zinc-200 w-5.5 h-5.5 rounded-full shadow-lg border border-zinc-700 z-20" title={t('status.requested')}>
            <Clock size={11} strokeWidth={3} />
          </div>
        );
      case 'declined':
        return (
          <div className="absolute top-2.5 right-2.5 flex items-center justify-center bg-rose-500 text-white w-5.5 h-5.5 rounded-full shadow-lg border border-rose-400/25 z-20" title={t('status.declined')}>
            <X size={11} strokeWidth={3} />
          </div>
        );
      default:
        return null;
    }
  };

  // Render Skeleton row helper matching pure 2:3 poster cards (0 CLS)
  const renderSkeletonRow = () => (
    <div className="flex gap-4 overflow-hidden pb-1.5 pt-1 px-1" aria-hidden="true">
      {Array.from({ length: 6 }).map((_, i) => (
        <div
          key={i}
          className="flex-shrink-0 w-[calc((100%-16px)/2)] sm:w-[calc((100%-32px)/3)] md:w-[calc((100%-48px)/4)] lg:w-[calc((100%-80px)/6)] aspect-[2/3] rounded-xl skeleton-shimmer border border-zinc-800/80 relative overflow-hidden"
        >
          <div className="absolute top-2.5 left-2.5 h-4 w-10 rounded bg-zinc-800/70" />
          <div className="absolute top-2.5 right-2.5 h-5 w-5 rounded-full bg-zinc-800/70" />
        </div>
      ))}
    </div>
  );

  // Render Header Section with Title and exact controls (< >)
  const renderSectionHeader = (
    title: string, 
    ref: React.RefObject<HTMLDivElement>, 
    showArrowCircle: boolean = true,
    overviewType?: 'studios' | 'networks' | 'tv_genres' | 'movie_genres'
  ) => {
    const handleHeaderClick = () => {
      if (overviewType && onOpenCategoryOverview) {
        onOpenCategoryOverview(overviewType);
      } else if ((title === 'Demandes récentes' || title === t('discover.recentRequests')) && onNavigateToRequests) {
        onNavigateToRequests();
      } else if ((title === 'Votre liste de suivi' || title === t('discover.watchlist')) && onNavigateToWatchlist) {
        onNavigateToWatchlist();
      } else if ((title === 'Tendances' || title === t('discover.trending')) && onOpenGenreView) {
        onOpenGenreView('trending', 0, t('discover.trending'), 'all');
      } else if ((title === 'Films populaires' || title === t('discover.popularMovies')) && onOpenGenreView) {
        onOpenGenreView('popular_movies', 0, t('discover.popularMovies'), 'movie');
      } else if ((title === 'Films à venir' || title === t('discover.upcomingMovies')) && onOpenGenreView) {
        onOpenGenreView('upcoming_movies', 0, t('discover.upcomingMovies'), 'movie');
      } else if ((title === 'Séries populaires' || title === t('discover.popularSeries')) && onOpenGenreView) {
        onOpenGenreView('popular_series', 0, t('discover.popularSeries'), 'tv');
      } else if ((title === 'Séries à venir' || title === t('discover.upcomingSeries')) && onOpenGenreView) {
        onOpenGenreView('upcoming_series', 0, t('discover.upcomingSeries'), 'tv');
      } else if ((title === 'Studios' || title === t('discover.studios')) && onOpenCategoryOverview) {
        onOpenCategoryOverview('studios');
      } else if ((title === 'Diffuseurs' || title === t('discover.networks')) && onOpenCategoryOverview) {
        onOpenCategoryOverview('networks');
      } else if ((title === 'Séries par genres' || title === t('discover.tvGenres')) && onOpenCategoryOverview) {
        onOpenCategoryOverview('tv_genres');
      } else if ((title === 'Films par genres' || title === t('discover.movieGenres')) && onOpenCategoryOverview) {
        onOpenCategoryOverview('movie_genres');
      } else {
        scrollContainer(ref, 'right');
      }
    };

    const sectionTitleMap: Record<string, string> = {
      'Demandes récentes': t('discover.recentRequests'),
      'Votre liste de suivi': t('discover.watchlist'),
      'Tendances': t('discover.trending'),
      'Films populaires': t('discover.popularMovies'),
      'Films par genres': t('discover.movieGenres'),
      'Films à venir': t('discover.upcomingMovies'),
      'Studios': t('discover.studios'),
      'Séries populaires': t('discover.popularSeries'),
      'Séries par genres': t('discover.tvGenres'),
      'Séries à venir': t('discover.upcomingSeries'),
      'Diffuseurs': t('discover.networks'),
    };
    const displayTitle = sectionTitleMap[title] || title;

    return (
      <div className="flex items-center justify-between mb-2 px-1">
        <div 
          className="flex items-center gap-2 group cursor-pointer" 
          onClick={handleHeaderClick}
        >
          <h2 className="text-lg sm:text-xl font-bold text-white tracking-tight font-sans group-hover:text-white transition-colors flex items-center gap-2">
            <span>{displayTitle}</span>
            {showArrowCircle && (
              <div className="w-6 h-6 rounded-lg bg-zinc-800/80 group-hover:bg-zinc-700 flex items-center justify-center text-zinc-200 group-hover:text-white transition-colors">
                <ChevronRight size={13} strokeWidth={2.5} />
              </div>
            )}
          </h2>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => scrollContainer(ref, 'left')}
            className="w-6 h-6 rounded-lg bg-zinc-800/80 hover:bg-zinc-700/90 text-zinc-200 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            title={t('detail.previous')}
          >
            <ChevronLeft size={13} strokeWidth={2.5} />
          </button>
          <button
            onClick={() => scrollContainer(ref, 'right')}
            className="w-6 h-6 rounded-lg bg-zinc-800/80 hover:bg-zinc-700/90 text-zinc-200 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            title={t('detail.next')}
          >
            <ChevronRight size={13} strokeWidth={2.5} />
          </button>
        </div>
      </div>
    );
  };

  const renderMediaCard = (item: MediaItem) => (
    <div
      key={item.id}
      onClick={() => openRequestModal(item)}
      className="flex-shrink-0 w-[calc((100%-16px)/2)] sm:w-[calc((100%-32px)/3)] md:w-[calc((100%-48px)/4)] lg:w-[calc((100%-80px)/6)] group cursor-pointer"
    >
      <div className="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-[#111113] border border-zinc-800 shadow-md group-hover:shadow-black/40 group-hover:border-zinc-500 transition-colors duration-150">
        <img 
          src={item.posterUrl ? getTmdbPosterSrc(item.posterUrl, 'w342') : 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=340&q=75&auto=format'} 
          srcSet={getTmdbPosterSrcSet(item.posterUrl)}
          sizes={POSTER_SIZES}
          width={500}
          height={750}
          alt={item.title}
          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300 ease-out"
          loading="lazy"
          decoding="async"
          onError={(e) => {
            const img = e.currentTarget;
            // Drop srcSet/sizes so the fallback src is actually used, and never loop on a broken fallback.
            if (img.dataset.fallbackApplied === 'true') {
              img.onerror = null;
              return;
            }
            img.dataset.fallbackApplied = 'true';
            img.removeAttribute('srcset');
            img.removeAttribute('sizes');
            img.src = 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=360&q=75&auto=format';
          }}
        />

        {/* Top-left Type badge */}
        <div className="absolute top-2.5 left-2.5 z-20">
          <span className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded shadow-md backdrop-blur-md ${
            item.type === 'movie' 
              ? 'bg-black/80 backdrop-blur-md text-zinc-100 border border-zinc-700' 
              : 'bg-zinc-800 text-white border border-zinc-700'
          }`}>
            {item.type === 'movie' ? t('common.movieUpper') : t('common.seriesUpper')}
          </span>
        </div>

        {/* Top-right Status dot */}
        {renderCardStatusIndicator(item.status)}

        {/* Hover overlay */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent opacity-0 group-hover:opacity-100 transition-opacity p-3 flex flex-col justify-end z-10">
          <p className="text-white font-bold text-xs line-clamp-2">{item.title}</p>
          <div className="flex items-center justify-between text-[10px] text-gray-300 mt-1 font-mono">
            <span>{item.releaseDate ? item.releaseDate.substring(0, 4) : ''}</span>
            {item.rating > 0 && (
              <span className="text-amber-400 flex items-center gap-0.5">
                <Star size={10} className="fill-amber-400 text-amber-400" /> {item.rating.toFixed(1)}
              </span>
            )}
          </div>
        </div>
      </div>
      <p className="mt-2 text-xs font-semibold text-zinc-200 leading-snug line-clamp-2 group-hover:text-white transition-colors">
        {item.title}
      </p>
    </div>
  );

  const heroSource = trending.length > 0 ? trending : trendingMedia;
  const heroCandidates = heroSource
    .filter((item) => item.backdropUrl && !item.backdropUrl.includes('unsplash.com'))
    .slice(0, 10);
  const effectiveHeroCandidates =
    heroCandidates.length > 0
      ? heroCandidates
      : heroSource.filter((item) => item.backdropUrl || item.posterUrl).slice(0, 10);
  const heroItem = effectiveHeroCandidates[heroIndex % Math.max(1, effectiveHeroCandidates.length)];

  // Preload next hero backdrop for instant, seamless slide transitions
  useEffect(() => {
    if (effectiveHeroCandidates.length < 2) return;
    const nextItem = effectiveHeroCandidates[(heroIndex + 1) % effectiveHeroCandidates.length];
    if (nextItem?.backdropUrl) {
      const img = new Image();
      const targetSize: 'w780' | 'w1280' = typeof window !== 'undefined' && window.innerWidth < 768 ? 'w780' : 'w1280';
      img.src = getTmdbBackdropSrc(nextItem.backdropUrl, targetSize);
    }
  }, [heroIndex, effectiveHeroCandidates]);

  const filteredRecentlyAdded = (recentlyAdded.length > 0 ? recentlyAdded : trendingMedia.slice(0, 12))
    .filter(item => recentFilter === 'all' || item.type === recentFilter);

  return (
    <div className="space-y-5 pb-12 text-zinc-100 font-sans">
      {/* ========================================================= */}
      {/* 0. STYLE CINÉMA – IMMERSIF HERO (TENDANCES ONLY - TOP 10) */}
      {/* ========================================================= */}
      {!activeFilterTitle && !heroItem && loadingStates.trending && (
        <div className="relative rounded-2xl overflow-hidden bg-[#111113] border border-zinc-800 min-h-[360px] sm:min-h-[410px] p-6 sm:p-8 flex flex-col justify-end" aria-hidden="true">
          <div className="flex flex-col sm:flex-row items-start sm:items-end gap-5 sm:gap-7 max-w-3xl">
            <div className="w-28 sm:w-40 md:w-44 aspect-[2/3] rounded-xl skeleton-shimmer border border-zinc-800 shrink-0" />
            <div className="flex-1 space-y-3.5 w-full">
              <div className="flex items-center gap-2">
                <div className="h-5 w-20 rounded-full skeleton-shimmer" />
                <div className="h-5 w-12 rounded-full skeleton-shimmer" />
                <div className="h-5 w-14 rounded-full skeleton-shimmer" />
              </div>
              <div className="h-9 sm:h-10 w-3/4 rounded-lg skeleton-shimmer" />
              <div className="space-y-2 max-w-xl">
                <div className="h-3.5 w-full rounded skeleton-shimmer" />
                <div className="h-3.5 w-4/5 rounded skeleton-shimmer" />
              </div>
              <div className="flex items-center gap-2.5 pt-1">
                <div className="h-10 w-36 rounded-xl skeleton-shimmer" />
                <div className="h-10 w-24 rounded-xl skeleton-shimmer" />
              </div>
            </div>
          </div>
        </div>
      )}
      {!activeFilterTitle && heroItem && (
        <section
          onMouseEnter={() => setHeroPaused(true)}
          onMouseLeave={() => setHeroPaused(false)}
          className="relative rounded-2xl overflow-hidden bg-[#111113] border border-zinc-800 shadow-2xl min-h-[360px] sm:min-h-[410px] flex flex-col lg:flex-row lg:justify-between items-stretch"
        >
          {/* Animated Backdrop Image with Cinema Vignette */}
          <AnimatePresence mode="wait">
            {(heroItem.backdropUrl || heroItem.posterUrl) && (
              <motion.div
                key={`hero-bg-${heroItem.id}`}
                initial={{ opacity: 0, scale: 1.04 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.55, ease: 'easeOut' }}
                className="absolute inset-0 z-0 pointer-events-none"
              >
                <img
                  src={getTmdbBackdropSrc(heroItem.backdropUrl || heroItem.posterUrl, 'w1280')}
                  srcSet={getTmdbBackdropSrcSet(heroItem.backdropUrl || heroItem.posterUrl)}
                  sizes={BACKDROP_SIZES}
                  width={1280}
                  height={720}
                  alt={heroItem.title}
                  loading="eager"
                  decoding="async"
                  fetchPriority="high"
                  className="w-full h-full object-cover object-[center_20%] opacity-85 brightness-[0.95] contrast-[1.06] saturate-[1.08]"
                />
                <div className="absolute inset-0 bg-gradient-to-r from-[#09090b] via-[#09090b]/65 via-45% to-transparent" />
                <div className="absolute inset-0 bg-gradient-to-t from-[#09090b] via-[#09090b]/25 to-black/10" />
              </motion.div>
            )}
          </AnimatePresence>

          {/* Left: Featured Poster (Jaquette) + Media Info */}
          <div className="relative z-10 flex-1 p-6 sm:p-8 flex flex-col justify-between gap-6 max-w-3xl">
            <AnimatePresence mode="wait">
              <motion.div
                key={`hero-content-${heroItem.id}`}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.3 }}
                className="flex flex-col sm:flex-row items-start sm:items-end gap-5 sm:gap-7 mt-auto"
              >
                {/* Main Featured Jaquette */}
                {heroItem.posterUrl && (
                  <div
                    onClick={() => openRequestModal(heroItem)}
                    className="w-28 sm:w-40 md:w-44 aspect-[2/3] rounded-xl overflow-hidden bg-zinc-900 border border-white/15 shadow-[0_20px_50px_rgba(0,0,0,0.85)] shrink-0 cursor-pointer group relative"
                    title={`Voir ${heroItem.title}`}
                  >
                    <img
                      src={getTmdbPosterSrc(heroItem.posterUrl, 'w342')}
                      srcSet={getTmdbPosterSrcSet(heroItem.posterUrl)}
                      sizes="(max-width: 640px) 112px, 176px"
                      width={342}
                      height={513}
                      alt={heroItem.title}
                      loading="eager"
                      fetchPriority="high"
                      decoding="async"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                    <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase bg-black/85 backdrop-blur-md text-zinc-100 border border-zinc-700">
                      {heroItem.type === 'movie' ? t('common.movieUpper') : t('common.seriesUpper')}
                    </span>
                    {renderCardStatusIndicator(heroItem.status)}
                  </div>
                )}

                <div className="flex-1 flex flex-col justify-end space-y-3 min-w-0">
                  {/* Top Metadata Strip */}
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white text-zinc-950 text-[10px] font-mono font-bold uppercase tracking-wider">
                      <Star size={10} className="fill-zinc-950" /> {t('discover.featured')}
                    </span>
                    {heroItem.rating > 0 && (
                      <span className="text-xs font-mono text-zinc-200 flex items-center gap-1 bg-black/60 backdrop-blur-md border border-white/10 px-2 py-0.5 rounded-full">
                        <Star size={11} className="fill-amber-400 text-amber-400" /> {heroItem.rating.toFixed(1)}
                      </span>
                    )}
                    {heroItem.releaseDate && (
                      <span className="text-xs font-mono text-zinc-300 bg-black/50 backdrop-blur-md border border-white/10 px-2 py-0.5 rounded-full">
                        {heroItem.releaseDate.substring(0, 4)}
                      </span>
                    )}
                    {heroItem.genres && heroItem.genres.slice(0, 2).map((genreName) => (
                      <span
                        key={genreName}
                        className="text-[11px] font-medium text-zinc-300 bg-black/50 backdrop-blur-md border border-white/10 px-2 py-0.5 rounded-full"
                      >
                        {genreName}
                      </span>
                    ))}
                  </div>

                  {/* Display Title */}
                  <h2 className="text-2xl sm:text-4xl font-black tracking-tight text-white leading-[1.1] drop-shadow-md">
                    {heroItem.title}
                  </h2>

                  {/* Synopsis */}
                  {heroItem.overview && (
                    <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed line-clamp-3 max-w-xl">
                      {heroItem.overview}
                    </p>
                  )}

                  {/* Primary & Secondary Actions */}
                  <div className="flex items-center gap-2.5 pt-1 flex-wrap">
                    <button
                      onClick={() => openRequestModal(heroItem)}
                      className="px-5 py-2.5 bg-white hover:bg-zinc-200 text-zinc-950 font-bold text-xs rounded-xl flex items-center gap-2 transition-all cursor-pointer shadow-lg active:scale-[0.98]"
                    >
                      <Play size={13} className="fill-zinc-950" />
                      <span>{heroItem.status === 'available' ? t('discover.viewDetails') : t('discover.watchOrRequest')}</span>
                    </button>
                    <button
                      onClick={() => {
                        const exists = isItemInWatchlist(watchlist, heroItem);
                        if (exists) {
                          removeFromUserWatchlist(heroItem, currentUser?.id).then(setWatchlist);
                        } else {
                          addToUserWatchlist(heroItem, lang, currentUser?.id).then(setWatchlist);
                        }
                      }}
                      className={`px-4 py-2.5 rounded-xl text-xs font-semibold border backdrop-blur-md flex items-center gap-1.5 transition-all cursor-pointer ${
                        isItemInWatchlist(watchlist, heroItem)
                          ? 'bg-zinc-800/90 text-white border-zinc-600'
                          : 'bg-black/55 hover:bg-zinc-900/90 text-zinc-200 border-white/15'
                      }`}
                    >
                      {isItemInWatchlist(watchlist, heroItem) ? <Check size={13} /> : <Plus size={13} />}
                      <span>{isItemInWatchlist(watchlist, heroItem) ? t('discover.inMyList') : t('discover.addToList')}</span>
                    </button>
                  </div>
                </div>
              </motion.div>
            </AnimatePresence>

            {/* Hero Prev/Next Arrows + Slide Dots */}
            {effectiveHeroCandidates.length > 1 && (
              <div className="inline-flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    setHeroIndex((prev) => (prev - 1 + effectiveHeroCandidates.length) % effectiveHeroCandidates.length)
                  }
                  className="w-6 h-6 rounded-lg bg-zinc-800/80 hover:bg-zinc-700/90 text-zinc-200 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                  title={t('detail.previous')}
                  aria-label={t('detail.previous')}
                >
                  <ChevronLeft size={13} strokeWidth={2.5} />
                </button>
                <div className="flex items-center gap-1.5" role="tablist" aria-label="Diapositives à la une">
                  {effectiveHeroCandidates.map((cand, idx) => {
                    const active = idx === heroIndex % effectiveHeroCandidates.length;
                    return (
                      <button
                        key={cand.id || idx}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        aria-label={`Diapositive ${idx + 1} sur ${effectiveHeroCandidates.length} : ${cand.title}`}
                        onClick={() => setHeroIndex(idx)}
                        className={`h-1.5 rounded-full transition-all cursor-pointer ${
                          active
                            ? 'w-5 bg-white'
                            : 'w-1.5 bg-zinc-500/70 hover:bg-zinc-300'
                        }`}
                      />
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setHeroIndex((prev) => (prev + 1) % effectiveHeroCandidates.length)
                  }
                  className="w-6 h-6 rounded-lg bg-zinc-800/80 hover:bg-zinc-700/90 text-zinc-200 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                  title={t('detail.next')}
                  aria-label={t('detail.next')}
                >
                  <ChevronRight size={13} strokeWidth={2.5} />
                </button>
              </div>
            )}
          </div>
        </section>
      )}
      {/* Active Pill Filter Results View */}
      {activeFilterTitle && (
        <motion.div 
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-[#111113] p-6 rounded-2xl border border-zinc-700 shadow-2xl space-y-4"
        >
          <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <Filter size={18} className="text-zinc-300" />
              {activeFilterTitle}
            </h3>
            <button
              onClick={clearFilter}
              className="text-xs text-gray-300 hover:text-white bg-zinc-800 hover:bg-gray-750 px-3 py-1.5 rounded-xl border border-gray-700 flex items-center gap-1.5"
            >
              <X size={14} /> {t('detail.resetFilter')}
            </button>
          </div>

          {isFilterLoading ? (
            <div className="flex items-center justify-center py-12 text-zinc-300 gap-2">
              <Loader2 size={24} className="animate-spin" />
              <span className="text-sm">{t('detail.loadingSelection')}</span>
            </div>
          ) : filterResults.length > 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
              {filterResults.map((item) => renderMediaCard(item))}
            </div>
          ) : (
            <p className="text-center py-8 text-gray-400 text-sm">{t('detail.noFilterResults')}</p>
          )}
        </motion.div>
      )}

      {/* ========================================================= */}
      {/* 1. Récemment ajoutés (Jellyfin Library latest items)      */}
      {/* ========================================================= */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 flex-wrap">
            <h2 className="text-lg sm:text-xl font-bold tracking-tight text-white">{t('discover.recentlyAdded')}</h2>
            <div className="flex items-center gap-1.5">
              {[
                { key: 'all', label: t('common.allNeutral') },
                { key: 'movie', label: t('common.movies') },
                { key: 'tv', label: t('common.seriesPlural') },
              ].map((pill) => (
                <button
                  key={pill.key}
                  onClick={() => setRecentFilter(pill.key as 'all' | 'movie' | 'tv')}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all cursor-pointer border ${
                    recentFilter === pill.key
                      ? 'bg-white text-zinc-950 border-white'
                      : 'bg-[#111113] text-zinc-400 hover:text-white border-zinc-800'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => scrollContainer(carouselRefs.recentlyAdded, 'left')}
              className="w-6 h-6 rounded-lg bg-zinc-800/80 hover:bg-zinc-700/90 text-zinc-200 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              title={t('detail.previous')}
            >
              <ChevronLeft size={13} strokeWidth={2.5} />
            </button>
            <button
              onClick={() => scrollContainer(carouselRefs.recentlyAdded, 'right')}
              className="w-6 h-6 rounded-lg bg-zinc-800/80 hover:bg-zinc-700/90 text-zinc-200 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              title={t('detail.next')}
            >
              <ChevronRight size={13} strokeWidth={2.5} />
            </button>
          </div>
        </div>
        {loadingStates.recentlyAdded ? (
          renderSkeletonRow()
        ) : (
          <div 
            ref={carouselRefs.recentlyAdded}
            className="flex gap-4 overflow-x-auto pb-1.5 pt-1 px-1 scroll-smooth no-scrollbar"
          >
            {filteredRecentlyAdded.map((item) => renderMediaCard(item))}
          </div>
        )}
      </section>

      {/* ========================================================= */}
      {/* 2. Demandes récentes (Recent Jellyseerr user requests)    */}
      {/* ========================================================= */}
      {requests && requests.length > 0 && (
        <section className="cv-section space-y-2">
          {renderSectionHeader(t('discover.recentRequests'), carouselRefs.requests)}
          <div 
            ref={carouselRefs.requests}
            className="flex gap-4 overflow-x-auto pb-1.5 pt-1 px-1 scroll-smooth no-scrollbar"
          >
            {requests.slice(0, 15).map((req) => (
              <div
                key={req.id}
                onClick={() => {
                  const matchedMedia: MediaItem = {
                    id: req.mediaId,
                    title: req.title,
                    type: req.type,
                    overview: req.overview || 'Demande récente',
                    releaseDate: req.releaseDate || '',
                    rating: 8.0,
                    genres: [req.type === 'movie' ? 'Film' : 'Série'],
                    posterUrl: req.posterUrl || 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=360&q=75&auto=format',
                    backdropUrl: req.posterUrl || '',
                    cast: [],
                    creator: '',
                    status: req.status
                  };
                  openRequestModal(matchedMedia);
                }}
                className="flex-shrink-0 w-[calc((100%-16px)/2)] sm:w-[calc((100%-32px)/3)] md:w-[calc((100%-48px)/4)] lg:w-[calc((100%-80px)/6)] group cursor-pointer"
              >
                <div className="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-zinc-900 border border-zinc-800 shadow-md group-hover:border-zinc-500 transition-colors duration-150">
                  <img 
                    src={req.posterUrl ? getTmdbPosterSrc(req.posterUrl, 'w342') : 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=340&q=75&auto=format'} 
                    srcSet={getTmdbPosterSrcSet(req.posterUrl)}
                    sizes={POSTER_SIZES}
                    width={500}
                    height={750}
                    alt={req.title}
                    className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300 ease-out"
                    loading="lazy"
                    decoding="async"
                  />
                  <div className="absolute top-2.5 left-2.5 z-20">
                    <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded shadow-md bg-black/80 backdrop-blur-md text-zinc-100 border border-zinc-700">
                      {req.type === 'movie' ? t('common.movieUpper') : t('common.seriesUpper')}
                    </span>
                  </div>
                  {renderCardStatusIndicator(req.status)}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent opacity-0 group-hover:opacity-100 transition-opacity p-3 flex flex-col justify-end z-10">
                    <p className="text-white font-bold text-xs line-clamp-2">{req.title}</p>
                    {req.releaseDate && (
                      <span className="text-[10px] text-gray-300 mt-1 font-mono">{req.releaseDate.substring(0, 4)}</span>
                    )}
                  </div>
                </div>
                <p className="mt-2 text-xs font-semibold text-zinc-200 leading-snug line-clamp-2 group-hover:text-white transition-colors">
                  {req.title}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ========================================================= */}
      {/* 3. Votre liste de suivi (Watchlist)                       */}
      {/* ========================================================= */}
      {watchlist.length > 0 && (
        <section className="cv-section space-y-2">
          {renderSectionHeader(t('discover.watchlist'), carouselRefs.watchlist)}
          <div 
            ref={carouselRefs.watchlist}
            className="flex gap-4 overflow-x-auto pb-1.5 pt-1 px-1 scroll-smooth no-scrollbar"
          >
            {watchlist.map((item) => renderMediaCard(item))}
          </div>
        </section>
      )}

      {/* ========================================================= */}
      {/* 4. Tendances (TMDB Trending /trending/all/week)           */}
      {/* ========================================================= */}
      <section className="cv-section space-y-2">
        {renderSectionHeader(t('discover.trending'), carouselRefs.trending)}
        {loadingStates.trending ? (
          renderSkeletonRow()
        ) : (
          <div 
            ref={carouselRefs.trending}
            className="flex gap-4 overflow-x-auto pb-1.5 pt-1 px-1 scroll-smooth no-scrollbar"
          >
            {trending.length > 0 
              ? trending.map((item) => renderMediaCard(item))
              : trendingMedia.map((item) => renderMediaCard(item))}
          </div>
        )}
      </section>

      {/* ========================================================= */}
      {/* 5. Films populaires (TMDB Popular Movies)                */}
      {/* ========================================================= */}
      <section className="cv-section space-y-2">
        {renderSectionHeader(t('discover.popularMovies'), carouselRefs.popularMovies)}
        {loadingStates.popularMovies ? (
          renderSkeletonRow()
        ) : (
          <div 
            ref={carouselRefs.popularMovies}
            className="flex gap-4 overflow-x-auto pb-1.5 pt-1 px-1 scroll-smooth no-scrollbar"
          >
            {popularMovies.map((item) => renderMediaCard(item))}
          </div>
        )}
      </section>

      {/* ========================================================= */}
      {/* 6. Films par genres (Card banners with image + overlay)   */}
      {/* ========================================================= */}
      <section className="cv-section space-y-3">
        {renderSectionHeader(t('discover.movieGenres'), carouselRefs.movieGenres)}

        <div 
          ref={carouselRefs.movieGenres}
          className="flex gap-4 overflow-x-auto pb-1.5 pt-1 px-1 scroll-smooth no-scrollbar"
        >
          {MOVIE_GENRES.map((g) => {
            const label = t(`genre.${g.name}`, { defaultValue: g.name });
            return (
            <motion.button
              key={g.id}
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => handleSelectGenrePill(g.id, label, 'movie')}
              className="relative flex-shrink-0 w-[calc((100%-16px)/2)] sm:w-[calc((100%-32px)/3)] md:w-[calc((100%-48px)/4)] lg:w-[calc((100%-80px)/6)] h-[95px] sm:h-[105px] rounded-2xl overflow-hidden bg-[#111113] shadow-lg border border-zinc-800 hover:border-zinc-500 group cursor-pointer transition-colors"
            >
              <img 
                src={g.backdrop} 
                alt={label} 
                loading="lazy"
                decoding="async"
                className="absolute inset-0 w-full h-full object-cover opacity-25 grayscale group-hover:opacity-45 group-hover:grayscale-0 group-hover:scale-105 transition-all duration-300" 
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#09090b]/90 via-[#09090b]/55 to-[#09090b]/35" />
              <div className="relative z-10 w-full h-full flex items-center justify-center p-4">
                <span className="text-lg sm:text-xl font-bold text-zinc-100 group-hover:text-white tracking-wide text-center font-sans transition-colors">
                  {label}
                </span>
              </div>
            </motion.button>
            );
          })}
        </div>
      </section>

      {/* ========================================================= */}
      {/* 7. Films à venir (TMDB Upcoming Movies)                 */}
      {/* ========================================================= */}
      <section className="cv-section space-y-2">
        {renderSectionHeader(t('discover.upcomingMovies'), carouselRefs.upcomingMovies)}
        {loadingStates.upcomingMovies ? (
          renderSkeletonRow()
        ) : (
          <div 
            ref={carouselRefs.upcomingMovies}
            className="flex gap-4 overflow-x-auto pb-1.5 pt-1 px-1 scroll-smooth no-scrollbar"
          >
            {upcomingMovies.map((item) => renderMediaCard(item))}
          </div>
        )}
      </section>

      {/* ========================================================= */}
      {/* 8. Studios (Studio cards with white vector logos)         */}
      {/* ========================================================= */}
      <section className="cv-section space-y-3">
        {renderSectionHeader(t('discover.studios'), carouselRefs.studios, false)}

        <div 
          ref={carouselRefs.studios}
          className="flex gap-4 overflow-x-auto pb-1.5 pt-1 px-1 scroll-smooth no-scrollbar"
        >
          {STUDIOS.map((st) => (
            <motion.button
              key={st.id}
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => handleSelectStudio(st.id, st.name)}
              className="flex-shrink-0 w-[calc((100%-16px)/2)] sm:w-[calc((100%-32px)/3)] md:w-[calc((100%-48px)/4)] lg:w-[calc((100%-80px)/6)] h-[95px] sm:h-[105px] rounded-2xl bg-[#111113] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-500 shadow-md transition-all flex items-center justify-center p-4 cursor-pointer group"
            >
              <div className="opacity-90 group-hover:opacity-100 group-hover:scale-105 transition-all">
                <StudioLogo name={st.name} />
              </div>
            </motion.button>
          ))}
        </div>
      </section>

      {/* ========================================================= */}
      {/* 9. Séries populaires (TMDB Popular Series)               */}
      {/* ========================================================= */}
      <section className="cv-section space-y-2">
        {renderSectionHeader(t('discover.popularSeries'), carouselRefs.popularSeries)}
        {loadingStates.popularSeries ? (
          renderSkeletonRow()
        ) : (
          <div 
            ref={carouselRefs.popularSeries}
            className="flex gap-4 overflow-x-auto pb-1.5 pt-1 px-1 scroll-smooth no-scrollbar"
          >
            {popularSeries.map((item) => renderMediaCard(item))}
          </div>
        )}
      </section>

      {/* ========================================================= */}
      {/* 10. Séries par genres (Card banners with image + overlay) */}
      {/* ========================================================= */}
      <section className="cv-section space-y-3">
        {renderSectionHeader(t('discover.tvGenres'), carouselRefs.tvGenres)}

        <div 
          ref={carouselRefs.tvGenres}
          className="flex gap-4 overflow-x-auto pb-1.5 pt-1 px-1 scroll-smooth no-scrollbar"
        >
          {TV_GENRES.map((g) => {
            const label = t(`genre.${g.name}`, { defaultValue: g.name });
            return (
            <motion.button
              key={g.id}
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => handleSelectGenrePill(g.id, label, 'tv')}
              className="relative flex-shrink-0 w-[calc((100%-16px)/2)] sm:w-[calc((100%-32px)/3)] md:w-[calc((100%-48px)/4)] lg:w-[calc((100%-80px)/6)] h-[95px] sm:h-[105px] rounded-2xl overflow-hidden bg-[#111113] shadow-lg border border-zinc-800 hover:border-zinc-500 group cursor-pointer transition-colors"
            >
              <img 
                src={g.backdrop} 
                alt={label} 
                loading="lazy"
                decoding="async"
                className="absolute inset-0 w-full h-full object-cover opacity-25 grayscale group-hover:opacity-45 group-hover:grayscale-0 group-hover:scale-105 transition-all duration-300" 
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#09090b]/90 via-[#09090b]/55 to-[#09090b]/35" />
              <div className="relative z-10 w-full h-full flex items-center justify-center p-4">
                <span className="text-lg sm:text-xl font-bold text-zinc-100 group-hover:text-white tracking-wide text-center font-sans transition-colors">
                  {label}
                </span>
              </div>
            </motion.button>
            );
          })}
        </div>
      </section>

      {/* ========================================================= */}
      {/* 11. Séries à venir (TMDB On The Air Series)               */}
      {/* ========================================================= */}
      <section className="cv-section space-y-2">
        {renderSectionHeader(t('discover.upcomingSeries'), carouselRefs.upcomingSeries)}
        {loadingStates.upcomingSeries ? (
          renderSkeletonRow()
        ) : (
          <div 
            ref={carouselRefs.upcomingSeries}
            className="flex gap-4 overflow-x-auto pb-1.5 pt-1 px-1 scroll-smooth no-scrollbar"
          >
            {upcomingSeries.map((item) => renderMediaCard(item))}
          </div>
        )}
      </section>

      {/* ========================================================= */}
      {/* 12. Diffuseurs / Networks (Network cards with white logos)*/}
      {/* ========================================================= */}
      <section className="cv-section space-y-3">
        {renderSectionHeader(t('discover.networks'), carouselRefs.networks, false)}

        <div 
          ref={carouselRefs.networks}
          className="flex gap-4 overflow-x-auto pb-1.5 pt-1 px-1 scroll-smooth no-scrollbar"
        >
          {NETWORKS.map((net) => (
            <motion.button
              key={net.id}
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => handleSelectNetwork(net.id, net.name)}
              className="flex-shrink-0 w-[calc((100%-16px)/2)] sm:w-[calc((100%-32px)/3)] md:w-[calc((100%-48px)/4)] lg:w-[calc((100%-80px)/6)] h-[95px] sm:h-[105px] rounded-2xl bg-[#111113] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-500 shadow-md transition-all flex items-center justify-center p-4 cursor-pointer group"
            >
              <div className="opacity-90 group-hover:opacity-100 group-hover:scale-105 transition-all">
                <NetworkLogo name={net.name} />
              </div>
            </motion.button>
          ))}
        </div>
      </section>
    </div>
  );
}
