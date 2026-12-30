import React, { useState, useRef, useEffect, lazy, Suspense } from 'react';
import { motion } from 'motion/react';
import { 
  ArrowLeft,
  X, 
  Plus, 
  Play, 
  CheckCircle, 
  Clock, 
  Star, 
  Loader2, 
  Check, 
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  ChevronUp,
  Bookmark,
  Ban,
  Tag,
  Layers,
  Eye,
  Settings,
  Search,
  AlertTriangle
} from 'lucide-react';
import { MediaItem, AppSettings, MediaRequest, CollectionItem } from '../types';
import ManageMediaModal from './ManageMediaModal';
import { CastSlider } from './CastSlider';
import { SagaSkeleton, CarouselSkeleton } from './Skeleton';
import { InteractiveSearchModal } from './InteractiveSearchModal';
import { useI18n } from '../i18n';
import { schedulePlaybackPrefetch, cancelPendingPlaybackPrefetch } from '../lib/playbackPrefetch';
import { cachedFetchJson } from '../utils/clientCache';
import { getTmdbPosterSrc, getTmdbPosterSrcSet, getTmdbBackdropSrc, getTmdbBackdropSrcSet, POSTER_SIZES, BACKDROP_SIZES } from '../utils/imagePerf';
import {
  readCachedWatchlist,
  fetchUserWatchlist,
  addToUserWatchlist,
  removeFromUserWatchlist,
  isItemInWatchlist,
} from '../utils/watchlist';

const WebVideoPlayer = lazy(() =>
  import('./WebVideoPlayer').then((m) => ({ default: m.WebVideoPlayer }))
);

const MOVIE_GENRE_IDS: Record<string, number> = {
  action: 28,
  aventure: 12,
  adventure: 12,
  animation: 16,
  comedie: 35,
  comedy: 35,
  crime: 80,
  documentaire: 99,
  documentary: 99,
  drame: 18,
  drama: 18,
  familial: 10751,
  family: 10751,
  fantastique: 14,
  fantasy: 14,
  histoire: 36,
  history: 36,
  horreur: 27,
  horror: 27,
  musique: 10402,
  music: 10402,
  mystere: 9648,
  mystery: 9648,
  romance: 10749,
  'science-fiction': 878,
  'science fiction': 878,
  'sci-fi': 878,
  telefilm: 10770,
  'tv movie': 10770,
  thriller: 53,
  guerre: 10752,
  war: 10752,
  western: 37,
};

const TV_GENRE_IDS: Record<string, number> = {
  'action & adventure': 10759,
  'action & aventure': 10759,
  action: 10759,
  aventure: 10759,
  animation: 16,
  comedie: 35,
  comedy: 35,
  crime: 80,
  documentaire: 99,
  documentary: 99,
  drame: 18,
  drama: 18,
  familial: 10751,
  family: 10751,
  kids: 10762,
  enfants: 10762,
  mystere: 9648,
  mystery: 9648,
  news: 10763,
  actualites: 10763,
  reality: 10764,
  'tele-realite': 10764,
  'science-fiction & fantastique': 10765,
  'sci-fi & fantasy': 10765,
  'science-fiction': 10765,
  fantastique: 10765,
  soap: 10766,
  feuilleton: 10766,
  talk: 10767,
  'war & politics': 10768,
  'guerre & politique': 10768,
  guerre: 10768,
  western: 37,
};

const KEYWORD_FR_MAP: Record<string, string> = {
  assassin: 'Assassin',
  hero: 'Héros',
  superhero: 'Super-héros',
  spy: 'Espion',
  espionage: 'Espionnage',
  'secret agent': 'Agent secret',
  'based on comic': 'Adapté d’un comic',
  'based on novel or book': 'Adapté d’un roman',
  'based on true story': 'Histoire vraie',
  'based on video game': 'Adapté d’un jeu vidéo',
  'based on manga': 'Adapté d’un manga',
  'female assassin': 'Tueuse à gages',
  'female spy': 'Espionne',
  'female hero': 'Héroïne',
  'female protagonist': 'Protagoniste féminine',
  'woman director': 'Réalisatrice',
  aftercreditsstinger: 'Scène post-générique',
  duringcreditsstinger: 'Scène mi-générique',
  'marvel cinematic universe (mcu)': 'Univers Marvel (MCU)',
  'dc extended universe (dceu)': 'Univers DC',
  sequel: 'Suite',
  prequel: 'Préquelle',
  remake: 'Remake',
  reboot: 'Reboot',
  'spin off': 'Spin-off',
  'time travel': 'Voyage dans le temps',
  'space travel': 'Voyage spatial',
  space: 'Espace',
  spaceship: 'Vaisseau spatial',
  alien: 'Extraterrestre',
  'alien invasion': 'Invasion alien',
  dystopia: 'Dystopie',
  'post-apocalyptic future': 'Post-apocalyptique',
  'post-apocalyptic': 'Post-apocalyptique',
  apocalypse: 'Apocalypse',
  'artificial intelligence (a.i.)': 'Intelligence artificielle',
  robot: 'Robot',
  cyborg: 'Cyborg',
  cyberpunk: 'Cyberpunk',
  multiverse: 'Multivers',
  'parallel universe': 'Univers parallèle',
  survival: 'Survie',
  revenge: 'Vengeance',
  conspiracy: 'Complot',
  betrayal: 'Trahison',
  murder: 'Meurtre',
  'serial killer': 'Tueur en série',
  detective: 'Détective',
  investigation: 'Enquête',
  police: 'Police',
  heist: 'Braquage',
  robbery: 'Cambriolage',
  gangster: 'Gangster',
  mafia: 'Mafia',
  'organized crime': 'Crime organisé',
  drug: 'Drogue',
  'drug cartel': 'Cartel',
  prison: 'Prison',
  escape: 'Évasion',
  kidnapping: 'Enlèvement',
  hostage: 'Otage',
  terrorism: 'Terrorisme',
  war: 'Guerre',
  'world war ii': 'Seconde Guerre mondiale',
  'world war i': 'Première Guerre mondiale',
  'cold war': 'Guerre froide',
  soldier: 'Soldat',
  military: 'Militaire',
  mercenary: 'Mercenaire',
  'martial arts': 'Arts martiaux',
  sword: 'Épée',
  magic: 'Magie',
  wizard: 'Sorcier',
  witch: 'Sorcière',
  dragon: 'Dragon',
  monster: 'Monstre',
  vampire: 'Vampire',
  werewolf: 'Loup-garou',
  zombie: 'Zombie',
  ghost: 'Fantôme',
  demon: 'Démon',
  haunted: 'Hanté',
  'haunted house': 'Maison hantée',
  slasher: 'Slasher',
  'psychological thriller': 'Thriller psychologique',
  'dark comedy': 'Comédie noire',
  'romantic comedy': 'Comédie romantique',
  friendship: 'Amitié',
  family: 'Famille',
  'family relationships': 'Relations familiales',
  'father son relationship': 'Père & fils',
  'mother daughter relationship': 'Mère & fille',
  'coming of age': 'Passage à l’âge adulte',
  'high school': 'Lycée',
  teenager: 'Adolescent',
  love: 'Amour',
  romance: 'Romance',
  biography: 'Biographie',
  music: 'Musique',
  musical: 'Comédie musicale',
  sport: 'Sport',
  boxing: 'Boxe',
  racing: 'Course automobile',
  car: 'Voiture',
  shark: 'Requin',
  dog: 'Chien',
  animal: 'Animal',
  nature: 'Nature',
  island: 'Île',
  jungle: 'Jungle',
  desert: 'Désert',
  ocean: 'Océan',
  'plane crash': 'Crash d’avion',
  disaster: 'Catastrophe',
  anime: 'Anime',
  miniseries: 'Mini-série',
  anthology: 'Anthologie',
  'dark fantasy': 'Dark fantasy',
  'epic fantasy': 'Fantasy épique',
  medieval: 'Médiéval',
  historical: 'Historique',
  mythology: 'Mythologie',
  politics: 'Politique',
  corruption: 'Corruption',
  journalist: 'Journaliste',
  hacker: 'Hacker',
  kgb: 'KGB',
  cia: 'CIA',
  fbi: 'FBI',
};

function translateKeywordToFr(raw: string): string {
  const key = raw.trim().toLowerCase();
  if (KEYWORD_FR_MAP[key]) return KEYWORD_FR_MAP[key];
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function resolveGenreId(name: string, isMovie: boolean): number | null {
  const norm = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  const map = isMovie ? MOVIE_GENRE_IDS : TV_GENRE_IDS;
  const fallback = isMovie ? TV_GENRE_IDS : MOVIE_GENRE_IDS;
  return map[norm] ?? fallback[norm] ?? null;
}

interface MediaDetailViewProps {
  media: MediaItem | null;
  onBack: () => void;
  onRequest: () => void;
  onRequestMedia?: (media: MediaItem) => void;
  /** Called after a request/agent media change (delete, reset, grab) so parent lists can refresh without opening the request modal. */
  onMediaChanged?: () => void;
  settings: AppSettings;
  currentUser: any;
  onSelectMedia?: (media: MediaItem) => void;
  onSearchActor?: (actorName: string) => void;
  onSelectPerson?: (personId: number) => void;
  onOpenCollection?: (collectionId: number) => void;
  onOpenGenreView?: (filterType: 'genre' | 'studio' | 'network' | 'keyword' | 'language', filterId: number | string, filterName: string, mediaType?: 'movie' | 'tv') => void;
  requests?: MediaRequest[];
}

export default function MediaDetailView({
  media,
  onBack,
  onRequest,
  onRequestMedia,
  onMediaChanged,
  settings,
  currentUser,
  onSelectMedia,
  onSearchActor,
  onSelectPerson,
  onOpenCollection,
  onOpenGenreView,
  requests = []
}: MediaDetailViewProps) {
  const [showTrailerModal, setShowTrailerModal] = useState(false);
  const [trailerVideos, setTrailerVideos] = useState<Array<{ key: string; name: string; type: string; language: 'fr' | 'en'; official: boolean; size?: number }>>([]);
  const [activeTrailerKey, setActiveTrailerKey] = useState<string | null>(null);
  const [loadingTrailer, setLoadingTrailer] = useState(false);
  const { t, lang, formatDate } = useI18n();
  const [showManageModal, setShowManageModal] = useState(false);
  const isAdmin = Boolean(currentUser && currentUser.role === 'admin');
  const [showWebPlayer, setShowWebPlayer] = useState(false);
  const [playerTargetEpisode, setPlayerTargetEpisode] = useState<{ seasonNumber?: number; episodeNumber?: number } | undefined>(undefined);
  const [showInteractiveSearch, setShowInteractiveSearch] = useState(false);
  const [searchTargetEpisode, setSearchTargetEpisode] = useState<{ seasonNumber?: number; episodeNumber?: number; episodeTitle?: string } | undefined>(undefined);
  const [isWatchlisted, setIsWatchlisted] = useState(false);
  const [isBlacklisted, setIsBlacklisted] = useState(false);
  const [similarMedia, setSimilarMedia] = useState<MediaItem[]>([]);
  const [loadingSimilar, setLoadingSimilar] = useState(false);
  const [loadingMoreSimilar, setLoadingMoreSimilar] = useState(false);
  const [recommendationsPage, setRecommendationsPage] = useState(1);
  const [hasMoreRecommendations, setHasMoreRecommendations] = useState(true);
  const [showFullRecommendations, setShowFullRecommendations] = useState(false);
  const [expandedSeasons, setExpandedSeasons] = useState<Record<number, boolean>>({});
  const [episodesCache, setEpisodesCache] = useState<Record<number, any[]>>({});
  const [loadingSeasons, setLoadingSeasons] = useState<Record<number, boolean>>({});
  const [collectionDetails, setCollectionDetails] = useState<CollectionItem | null>(null);
  const [loadingCollection, setLoadingCollection] = useState<boolean>(false);
  const [internalCollection, setInternalCollection] = useState<{ id: number; name: string; posterUrl?: string | null; backdropUrl?: string | null } | null>(null);

  const activeCollection = media?.collection || internalCollection;

  useEffect(() => {
    setInternalCollection(null);
    setCollectionDetails(null);

    const targetColId = media?.collection?.id;
    if (!targetColId) {
      setLoadingCollection(false);
      return;
    }

    let cancelled = false;
    setLoadingCollection(true);
    cachedFetchJson(`/api/collection/${targetColId}?lang=${lang}`)
      .then((data) => {
        if (cancelled) return;
        if (data && data.parts) {
          setCollectionDetails(data);
        } else {
          setCollectionDetails(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          console.error("Failed to fetch collection details:", err);
          setCollectionDetails(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingCollection(false);
      });

    return () => {
      cancelled = true;
    };
  }, [media?.id, media?.collection?.id, lang]);

  const carouselRef = useRef<HTMLDivElement>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement>(null);
  const loadingMoreSimilarLockRef = useRef(false);
  // Invalidates in-flight detail requests whenever the displayed media or language changes,
  // so a late response for a previous title can never overwrite the current one.
  const detailRequestVersionRef = useRef(0);
  const seasonInFlightRef = useRef<Set<string>>(new Set());

  const fetchSeasonEpisodes = async (seasonNumber: number, targetMedia: MediaItem | null = media, force = false) => {
    if (!targetMedia) return;
    if (!force && (episodesCache[seasonNumber] || loadingSeasons[seasonNumber])) return;
    const requestVersion = detailRequestVersionRef.current;
    const requestKey = `${requestVersion}:${targetMedia.id}:${seasonNumber}`;
    if (seasonInFlightRef.current.has(requestKey)) return;
    seasonInFlightRef.current.add(requestKey);

    setLoadingSeasons(prev => ({ ...prev, [seasonNumber]: true }));
    try {
      const data = await cachedFetchJson(`/api/media/tv/${targetMedia.id}/season/${seasonNumber}?title=${encodeURIComponent(targetMedia.originalTitle || targetMedia.title)}&lang=${lang}`);
      if (detailRequestVersionRef.current !== requestVersion) return;
      if (data) {
        setEpisodesCache(prev => ({ ...prev, [seasonNumber]: data.episodes || [] }));
      }
    } catch (err) {
      if (detailRequestVersionRef.current === requestVersion) {
        console.error(`Error fetching episodes for season ${seasonNumber}:`, err);
      }
    } finally {
      seasonInFlightRef.current.delete(requestKey);
      if (detailRequestVersionRef.current === requestVersion) {
        setLoadingSeasons(prev => ({ ...prev, [seasonNumber]: false }));
      }
    }
  };

  const toggleSeasonAccordion = (seasonNumber: number) => {
    const isExpanding = !expandedSeasons[seasonNumber];
    setExpandedSeasons(prev => ({ ...prev, [seasonNumber]: isExpanding }));
    if (isExpanding) {
      fetchSeasonEpisodes(seasonNumber);
    }
  };

  const formatAirDate = (dateStr?: string) => {
    if (!dateStr) return null;
    try {
      return formatDate(dateStr);
    } catch {
      return dateStr;
    }
  };

  const getTemporalBadge = (dateStr?: string) => {
    if (!dateStr) return null;
    try {
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const epDate = new Date(dateStr);
      epDate.setHours(0, 0, 0, 0);

      if (isNaN(epDate.getTime())) return null;

      const diffMs = epDate.getTime() - today.getTime();
      const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24));
      const absDays = Math.abs(diffDays);

      const formatRelativeSpan = (days: number) => {
        if (days >= 365) {
          const years = Math.floor(days / 365);
          return lang === 'en'
            ? `${years} ${years > 1 ? 'years' : 'year'}`
            : `${years} ${years > 1 ? 'ans' : 'an'}`;
        }
        if (days >= 30) {
          const months = Math.floor(days / 30);
          return lang === 'en'
            ? `${months} ${months > 1 ? 'months' : 'month'}`
            : `${months} mois`;
        }
        return lang === 'en'
          ? `${days} ${days > 1 ? 'days' : 'day'}`
          : `${days} ${days > 1 ? 'jours' : 'jour'}`;
      };

      if (lang === 'en') {
        if (diffDays === 0) return 'Airs today';
        if (diffDays === 1) return 'Airs tomorrow';
        if (diffDays > 1) return `Airs in ${formatRelativeSpan(absDays)}`;
        if (diffDays < 0) return `Aired ${formatRelativeSpan(absDays)} ago`;
      }
      if (diffDays === 0) return "Diffusion aujourd'hui";
      if (diffDays === 1) return "Diffusion demain";
      if (diffDays > 1) return `Diffusion dans ${formatRelativeSpan(absDays)}`;
      if (diffDays < 0) return `Diffusé il y a ${formatRelativeSpan(absDays)}`;
    } catch {
      return null;
    }
  };

  const fetchSimilar = async (pageToFetch: number, reset = false) => {
    if (!media) return;
    const requestVersion = detailRequestVersionRef.current;
    if (reset) {
      setLoadingSimilar(true);
    } else {
      setLoadingMoreSimilar(true);
    }

    try {
      const resolvedSimilarId = media.tmdbId || media.id;
      const endpoint = `/api/media/similar?type=${media.type}&id=${resolvedSimilarId}&title=${encodeURIComponent(media.originalTitle || media.title)}&page=${pageToFetch}&lang=${lang}`;
      const data = await cachedFetchJson(endpoint);
      if (detailRequestVersionRef.current !== requestVersion) return;
      if (data?.results) {
        const filtered = data.results.filter((m: MediaItem) => m.id !== media.id);
        
        if (reset) {
          setSimilarMedia(filtered);
        } else {
          setSimilarMedia(prev => {
            const existingIds = new Set(prev.map(item => item.id));
            const newItems = filtered.filter((item: MediaItem) => !existingIds.has(item.id));
            return [...prev, ...newItems];
          });
        }

        setRecommendationsPage(pageToFetch);
        if (!data.results || data.results.length === 0 || (data.total_pages && pageToFetch >= data.total_pages)) {
          setHasMoreRecommendations(false);
        } else {
          setHasMoreRecommendations(true);
        }
      }
    } catch (err) {
      if (detailRequestVersionRef.current === requestVersion) {
        console.error("Failed to fetch similar titles:", err);
      }
    } finally {
      if (detailRequestVersionRef.current === requestVersion) {
        setLoadingSimilar(false);
        setLoadingMoreSimilar(false);
      }
      loadingMoreSimilarLockRef.current = false;
    }
  };

  useEffect(() => {
    if (!media) return;
    const requestVersion = ++detailRequestVersionRef.current;
    seasonInFlightRef.current.clear();
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
    setShowFullRecommendations(false);
    // Sync watchlisted state from per-user cache & SQLite backend
    const userId = currentUser?.id;
    setIsWatchlisted(isItemInWatchlist(readCachedWatchlist(userId), media));
    if (userId) {
      fetchUserWatchlist(lang, userId).then((items) => {
        if (detailRequestVersionRef.current === requestVersion) {
          setIsWatchlisted(isItemInWatchlist(items, media));
        }
      }).catch(() => {});
    }
    setIsBlacklisted(false);
    setExpandedSeasons({});
    setEpisodesCache({});
    setLoadingSeasons({});
    setRecommendationsPage(1);
    setHasMoreRecommendations(true);
    setSimilarMedia([]);

    if (media.type === 'tv' && media.seasons && media.seasons.length > 0) {
      const firstSeasonNum = media.seasons[0]?.seasonNumber || 1;
      setExpandedSeasons({ [firstSeasonNum]: true });
      // Force the fetch: the state cache in this closure still belongs to the previous media.
      fetchSeasonEpisodes(firstSeasonNum, media, true);
    }
    
    fetchSimilar(1, true);
  }, [media?.id, lang]);

  // Cancel any pending playback metadata prefetch when switching media or unmounting
  useEffect(() => {
    return () => {
      cancelPendingPlaybackPrefetch(false);
    };
  }, [media?.id]);

  // Fetch official TMDB YouTube trailers when trailer modal opens
  useEffect(() => {
    if (!showTrailerModal || !media) return;
    let cancelled = false;
    setLoadingTrailer(true);
    setTrailerVideos([]);
    setActiveTrailerKey(null);

    const lookupId = media.tmdbId || media.id;
    fetch(`/api/media/trailer?type=${media.type}&id=${encodeURIComponent(String(lookupId))}&title=${encodeURIComponent(media.originalTitle || media.title)}&lang=${lang}`)
      .then((res) => (res.ok ? res.json() : { key: null, videos: [] }))
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data.videos) ? data.videos : [];
        setTrailerVideos(list);
        setActiveTrailerKey(data.key || list[0]?.key || null);
      })
      .catch(() => {
        if (!cancelled) {
          setTrailerVideos([]);
          setActiveTrailerKey(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingTrailer(false);
      });

    return () => {
      cancelled = true;
    };
  }, [showTrailerModal, media?.id]);

  // Infinite Scroll Trigger for Recommendations View (matching Movies page)
  useEffect(() => {
    if (!showFullRecommendations || !hasMoreRecommendations || loadingMoreSimilar || loadingSimilar) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && !loadingMoreSimilarLockRef.current && !loadingMoreSimilar && !loadingSimilar) {
          loadingMoreSimilarLockRef.current = true;
          fetchSimilar(recommendationsPage + 1, false);
        }
      },
      { rootMargin: '900px 0px' }
    );

    const currentSentinel = loadMoreSentinelRef.current;
    if (currentSentinel) {
      observer.observe(currentSentinel);
    }

    return () => {
      observer.disconnect();
    };
  }, [showFullRecommendations, hasMoreRecommendations, loadingMoreSimilar, loadingSimilar, recommendationsPage]);

  const [episodeSortAsc, setEpisodeSortAsc] = useState(true);

  if (!media) return null;

  const formatRuntime = (minutes?: number) => {
    if (!minutes || minutes <= 0) return null;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (h === 0) return `${m} min`;
    return m > 0 ? `${h}h ${m.toString().padStart(2, '0')}` : `${h}h`;
  };

  const translateProductionStatus = (status?: string) => {
    if (!status) return t('status.available');
    if (lang === 'en') return status;
    switch (status) {
      case 'Released': return 'Sorti';
      case 'Ended': return 'Terminée';
      case 'Returning Series': return 'En cours de diffusion';
      case 'In Production': return 'En production';
      case 'Post Production': return 'Post-production';
      case 'Planned': return 'Prévu';
      case 'Canceled': return 'Annulée';
      default: return status;
    }
  };

  const formatLanguage = (code?: string) => {
    const c = (code || 'fr').toLowerCase();
    const mapFr: Record<string, string> = {
      en: 'Anglais',
      fr: 'Français',
      ja: 'Japonais',
      ko: 'Coréen',
      es: 'Espagnol',
      de: 'Allemand',
      it: 'Italien',
      pt: 'Portugais',
      zh: 'Chinois',
      ru: 'Russe',
    };
    const mapEn: Record<string, string> = {
      en: 'English',
      fr: 'French',
      ja: 'Japanese',
      ko: 'Korean',
      es: 'Spanish',
      de: 'German',
      it: 'Italian',
      pt: 'Portuguese',
      zh: 'Chinese',
      ru: 'Russian',
    };
    const map = lang === 'en' ? mapEn : mapFr;
    if (map[c]) return map[c];
    try {
      const display = new Intl.DisplayNames([lang], { type: 'language' }).of(c);
      if (display) return display.charAt(0).toUpperCase() + display.slice(1);
    } catch {
      // fallback
    }
    return c.toUpperCase();
  };

  const formatCountry = (country: string) => {
    if (lang === 'en') return country;
    const map: Record<string, string> = {
      'United States of America': 'États-Unis',
      'United Kingdom': 'Royaume-Uni',
      Japan: 'Japon',
      'South Korea': 'Corée du Sud',
      Germany: 'Allemagne',
      Spain: 'Espagne',
      Italy: 'Italie',
      Belgium: 'Belgique',
      Switzerland: 'Suisse',
      Australia: 'Australie',
      'New Zealand': 'Nouvelle-Zélande',
      Sweden: 'Suède',
      Norway: 'Norvège',
      Denmark: 'Danemark',
      Netherlands: 'Pays-Bas',
      Poland: 'Pologne',
      China: 'Chine',
      India: 'Inde',
      Brazil: 'Brésil',
      Mexico: 'Mexique',
    };
    return map[country] || country;
  };

  // Helper to get real-time status of a recommended item
  const getItemStatus = (item: MediaItem) => {
    if (requests && requests.length > 0) {
      const foundReq = requests.find(r => r.mediaId === item.id || (r.title && r.title.toLowerCase() === item.title.toLowerCase()));
      if (foundReq) {
        return { status: foundReq.status, progress: foundReq.progress };
      }
    }
    return { status: item.status || 'none', progress: item.progress || 0 };
  };

  // Dedicated Full Recommendations Page View
  if (showFullRecommendations) {
    return (
      <div className="space-y-6 text-left animate-in fade-in duration-200">
        {/* Navigation Header */}
        <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-2">
            <button
              onClick={() => setShowFullRecommendations(false)}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-xs font-semibold text-zinc-300 hover:text-white transition-colors cursor-pointer"
            >
              <ArrowLeft size={13} /> Retour à {media.title}
            </button>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
                Recommandations
              </h1>
              <p className="text-xs text-zinc-400 mt-0.5">
                Titres similaires à <span className="text-zinc-200 font-semibold">{media.title}</span>
              </p>
            </div>
          </div>

          <span className="self-start sm:self-center text-xs font-mono text-zinc-300 bg-[#09090b] px-3.5 py-1.5 rounded-lg border border-zinc-800">
            {similarMedia.length} titres
          </span>
        </div>

        {/* Full Grid of Recommendations (6 per row on desktop) */}
        {loadingSimilar && similarMedia.length === 0 ? (
          <div className="py-24 flex flex-col justify-center items-center gap-3 text-sm text-zinc-400">
            <Loader2 className="animate-spin text-white" size={26} />
            <span>Chargement des recommandations...</span>
          </div>
        ) : similarMedia.length === 0 ? (
          <div className="py-16 bg-[#111113] border border-zinc-800 rounded-2xl text-center text-sm text-zinc-500">
            Aucune recommandation disponible actuellement.
          </div>
        ) : (
          <div className="space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
              {(hasMoreRecommendations && similarMedia.length >= 6
                ? similarMedia.slice(0, Math.floor(similarMedia.length / 6) * 6)
                : similarMedia
              ).map((simItem) => {
                const itemStatusInfo = getItemStatus(simItem);
                return (
                  <div
                    key={simItem.id}
                    onClick={() => {
                      setShowFullRecommendations(false);
                      if (onSelectMedia) onSelectMedia(simItem);
                    }}
                    className="group relative aspect-[2/3] rounded-xl overflow-hidden bg-zinc-900 border border-zinc-800 hover:border-zinc-500 shadow-md transition-colors duration-150 cursor-pointer text-left"
                  >
                    <img
                      src={simItem.posterUrl}
                      alt={simItem.title}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />

                    <span className="absolute top-2 left-2 z-20 px-1.5 py-0.5 rounded text-[9px] uppercase font-mono font-bold bg-black/80 backdrop-blur-md text-zinc-100 border border-zinc-700">
                      {simItem.type === 'movie' ? t('common.movieUpper') : t('common.seriesUpper')}
                    </span>

                    {itemStatusInfo.status === 'available' ? (
                      <div className="absolute top-2 right-2 z-20 h-5.5 w-5.5 rounded-full bg-emerald-500 text-zinc-950 flex items-center justify-center shadow-lg border border-emerald-300/60" title={t('status.available')}>
                        <Check size={12} strokeWidth={3.5} />
                      </div>
                    ) : itemStatusInfo.status === 'partially_available' ? (
                      <div className="absolute top-2 right-2 z-20 h-5.5 w-5.5 rounded-full bg-amber-500 text-zinc-950 flex items-center justify-center shadow-lg border border-amber-300/60" title={t('status.partially_available')}>
                        <Clock size={11} strokeWidth={3} />
                      </div>
                    ) : itemStatusInfo.status === 'error' ? (
                      <div className="absolute top-2 right-2 z-20 h-5.5 w-5.5 rounded-full bg-amber-500 text-zinc-950 flex items-center justify-center shadow-lg border border-amber-300/60" title={t('status.error')}>
                        <AlertTriangle size={11} strokeWidth={3} />
                      </div>
                    ) : itemStatusInfo.status === 'downloading' ? (
                      <div className="absolute top-2 right-2 z-20 h-5.5 w-5.5 rounded-full bg-blue-500 text-white flex items-center justify-center shadow-lg border border-blue-300/50" title={t('status.downloading')}>
                        <Loader2 size={11} strokeWidth={3} className="animate-spin" />
                      </div>
                    ) : ['pending', 'requested', 'approved'].includes(itemStatusInfo.status) ? (
                      <div className="absolute top-2 right-2 z-20 h-5.5 w-5.5 rounded-full bg-zinc-900/95 text-white border border-zinc-700 flex items-center justify-center shadow-lg" title={t('status.requested')}>
                        <Clock size={11} strokeWidth={2.5} />
                      </div>
                    ) : itemStatusInfo.status === 'declined' ? (
                      <div className="absolute top-2 right-2 z-20 h-5.5 w-5.5 rounded-full bg-rose-500 text-white flex items-center justify-center shadow-lg border border-rose-400/40" title={t('status.declined')}>
                        <X size={11} strokeWidth={3} />
                      </div>
                    ) : null}

                    {/* Hover Overlay */}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent opacity-0 group-hover:opacity-100 transition-opacity p-2.5 flex flex-col justify-end z-10">
                      <p className="text-xs font-bold text-white line-clamp-2 leading-tight">{simItem.title}</p>
                      <div className="flex items-center justify-between text-[10px] text-zinc-300 font-mono mt-1">
                        <span>{simItem.releaseDate ? simItem.releaseDate.split('-')[0] : ''}</span>
                        {simItem.rating > 0 && (
                          <span className="text-amber-400 font-bold">★ {simItem.rating.toFixed(1)}</span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Infinite Scroll Sentinel & Loading Indicator */}
            {hasMoreRecommendations ? (
              <div
                ref={loadMoreSentinelRef}
                className="py-10 flex flex-col items-center justify-center gap-2"
              >
                <Loader2 className="animate-spin text-zinc-400" size={22} />
                <span className="text-xs text-zinc-500 font-mono">{t('detail.loadingNextTitles')}</span>
              </div>
            ) : (
              <div className="py-6 text-center text-xs text-zinc-500 font-mono">
                {t('detail.allSimilarLoaded')}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  const isMovie = media.type === 'movie';
  const releaseYear = media.releaseDate ? media.releaseDate.split('-')[0] : 'N/A';
  const tmdbScorePercent = Math.round((media.rating || 7.5) * 10);

  const scrollCarousel = (direction: 'left' | 'right') => {
    const el = carouselRef.current;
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

  // Status badge renderer
  const renderStatusBadge = () => {
    switch (media.status) {
      case 'available':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-xs font-bold font-mono uppercase tracking-wider">
            <CheckCircle size={14} /> {t('status.available')}
          </span>
        );
      case 'partially_available':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-300 text-xs font-bold font-mono uppercase tracking-wider shadow-md">
            <Clock size={14} /> {t('status.partially_available')}
          </span>
        );
      case 'error':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-400 text-xs font-bold font-mono uppercase tracking-wider">
            <AlertTriangle size={14} /> {t('status.error')} {media.progress ? `(${media.progress}%)` : ''}
          </span>
        );
      case 'downloading':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-500/15 border border-blue-500/30 text-blue-400 text-xs font-bold font-mono uppercase tracking-wider animate-pulse">
            <Loader2 className="animate-spin" size={14} /> {t('status.downloading')} ({media.progress || 0}%)
          </span>
        );
      case 'pending':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 text-xs font-bold font-mono uppercase tracking-wider">
            <Clock size={14} /> {t('status.pendingApproval')}
          </span>
        );
      case 'requested':
      case 'approved':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-800/80 border border-zinc-700 text-zinc-300 text-xs font-bold font-mono uppercase tracking-wider">
            <Check size={14} /> {t('status.requested')}
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-800/80 border border-gray-700/60 text-gray-400 text-xs font-bold font-mono uppercase tracking-wider">
            {t('status.none')}
          </span>
        );
    }
  };

  const formattedDate = media.releaseDate 
    ? formatDate(media.releaseDate)
    : t('detail.unknownDate');

  const regularSeasonsCount = media.seasons
    ? media.seasons.filter((s: any) => (s.seasonNumber ?? 1) > 0).length
    : 0;
  const seasonCount = regularSeasonsCount || (media.seasons ? media.seasons.length : 1);

  return (
    <motion.div 
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
      className="w-full min-h-screen text-left pb-16 space-y-6"
    >
      {/* Top Breadcrumb Navigation Bar */}
      <div className="flex items-center justify-between gap-4">
        <button
          onClick={onBack}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#111113] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-300 hover:text-white text-xs font-semibold transition-colors cursor-pointer group"
        >
          <ArrowLeft size={14} className="text-zinc-400 group-hover:text-white group-hover:-translate-x-0.5 transition-all" />
          <span>{t('common.back')}</span>
        </button>

        <div className="hidden sm:flex items-center gap-2 text-xs text-zinc-500 font-mono">
          <span>{t('detail.catalog')}</span>
          <ChevronRight size={13} className="text-zinc-700" />
          <span className="text-zinc-300 font-semibold">{isMovie ? t('common.movies') : t('common.seriesPlural')}</span>
          <ChevronRight size={13} className="text-zinc-700" />
          <span className="text-zinc-200 truncate max-w-[240px]">{media.title}</span>
        </div>
      </div>

      {/* Main Full-Page Hero Banner Container */}
      <div className="relative w-full rounded-2xl overflow-hidden border border-zinc-800 bg-[#09090b]">
        {/* Backdrop Art + Responsive Hero Content */}
        <div className="relative w-full min-h-[380px] md:min-h-[430px] flex items-end overflow-hidden bg-zinc-950">
          <img
            src={getTmdbBackdropSrc(media.backdropUrl || media.posterUrl, 'w1280')}
            srcSet={getTmdbBackdropSrcSet(media.backdropUrl || media.posterUrl)}
            sizes={BACKDROP_SIZES}
            alt={media.title}
            decoding="async"
            fetchPriority="high"
            className="absolute inset-0 w-full h-full object-cover object-[center_18%] opacity-80 contrast-[1.06] saturate-[1.06]"
          />
          {/* Multi-stage Obsidian Gradient Masks */}
          <div className="absolute inset-0 bg-gradient-to-r from-[#09090b] via-[#09090b]/65 via-48% to-transparent" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#09090b] via-[#09090b]/30 to-black/15" />

          {/* Hero Content */}
          <div className="relative z-10 w-full p-6 sm:p-8 flex flex-col md:flex-row items-start md:items-end gap-6">
            {/* Poster Card */}
            <div className="relative shrink-0 w-36 sm:w-44 md:w-52 aspect-[2/3] rounded-2xl overflow-hidden shadow-[0_20px_50px_rgba(0,0,0,0.85)] border border-white/15 bg-zinc-900">
              <img
                src={media.posterUrl}
                alt={media.title}
                decoding="async"
                className="w-full h-full object-cover"
              />
              <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md text-[10px] uppercase font-mono tracking-wider font-bold bg-black/80 text-zinc-100 border border-white/15 backdrop-blur-md">
                {isMovie ? t('common.movieUpper') : t('common.seriesUpper')}
              </span>
            </div>

            {/* Title & Primary Metadata Details */}
            <div className="flex-1 space-y-4 text-left w-full min-w-0">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  {renderStatusBadge()}
                  {media.networkItems && media.networkItems.length > 0 && onOpenGenreView ? (
                    media.networkItems.map((net) => (
                      <button
                        key={net.id}
                        type="button"
                        onClick={() => onOpenGenreView('network', net.id, net.name, 'tv')}
                        className="px-2.5 py-1 rounded-lg bg-[#111113]/90 hover:bg-zinc-800 border border-zinc-700 hover:border-zinc-500 text-zinc-200 hover:text-white text-xs font-semibold font-mono transition-colors cursor-pointer"
                        title={`Voir toutes les séries sur ${net.name}`}
                      >
                        {net.name}
                      </button>
                    ))
                  ) : media.networks ? (
                    <span className="px-2.5 py-1 rounded-lg bg-[#111113]/90 border border-zinc-700 text-zinc-200 text-xs font-semibold font-mono">
                      {media.networks}
                    </span>
                  ) : null}
                </div>

                <h1 className="text-3xl sm:text-4xl md:text-5xl font-black text-white tracking-tight leading-[1.08]">
                  {media.title}{' '}
                  <span className="text-zinc-400 font-normal text-2xl sm:text-3xl">({releaseYear})</span>
                </h1>

                {media.tagline && (
                  <p className="text-sm sm:text-base italic text-zinc-300/85 font-medium">
                    {lang === 'en' ? `"${media.tagline}"` : `« ${media.tagline} »`}
                  </p>
                )}
              </div>

              {/* Metadata Pills Row */}
              <div className="flex flex-wrap items-center gap-2.5 text-xs text-zinc-300">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#111113]/90 border border-zinc-800 text-amber-400 font-mono font-bold">
                  <Star size={13} className="fill-amber-400 text-amber-400" />
                  {media.rating ? media.rating.toFixed(1) : '7.5'}
                  <span className="text-zinc-500 font-normal">/10</span>
                </span>

                <span className="px-2.5 py-1 rounded-lg bg-[#111113]/90 border border-zinc-800 font-mono font-semibold text-zinc-200">
                  {isMovie
                    ? formatRuntime(media.runtime) || t('common.movie')
                    : `${seasonCount} ${seasonCount > 1 ? t('detail.seasonPlural') : t('detail.seasonSingular')}`}
                </span>

                {media.genres && media.genres.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {media.genres.slice(0, 4).map((g) => {
                      const genreId = resolveGenreId(g, isMovie);
                      const clickable = Boolean(genreId && onOpenGenreView);
                      return clickable ? (
                        <button
                          key={g}
                          type="button"
                          onClick={() => onOpenGenreView!('genre', genreId!, g, isMovie ? 'movie' : 'tv')}
                          className="px-2.5 py-1 rounded-lg bg-[#111113]/85 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-500 text-zinc-200 hover:text-white text-[11px] font-medium transition-colors cursor-pointer"
                          title={`Voir tous les ${isMovie ? 'films' : 'séries'} ${g}`}
                        >
                          {g}
                        </button>
                      ) : (
                        <span
                          key={g}
                          className="px-2.5 py-1 rounded-lg bg-[#111113]/80 border border-zinc-800/90 text-zinc-300 text-[11px] font-medium"
                        >
                          {g}
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Main Interactive Action Bar */}
              <div className="pt-1 flex flex-wrap items-center gap-2.5">
                {media.status === 'available' || media.status === 'partially_available' ? (
                  <>
                    {settings.jellyfinEnabled ? (
                      <button
                        type="button"
                        onMouseEnter={() =>
                          schedulePlaybackPrefetch({
                            userId: currentUser?.id,
                            jellyfinUrl: settings?.jellyfinUrl,
                            type: isMovie ? 'movie' : 'tv',
                            title: media.title,
                            originalTitle: media.originalTitle,
                            tmdbId: media.tmdbId || media.id,
                            jellyfinId: media.jellyfinId,
                          })
                        }
                        onFocus={() =>
                          schedulePlaybackPrefetch({
                            userId: currentUser?.id,
                            jellyfinUrl: settings?.jellyfinUrl,
                            type: isMovie ? 'movie' : 'tv',
                            title: media.title,
                            originalTitle: media.originalTitle,
                            tmdbId: media.tmdbId || media.id,
                            jellyfinId: media.jellyfinId,
                          })
                        }
                        onMouseLeave={() => cancelPendingPlaybackPrefetch(false)}
                        onBlur={() => cancelPendingPlaybackPrefetch(false)}
                        onClick={() => {
                          setPlayerTargetEpisode(undefined);
                          setShowWebPlayer(true);
                        }}
                        className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold text-xs flex items-center gap-2 transition-colors cursor-pointer"
                      >
                        <Play size={15} fill="currentColor" />
                        <span>{t('detail.watch')}</span>
                      </button>
                    ) : (
                      <div className={`px-4 py-2.5 rounded-xl border font-bold text-xs flex items-center gap-2 ${
                        media.status === 'partially_available'
                          ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                          : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                      }`}>
                        {media.status === 'partially_available' ? <Clock size={15} /> : <CheckCircle size={15} />}
                        <span>{media.status === 'partially_available' ? t('status.partially_available') : t('status.available')}</span>
                      </div>
                    )}

                    {media.status === 'partially_available' && (
                      <button
                        onClick={onRequest}
                        className="px-4 py-2.5 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 font-bold text-xs flex items-center gap-2 cursor-pointer transition-colors"
                      >
                        <Plus size={15} strokeWidth={2.5} />
                        <span>{t('detail.requestRemaining')}</span>
                      </button>
                    )}
                  </>
                ) : media.status === 'error' ? (
                  <div className="px-5 py-2.5 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-300 font-bold text-xs flex items-center gap-2 cursor-default">
                    <AlertTriangle size={15} strokeWidth={2.5} />
                    <span>{t('detail.downloadError')}</span>
                  </div>
                ) : (media.status === 'requested' || media.status === 'approved' || media.status === 'downloading' || media.status === 'pending') ? (
                  <div className="px-5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-zinc-200 font-bold text-xs flex items-center gap-2 cursor-default">
                    <Check size={15} strokeWidth={2.5} />
                    <span>{t('detail.alreadyRequested')}</span>
                  </div>
                ) : (
                  <button
                    onClick={onRequest}
                    className="px-5 py-2.5 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 font-bold text-xs flex items-center gap-2 cursor-pointer transition-colors"
                  >
                    <Plus size={16} strokeWidth={2.5} />
                    <span>{isMovie ? t('detail.requestMovie') : t('detail.requestSeries')}</span>
                  </button>
                )}

                {isAdmin && (
                  <button
                    onClick={() => {
                      setSearchTargetEpisode(undefined);
                      setShowInteractiveSearch(true);
                    }}
                    className="px-4 py-2.5 rounded-xl bg-[#111113]/90 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 font-semibold text-xs flex items-center gap-2 transition-colors cursor-pointer"
                    title={t('detail.interactiveSearchTitle')}
                  >
                    <Search size={14} className="text-zinc-300" />
                    <span>{t('common.search')}</span>
                  </button>
                )}

                <button
                  onClick={() => setShowTrailerModal(true)}
                  className="px-4 py-2.5 rounded-xl bg-[#111113]/90 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-600 text-zinc-200 font-semibold text-xs flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <Play size={14} className="text-zinc-300" />
                  <span>{t('detail.trailer')}</span>
                </button>

                <button
                  onClick={() => {
                    const nextState = !isWatchlisted;
                    setIsWatchlisted(nextState);
                    if (nextState) {
                      addToUserWatchlist(media, lang, currentUser?.id);
                    } else {
                      removeFromUserWatchlist(media, currentUser?.id);
                    }
                  }}
                  className={`p-2.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                    isWatchlisted
                      ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                      : 'bg-[#111113]/90 hover:bg-zinc-800 border-zinc-800 hover:border-zinc-600 text-zinc-300'
                  }`}
                  title={isWatchlisted ? 'Retirer des favoris' : 'Ajouter à la liste de souhaits'}
                >
                  <Bookmark size={14} className={isWatchlisted ? 'fill-amber-400 text-amber-400' : 'text-zinc-400'} />
                </button>

                <button
                  onClick={() => setIsBlacklisted(!isBlacklisted)}
                  className={`p-2.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                    isBlacklisted
                      ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                      : 'bg-[#111113]/90 hover:bg-zinc-800 border-zinc-800 hover:border-zinc-600 text-zinc-400 hover:text-rose-400'
                  }`}
                  title={isBlacklisted ? 'Débloquer ce média' : 'Ignorer / Bloquer ce titre'}
                >
                  <Ban size={14} />
                </button>

                {isAdmin && (
                  <button
                    onClick={() => setShowManageModal(true)}
                    className="p-2.5 rounded-xl bg-[#111113]/90 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-600 text-zinc-300 hover:text-white transition-colors cursor-pointer"
                    title={`Gérer ${isMovie ? 'le film' : 'la série'}`}
                  >
                    <Settings size={14} />
                  </button>
                )}
              </div>

              {/* Manage Media Modal */}
              <ManageMediaModal
                isOpen={showManageModal}
                onClose={() => setShowManageModal(false)}
                media={media}
                settings={settings}
                onMediaUpdated={() => {
                  onMediaChanged?.();
                }}
              />
            </div>
          </div>
        </div>

        {/* Lower Content Grid Body */}
        <div className="p-6 sm:p-8 space-y-8 bg-[#09090b]">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            
            {/* Left Column (2/3 width) */}
            <div className="lg:col-span-2 space-y-8 text-left">
              
              {/* Content Tags Badges (min-height prevents shift, flex-wrap prevents clipping) */}
              {(media.tags === undefined || media.tags.length > 0) && (
                <div className="space-y-2">
                  <span className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-wider font-mono flex items-center gap-1.5">
                    <Tag size={12} className="text-zinc-400" /> {t('detail.contentTags')}
                  </span>
                  <div className="flex flex-wrap items-center gap-2 min-h-[28px]">
                    {media.tags === undefined ? (
                      Array.from({ length: 6 }).map((_, idx) => (
                        <div
                          key={idx}
                          className="h-7 shrink-0 rounded-full bg-[#111113] border border-zinc-800/80 animate-pulse"
                          style={{ width: `${64 + (idx % 3) * 22}px` }}
                        />
                      ))
                    ) : (
                      media.tags.map((tagObj, idx) => {
                        const isObj = typeof tagObj === 'object' && tagObj !== null && 'id' in tagObj;
                        const tagId = isObj ? (tagObj as any).id : null;
                        const rawTagName = isObj ? (tagObj as any).name : String(tagObj);
                        const displayTagName = lang === 'fr'
                          ? translateKeywordToFr(rawTagName)
                          : (rawTagName.charAt(0).toUpperCase() + rawTagName.slice(1));

                        return (
                          <button
                            key={tagId || rawTagName || idx}
                            onClick={async () => {
                              if (tagId) {
                                if (onOpenGenreView) {
                                  onOpenGenreView('keyword', tagId, displayTagName, isMovie ? 'movie' : 'tv');
                                }
                              } else if (rawTagName) {
                                try {
                                  const res = await fetch(`/api/media/keyword/resolve?name=${encodeURIComponent(rawTagName)}`);
                                  if (res.ok) {
                                    const data = await res.json();
                                    if (data?.id && onOpenGenreView) {
                                      onOpenGenreView('keyword', data.id, displayTagName, isMovie ? 'movie' : 'tv');
                                    }
                                  }
                                } catch (e) {
                                  console.error('Failed to resolve keyword tag:', e);
                                }
                              }
                            }}
                            className="shrink-0 h-7 inline-flex items-center gap-1.5 px-3 rounded-full text-xs font-medium text-zinc-300 bg-[#111113] border border-zinc-800 hover:bg-zinc-900 hover:text-white hover:border-zinc-500 transition-colors cursor-pointer whitespace-nowrap"
                            title={`Voir tous les contenus associés au tag "${displayTagName}"`}
                          >
                            <Tag size={11} className="text-zinc-400" />
                            <span>{displayTagName}</span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {/* Synopsis Section */}
              <div className="space-y-2.5">
                <h3 className="text-[11px] font-extrabold text-zinc-400 uppercase tracking-wider font-mono flex items-center gap-2">
                  {t('detail.overview')}
                </h3>
                <p className="text-sm text-zinc-200 leading-relaxed font-sans font-normal bg-[#111113] p-5 rounded-2xl border border-zinc-800">
                  {media.overview || t('detail.noOverview')}
                </p>
              </div>

              {/* Main Casting Carousel */}
              <CastSlider
                mediaId={media.tmdbId || media.id}
                mediaType={isMovie ? 'movie' : 'tv'}
                onSelectPerson={(personId) => {
                  if (onSelectPerson) {
                    onSelectPerson(personId);
                  } else if (onSearchActor && media.cast && media.cast[0]) {
                    onSearchActor(media.cast[0]);
                  }
                }}
              />

              {/* Saga / Collection Section (Below stable content to prevent layout shift) */}
              {activeCollection && (collectionDetails?.parts?.length || loadingCollection) && (
                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.25 }}
                  className="p-6 sm:p-7 rounded-2xl border border-zinc-800 bg-gradient-to-br from-[#111113] via-[#141417] to-[#09090b] relative overflow-hidden space-y-5"
                >
                  {/* Backdrop overlay */}
                  {(collectionDetails?.backdropUrl || activeCollection.backdropUrl) && (
                    <div className="absolute inset-0 z-0 opacity-15 pointer-events-none">
                      <img
                        src={getTmdbBackdropSrc(collectionDetails?.backdropUrl || activeCollection.backdropUrl!, 'w1280')}
                        alt={activeCollection.name}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute inset-0 bg-gradient-to-r from-[#111113] via-[#111113]/85 to-transparent" />
                    </div>
                  )}

                  {/* Header */}
                  <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-zinc-800 pb-4">
                    <div className="flex items-center gap-3.5">
                      {activeCollection.posterUrl || collectionDetails?.posterUrl ? (
                        <img
                          src={getTmdbPosterSrc(collectionDetails?.posterUrl || activeCollection.posterUrl!, 'w154')}
                          alt={activeCollection.name}
                          loading="lazy"
                          decoding="async"
                          className="w-12 h-16 sm:w-14 sm:h-20 object-cover rounded-xl shadow-lg border border-zinc-700 shrink-0"
                        />
                      ) : (
                        <div className="w-12 h-16 sm:w-14 sm:h-20 bg-zinc-900 border border-zinc-700 rounded-xl flex items-center justify-center shrink-0">
                          <Layers className="text-zinc-300" size={24} />
                        </div>
                      )}
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[10px] font-extrabold uppercase tracking-widest text-zinc-300 font-mono flex items-center gap-1.5">
                            <Layers size={13} /> Saga / Collection
                          </span>
                          {collectionDetails?.parts && collectionDetails.parts.length > 0 && (
                            <span className="px-2.5 py-0.5 rounded-full bg-zinc-800/80 border border-zinc-700 text-[11px] font-bold text-zinc-200">
                              {(() => {
                                const idx = collectionDetails.parts.findIndex(
                                  (p) =>
                                    String(p.tmdbId) === String(media.tmdbId) ||
                                    p.id === media.id ||
                                    `movie_${p.tmdbId}` === media.id ||
                                    p.title.toLowerCase() === media.title.toLowerCase()
                                );
                                return idx >= 0
                                  ? `Film ${idx + 1} sur ${collectionDetails.parts.length} dans la saga`
                                  : `${collectionDetails.parts.length} films dans la saga`;
                              })()}
                            </span>
                          )}
                        </div>
                        <h3 className="text-lg sm:text-xl font-black text-white tracking-tight mt-1">
                          {activeCollection.name}
                        </h3>
                      </div>
                    </div>

                    {onOpenCollection && (
                      <button
                        onClick={() => onOpenCollection && onOpenCollection(activeCollection.id)}
                        className="relative z-10 self-start sm:self-center px-4 py-2 bg-white hover:bg-zinc-200 text-zinc-950 font-bold text-xs rounded-xl transition-colors flex items-center justify-center gap-2 shrink-0 cursor-pointer"
                      >
                        <Eye size={14} />
                        <span>{lang === 'en' ? 'View Full Saga' : 'Voir toute la saga'}</span>
                      </button>
                    )}
                  </div>

                  {/* Overview if present */}
                  {collectionDetails?.overview && (
                    <p className="relative z-10 text-xs text-zinc-300 leading-relaxed font-sans bg-black/25 p-3 rounded-xl border border-zinc-800">
                      {collectionDetails.overview}
                    </p>
                  )}

                  {/* Films list */}
                  {loadingCollection ? (
                    <SagaSkeleton />
                  ) : collectionDetails && collectionDetails.parts && collectionDetails.parts.length > 0 ? (
                    <div className="relative z-10 space-y-3">
                      <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-zinc-400">
                        {lang === 'en' ? 'Saga Timeline' : 'Chronologie de la saga'}
                      </h4>
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
                        {collectionDetails.parts.map((part, idx) => {
                          const partYear = part.releaseDate ? part.releaseDate.split('-')[0] : '—';
                          const isCurrent =
                            String(part.tmdbId) === String(media.tmdbId) ||
                            part.id === media.id ||
                            `movie_${part.tmdbId}` === media.id ||
                            part.title.toLowerCase() === media.title.toLowerCase();

                          const matchingReq = requests.find(r =>
                            (part.tmdbId && Number(r.tmdbId) === Number(part.tmdbId)) ||
                            (r.mediaId && (r.mediaId === part.id || r.mediaId === `movie_${part.tmdbId}`)) ||
                            (r.title && r.title.toLowerCase() === part.title.toLowerCase())
                          );

                          const effectiveStatus = (part.status === 'available' || (matchingReq && matchingReq.status === 'available'))
                            ? 'available'
                            : (matchingReq ? matchingReq.status : (part.status || 'none'));

                          const isAvailable = effectiveStatus === 'available';
                          const isDownloading = effectiveStatus === 'downloading';
                          const isPendingOrApproved = ['pending', 'requested', 'approved'].includes(effectiveStatus);
                          const isDeclined = effectiveStatus === 'declined';

                          return (
                            <div
                              key={part.id || idx}
                              onClick={() => {
                                if (!isCurrent && onSelectMedia) {
                                  onSelectMedia({
                                    id: part.id || `movie_${part.tmdbId}`,
                                    tmdbId: part.tmdbId,
                                    title: part.title,
                                    type: 'movie',
                                    posterUrl: part.posterUrl,
                                    backdropUrl: part.backdropUrl || '',
                                    releaseDate: part.releaseDate,
                                    overview: part.overview,
                                    rating: part.rating,
                                    status: effectiveStatus,
                                    genres: [],
                                    cast: [],
                                    creator: '',
                                    collection: activeCollection || (collectionDetails ? {
                                      id: collectionDetails.id,
                                      name: collectionDetails.name,
                                      posterUrl: collectionDetails.posterUrl || null,
                                      backdropUrl: collectionDetails.backdropUrl || null
                                    } : undefined)
                                  });
                                }
                              }}
                              className={`group relative aspect-[2/3] rounded-xl overflow-hidden skeleton-shimmer border transition-colors duration-150 ${
                                isCurrent
                                  ? 'border-white/70 shadow-lg shadow-black/50 ring-1 ring-white/30'
                                  : 'border-zinc-800 hover:border-zinc-500 cursor-pointer'
                              }`}
                            >
                              <img
                                src={part.posterUrl ? getTmdbPosterSrc(part.posterUrl, 'w342') : 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=300&q=75&auto=format'}
                                srcSet={getTmdbPosterSrcSet(part.posterUrl)}
                                sizes={POSTER_SIZES}
                                alt={part.title}
                                loading="lazy"
                                decoding="async"
                                className="w-full h-full object-cover"
                              />

                              <div className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/85 backdrop-blur-md text-[9px] font-black text-zinc-100 font-mono border border-zinc-700 z-20">
                                #{idx + 1}
                              </div>

                              <div className="absolute top-2 right-2 z-20">
                                {isAvailable ? (
                                  <div className="h-5.5 w-5.5 rounded-full bg-emerald-500 text-zinc-950 flex items-center justify-center shadow-md border border-emerald-300/60" title={t('status.available')}>
                                    <Check size={12} strokeWidth={3.5} />
                                  </div>
                                ) : isDownloading ? (
                                  <div className="h-5.5 w-5.5 rounded-full bg-blue-500 text-white border border-blue-300/50 flex items-center justify-center shadow-md" title={t('status.downloading')}>
                                    <Loader2 size={11} className="animate-spin" />
                                  </div>
                                ) : isPendingOrApproved ? (
                                  <div className="h-5.5 w-5.5 rounded-full bg-zinc-900/95 text-white border border-zinc-700 flex items-center justify-center shadow-md" title={t('status.requested')}>
                                    <Clock size={11} />
                                  </div>
                                ) : isDeclined ? (
                                  <div className="h-5.5 w-5.5 rounded-full bg-rose-500 text-white border border-rose-400/50 flex items-center justify-center shadow-md" title={t('status.declined')}>
                                    <X size={11} strokeWidth={3} />
                                  </div>
                                ) : null}
                              </div>

                              {isCurrent && (
                                <div className="absolute inset-x-0 bottom-0 py-1 bg-black/80 backdrop-blur-md text-[9px] font-extrabold text-white text-center uppercase tracking-wider z-20 border-t border-white/15">
                                  {t('detail.currentMovie')}
                                </div>
                              )}

                              {/* Hover Overlay */}
                              <div className={`absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent opacity-0 group-hover:opacity-100 transition-opacity p-2.5 flex flex-col justify-end z-10 text-left ${isCurrent ? 'pb-7' : ''}`}>
                                <p className="text-xs font-bold text-white line-clamp-2 leading-tight">{part.title}</p>
                                <div className="flex items-center justify-between text-[10px] text-zinc-300 font-mono mt-1">
                                  <span>{partYear}</span>
                                  {part.rating && part.rating > 0 && (
                                    <span className="text-amber-400 font-bold">★ {part.rating.toFixed(1)}</span>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                </motion.div>
              )}

            </div>

            {/* Right Sidebar Metadata Box (Sticky Obsidian Card) */}
            <div className="space-y-4 text-left">
              <div className="lg:sticky lg:top-20 p-5 rounded-2xl bg-[#111113] border border-zinc-800 space-y-5">
                {/* TMDB Score Bar */}
                <div className="space-y-2.5 pb-4 border-b border-zinc-800">
                  <div className="flex items-end justify-between">
                    <div>
                      <span className="text-[10px] font-mono font-bold text-zinc-500 uppercase tracking-wider block">
                        {t('detail.tmdbRating')}
                      </span>
                      <div className="flex items-baseline gap-1.5 mt-0.5">
                        <span className="text-2xl font-black text-white font-mono">
                          {media.rating ? media.rating.toFixed(1) : '7.5'}
                        </span>
                        <span className="text-xs text-zinc-500 font-mono">/ 10</span>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/25 text-amber-400 font-mono text-xs font-bold">
                      {tmdbScorePercent}%
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-[#09090b] rounded-full overflow-hidden border border-zinc-800">
                    <div
                      className="h-full bg-amber-400 rounded-full"
                      style={{ width: `${Math.min(100, Math.max(5, tmdbScorePercent))}%` }}
                    />
                  </div>
                </div>

                {/* Specific details */}
                <div className="divide-y divide-zinc-800/70 text-xs">
                  {media.creator && (
                    <div className="py-2.5 first:pt-0">
                      <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider font-mono block">
                        {isMovie ? t('detail.director') : t('detail.creatorNetwork')}
                      </span>
                      <span className="text-white font-semibold block mt-0.5">
                        {media.creator}
                      </span>
                    </div>
                  )}

                  <div className="py-2.5 first:pt-0">
                    <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider font-mono block">
                      {t('detail.originalTitle')}
                    </span>
                    <span className="text-zinc-200 font-semibold block truncate mt-0.5" title={media.originalTitle || media.title}>
                      {media.originalTitle || media.title}
                    </span>
                  </div>

                  <div className="py-2.5">
                    <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider font-mono block">
                      {t('detail.statusLabel')}
                    </span>
                    <span className="text-zinc-200 font-semibold block mt-0.5">
                      {translateProductionStatus(media.productionStatus)}
                    </span>
                  </div>

                  <div className="py-2.5">
                    <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider font-mono block">
                      {isMovie ? t('detail.releaseDate') : t('detail.firstAirDate')}
                    </span>
                    <span className="text-zinc-200 font-semibold block mt-0.5">
                      {formattedDate}
                    </span>
                  </div>

                  {(isMovie ? Boolean(media.runtime) : Boolean(media.runtime)) && (
                    <div className="py-2.5">
                      <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider font-mono block">
                        {isMovie ? t('detail.runtime') : t('detail.episodeRuntime')}
                      </span>
                      <span className="text-zinc-200 font-semibold font-mono block mt-0.5">
                        {isMovie ? formatRuntime(media.runtime) : `${media.runtime} min`}
                      </span>
                    </div>
                  )}

                  <div className="py-2.5">
                    <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider font-mono block">
                      {t('detail.originalLanguage')}
                    </span>
                    {onOpenGenreView && media.originalLanguage ? (
                      <button
                        type="button"
                        onClick={() => {
                          const code = String(media.originalLanguage || 'fr').trim().toLowerCase().slice(0, 3);
                          onOpenGenreView('language', code, formatLanguage(media.originalLanguage), isMovie ? 'movie' : 'tv');
                        }}
                        className="mt-1.5 px-2.5 py-1 rounded-lg bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-500 text-[11px] font-semibold text-zinc-200 hover:text-white transition-colors cursor-pointer"
                        title={lang === 'en' ? `Browse movies & series in ${formatLanguage(media.originalLanguage)}` : `Voir tous les films et séries en ${formatLanguage(media.originalLanguage)}`}
                      >
                        {formatLanguage(media.originalLanguage)}
                      </button>
                    ) : (
                      <span className="text-zinc-200 font-semibold block mt-0.5">
                        {formatLanguage(media.originalLanguage)}
                      </span>
                    )}
                  </div>

                  {media.productionCountries && media.productionCountries.length > 0 && (
                    <div className="py-2.5">
                      <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider font-mono block">
                        {t('detail.productionCountries')}
                      </span>
                      <span className="text-zinc-200 font-semibold block mt-0.5">
                        {media.productionCountries.map(formatCountry).join(', ')}
                      </span>
                    </div>
                  )}

                  {media.studios && media.studios.length > 0 && (
                    <div className="py-2.5">
                      <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider font-mono block">
                        {t('detail.studios')}
                      </span>
                      <div className="flex flex-wrap gap-1.5 mt-1.5">
                        {Array.from(new Set(media.studios)).map((studioName, idx) => (
                          <button
                            key={`${studioName}-${idx}`}
                            type="button"
                            onClick={async () => {
                              if (!onOpenGenreView) return;
                              try {
                                const res = await fetch(`/api/media/studio/resolve?name=${encodeURIComponent(studioName)}`);
                                if (res.ok) {
                                  const data = await res.json();
                                  if (data?.id) {
                                    onOpenGenreView('studio', data.id, data.name || studioName, isMovie ? 'movie' : 'tv');
                                  }
                                }
                              } catch (e) {
                                console.error('Failed to resolve studio:', e);
                              }
                            }}
                            className="px-2.5 py-1 rounded-lg bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-500 text-[11px] font-medium text-zinc-200 hover:text-white transition-colors cursor-pointer text-left"
                            title={`Voir tous les films du studio ${studioName}`}
                          >
                            {studioName}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {media.networks && (
                    <div className="py-2.5 last:pb-0">
                      <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider font-mono block">
                        {t('detail.originalNetwork')}
                      </span>
                      {media.networkItems && media.networkItems.length > 0 && onOpenGenreView ? (
                        <div className="flex flex-wrap gap-1.5 mt-1.5">
                          {media.networkItems.map((net) => (
                            <button
                              key={net.id}
                              type="button"
                              onClick={() => onOpenGenreView('network', net.id, net.name, 'tv')}
                              className="px-2.5 py-1 rounded-lg bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-500 text-[11px] font-medium text-zinc-200 hover:text-white transition-colors cursor-pointer text-left"
                              title={`Voir toutes les séries sur ${net.name}`}
                            >
                              {net.name}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <span className="text-zinc-200 font-semibold block mt-0.5">
                          {media.networks}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

          </div>

          {/* Full-width Season Collapsible Accordion Section (for TV Series) */}
          {!isMovie && media.seasons && media.seasons.length > 0 && (
            <div className="space-y-4 pt-6 border-t border-zinc-800/80">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <h3 className="text-base font-bold text-white tracking-tight">{t('detail.seasons')}</h3>
                  <span className="px-2 py-0.5 rounded bg-[#111113] border border-zinc-800 text-[10px] font-mono text-zinc-400">
                    {seasonCount} {seasonCount > 1 ? t('detail.seasonPlural') : t('detail.seasonSingular')}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => setEpisodeSortAsc((prev) => !prev)}
                  className="px-2.5 py-1 rounded-lg bg-[#111113] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-[11px] font-mono text-zinc-300 transition-colors cursor-pointer"
                >
                  {episodeSortAsc ? t('detail.orderAsc') : t('detail.orderDesc')}
                </button>
              </div>

              <div className="space-y-2.5">
                {media.seasons.map((s: any) => {
                  const sNum = s.seasonNumber;
                  const isExpanded = Boolean(expandedSeasons[sNum]);
                  const episodes = episodesCache[sNum] || [];
                  const isLoading = Boolean(loadingSeasons[sNum]);
                  const sortedEpisodes = episodes.slice().sort((a: any, b: any) =>
                    episodeSortAsc ? a.episodeNumber - b.episodeNumber : b.episodeNumber - a.episodeNumber
                  );

                  return (
                    <div
                      key={sNum}
                      className="rounded-xl bg-[#111113] border border-zinc-800 overflow-hidden transition-colors"
                    >
                      {/* Accordion Header */}
                      <div
                        onClick={() => toggleSeasonAccordion(sNum)}
                        className="w-full px-5 py-3.5 flex items-center justify-between hover:bg-zinc-900/60 transition-colors cursor-pointer select-none"
                      >
                        <div className="flex items-center gap-3">
                          <span className="text-sm font-bold text-white">
                            {s.name || `Saison ${sNum}`}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-[#09090b] border border-zinc-800 text-zinc-400 font-mono text-[11px]">
                            {s.episodeCount || episodes.length || 10} {t('detail.epShort')}
                          </span>
                        </div>

                        <div className="flex items-center gap-3">
                          {s.status === 'available' ? (
                            <span className="px-2.5 py-0.5 rounded-md text-[10px] font-bold font-mono uppercase bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                              {t('status.available')}
                            </span>
                          ) : s.status === 'partially_available' || s.status === 'partially' ? (
                            <span className="px-2.5 py-0.5 rounded-md text-[10px] font-bold font-mono uppercase bg-amber-500/15 text-amber-300 border border-amber-500/35">
                              {t('status.partial')}
                            </span>
                          ) : (
                            <span className="px-2.5 py-0.5 rounded-md text-[10px] font-bold font-mono uppercase bg-[#09090b] text-zinc-500 border border-zinc-800">
                              {t('detail.missing')}
                            </span>
                          )}

                          {isExpanded ? (
                            <ChevronUp size={16} className="text-zinc-400" />
                          ) : (
                            <ChevronDown size={16} className="text-zinc-400" />
                          )}
                        </div>
                      </div>

                      {/* Accordion Content (Episodes List) */}
                      {isExpanded && (
                        <div className="border-t border-zinc-800 divide-y divide-zinc-800/70 bg-[#09090b]">
                          {isLoading ? (
                            <div className="p-6 flex items-center justify-center gap-2.5 text-zinc-400 text-xs font-mono">
                              <Loader2 size={15} className="animate-spin" />
                              <span>{t('detail.loadingEpisodes')}</span>
                            </div>
                          ) : sortedEpisodes.length > 0 ? (
                            sortedEpisodes.map((ep: any) => {
                              const formattedAir = formatAirDate(ep.airDate);
                              const tempBadge = getTemporalBadge(ep.airDate);
                              const epCode = `E${String(ep.episodeNumber).padStart(2, '0')}`;
                              const isFutureEp = ep.airDate ? new Date(ep.airDate).getTime() > Date.now() : false;
                              const hasEpisodeFile = typeof ep.hasFile === 'boolean' ? ep.hasFile : ep.available === true;
                              const canPlayEpisode =
                                (media.status === 'available' || media.status === 'partially_available') &&
                                settings.jellyfinEnabled &&
                                !isFutureEp &&
                                hasEpisodeFile;

                              return (
                                <div
                                  key={ep.episodeNumber}
                                  className="p-4 hover:bg-[#111113]/80 transition-colors"
                                >
                                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                                    <div className="space-y-2 flex-1 min-w-0">
                                      <div className="flex items-center justify-between gap-3">
                                        <div className="flex items-center gap-2 min-w-0">
                                          <span className="px-1.5 py-0.5 rounded bg-[#111113] border border-zinc-800 text-[10px] font-mono font-bold text-zinc-300 shrink-0">
                                            {epCode}
                                          </span>
                                          <span className="text-sm font-bold text-white truncate" title={ep.name || `Épisode ${ep.episodeNumber}`}>
                                            {ep.name || `Épisode ${ep.episodeNumber}`}
                                          </span>
                                        </div>

                                        <div className="flex items-center gap-1.5 shrink-0">
                                          {isFutureEp ? (
                                            <span className="px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/25 text-amber-300 text-[10px] font-mono font-semibold uppercase">
                                              {lang === 'en' ? 'Upcoming' : 'À venir'}
                                            </span>
                                          ) : canPlayEpisode ? (
                                            <button
                                              type="button"
                                              onMouseEnter={() =>
                                                schedulePlaybackPrefetch({
                                                  userId: currentUser?.id,
                                                  jellyfinUrl: settings?.jellyfinUrl,
                                                  type: 'tv',
                                                  title: media.title,
                                                  originalTitle: media.originalTitle,
                                                  tmdbId: media.tmdbId || media.id,
                                                  jellyfinId: media.jellyfinId,
                                                  seasonNumber: sNum,
                                                  episodeNumber: ep.episodeNumber,
                                                })
                                              }
                                              onFocus={() =>
                                                schedulePlaybackPrefetch({
                                                  userId: currentUser?.id,
                                                  jellyfinUrl: settings?.jellyfinUrl,
                                                  type: 'tv',
                                                  title: media.title,
                                                  originalTitle: media.originalTitle,
                                                  tmdbId: media.tmdbId || media.id,
                                                  jellyfinId: media.jellyfinId,
                                                  seasonNumber: sNum,
                                                  episodeNumber: ep.episodeNumber,
                                                })
                                              }
                                              onMouseLeave={() => cancelPendingPlaybackPrefetch(false)}
                                              onBlur={() => cancelPendingPlaybackPrefetch(false)}
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                setPlayerTargetEpisode({
                                                  seasonNumber: sNum,
                                                  episodeNumber: ep.episodeNumber,
                                                });
                                                setShowWebPlayer(true);
                                              }}
                                              className="px-2 py-0.5 rounded-md bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-[11px] font-bold transition-colors cursor-pointer inline-flex items-center gap-1"
                                              title="Lire cet épisode dans le lecteur intégré"
                                            >
                                              <Play size={10} fill="currentColor" />
                                              <span>{t('detail.play')}</span>
                                            </button>
                                          ) : (media.status === 'available' || media.status === 'partially_available') ? (
                                            <span className="px-2 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 text-zinc-500 text-[10px] font-mono uppercase">
                                              {t('status.missing')}
                                            </span>
                                          ) : null}

                                          {isAdmin && !isFutureEp && (
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                setSearchTargetEpisode({
                                                  seasonNumber: sNum,
                                                  episodeNumber: ep.episodeNumber,
                                                  episodeTitle: ep.name,
                                                });
                                                setShowInteractiveSearch(true);
                                              }}
                                              className="px-2 py-0.5 rounded-md bg-[#111113] hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-600 text-zinc-300 hover:text-white text-[11px] font-mono transition-colors cursor-pointer inline-flex items-center gap-1"
                                              title={t('detail.episodeSearchTitle')}
                                            >
                                              <Search size={11} />
                                              <span>{t('common.search')}</span>
                                            </button>
                                          )}
                                        </div>
                                      </div>

                                      {(formattedAir || tempBadge) && (
                                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-zinc-500">
                                          {formattedAir && <span>{formattedAir}</span>}
                                          {formattedAir && tempBadge && <span>•</span>}
                                          {tempBadge && <span className="text-zinc-400">{tempBadge}</span>}
                                        </div>
                                      )}

                                      {ep.overview && (
                                        <p className="text-xs text-zinc-400 leading-relaxed line-clamp-3">
                                          {ep.overview}
                                        </p>
                                      )}
                                    </div>

                                    {ep.stillPath && (
                                      <div className="w-full sm:w-44 h-24 shrink-0 rounded-lg overflow-hidden border border-zinc-800 skeleton-shimmer">
                                        <img
                                          src={ep.stillPath}
                                          alt={ep.name}
                                          loading="lazy"
                                          decoding="async"
                                          className="w-full h-full object-cover"
                                          referrerPolicy="no-referrer"
                                        />
                                      </div>
                                    )}
                                  </div>
                                </div>
                              );
                            })
                          ) : (
                            <div className="p-6 text-center text-xs text-zinc-500 font-mono">
                              {lang === 'en' ? 'No episode details available.' : "Aucun détail d'épisode disponible."}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Similar Titles / Recommendations Carousel (Overseerr / Seerr standard feature) */}
          <div className="pt-8 border-t border-zinc-800 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div 
                onClick={() => setShowFullRecommendations(true)}
                className="space-y-1 text-left cursor-pointer group"
                title={t('detail.recommendationsSubtitle')}
              >
                <h3 className="text-base sm:text-lg font-bold text-white group-hover:text-white flex items-center gap-2 transition-colors">
                  <span>{t('detail.recommendationsTitle')}</span>
                  <span className="w-6 h-6 rounded-lg bg-zinc-800/80 group-hover:bg-zinc-700 flex items-center justify-center text-zinc-200 group-hover:text-white transition-colors">
                    <ChevronRight size={13} strokeWidth={2.5} />
                  </span>
                </h3>
                <p className="text-xs text-gray-400">{t('detail.recommendationsSubtitle')}</p>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => scrollCarousel('left')}
                  className="w-6 h-6 rounded-lg bg-zinc-800/80 hover:bg-zinc-700/90 text-zinc-200 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                  title={t('detail.previous')}
                >
                  <ChevronLeft size={13} strokeWidth={2.5} />
                </button>
                <button
                  onClick={() => scrollCarousel('right')}
                  className="w-6 h-6 rounded-lg bg-zinc-800/80 hover:bg-zinc-700/90 text-zinc-200 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                  title={t('detail.next')}
                >
                  <ChevronRight size={13} strokeWidth={2.5} />
                </button>
              </div>
            </div>

            {loadingSimilar ? (
              <CarouselSkeleton count={6} titleWidth="w-0" />
            ) : similarMedia.length === 0 ? (
              <div className="py-8 bg-[#09090b]/20 border border-zinc-800/80 rounded-xl text-center text-xs text-gray-500">
                {t('detail.noSimilar')}
              </div>
            ) : (
              <div
                ref={carouselRef}
                className="flex items-stretch gap-4 overflow-x-auto pb-1.5 pt-1 px-1 scrollbar-none scroll-smooth"
                style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
              >
                {similarMedia.map((simItem) => {
                  const itemStatusInfo = getItemStatus(simItem);
                  return (
                    <div
                      key={simItem.id}
                      onClick={() => (onSelectMedia ? onSelectMedia(simItem) : null)}
                      className="shrink-0 w-[calc((100%-16px)/2)] sm:w-[calc((100%-32px)/3)] md:w-[calc((100%-48px)/4)] lg:w-[calc((100%-80px)/6)] group relative aspect-[2/3] rounded-xl overflow-hidden skeleton-shimmer border border-zinc-800 hover:border-zinc-500 shadow-md transition-colors duration-150 cursor-pointer text-left"
                    >
                      <img
                        src={getTmdbPosterSrc(simItem.posterUrl, 'w342')}
                        srcSet={getTmdbPosterSrcSet(simItem.posterUrl)}
                        sizes={POSTER_SIZES}
                        alt={simItem.title}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                      <span className="absolute top-2 left-2 z-20 px-1.5 py-0.5 rounded text-[9px] uppercase font-mono font-bold bg-black/80 backdrop-blur-md text-zinc-100 border border-zinc-700">
                        {simItem.type === 'movie' ? t('common.movieUpper') : t('common.seriesUpper')}
                      </span>

                      {itemStatusInfo.status === 'available' ? (
                        <div className="absolute top-2 right-2 z-20 h-5.5 w-5.5 rounded-full bg-emerald-500 text-zinc-950 flex items-center justify-center shadow-lg border border-emerald-300/60" title={t('status.available')}>
                          <Check size={12} strokeWidth={3.5} />
                        </div>
                      ) : itemStatusInfo.status === 'partially_available' ? (
                        <div className="absolute top-2 right-2 z-20 h-5.5 w-5.5 rounded-full bg-amber-500 text-zinc-950 flex items-center justify-center shadow-lg border border-amber-300/60" title={t('status.partially_available')}>
                          <Clock size={11} strokeWidth={3} />
                        </div>
                      ) : itemStatusInfo.status === 'error' ? (
                        <div className="absolute top-2 right-2 z-20 h-5.5 w-5.5 rounded-full bg-amber-500 text-zinc-950 flex items-center justify-center shadow-lg border border-amber-300/60" title={t('status.error')}>
                          <AlertTriangle size={11} strokeWidth={3} />
                        </div>
                      ) : itemStatusInfo.status === 'downloading' ? (
                        <div className="absolute top-2 right-2 z-20 h-5.5 w-5.5 rounded-full bg-blue-500 text-white flex items-center justify-center shadow-lg border border-blue-300/50" title={t('status.downloading')}>
                          <Loader2 size={11} strokeWidth={3} className="animate-spin" />
                        </div>
                      ) : ['pending', 'requested', 'approved'].includes(itemStatusInfo.status) ? (
                        <div className="absolute top-2 right-2 z-20 h-5.5 w-5.5 rounded-full bg-zinc-900/95 text-white border border-zinc-700 flex items-center justify-center shadow-lg" title={t('status.requested')}>
                          <Clock size={11} strokeWidth={2.5} />
                        </div>
                      ) : itemStatusInfo.status === 'declined' ? (
                        <div className="absolute top-2 right-2 z-20 h-5.5 w-5.5 rounded-full bg-rose-500 text-white flex items-center justify-center shadow-lg border border-rose-400/40" title={t('status.declined')}>
                          <X size={11} strokeWidth={3} />
                        </div>
                      ) : null}

                      {/* Hover Overlay */}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent opacity-0 group-hover:opacity-100 transition-opacity p-2.5 flex flex-col justify-end z-10">
                        <p className="text-xs font-bold text-white line-clamp-2 leading-tight">{simItem.title}</p>
                        <div className="flex items-center justify-between text-[10px] text-zinc-300 font-mono mt-1">
                          <span>{simItem.releaseDate ? simItem.releaseDate.split('-')[0] : ''}</span>
                          {simItem.rating > 0 && (
                            <span className="text-amber-400 font-bold">★ {simItem.rating.toFixed(1)}</span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Trailer Video Player Overlay */}
      {showTrailerModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/90 backdrop-blur-lg"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowTrailerModal(false);
          }}
        >
          <div className="relative w-full max-w-4xl bg-[#111113] rounded-2xl overflow-hidden border border-zinc-800 shadow-2xl">
            <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between gap-3 bg-[#09090b]">
              <div className="flex items-center gap-2.5 min-w-0">
                <Play size={15} className="text-zinc-300 shrink-0" />
                <h3 className="text-sm font-bold text-white truncate">
                  {t('detail.trailerPrefix')} {media.title}
                </h3>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {trailerVideos.length > 1 && (
                  <div className="hidden sm:flex items-center gap-1">
                    {trailerVideos.slice(0, 3).map((vid, idx) => {
                      const lower = vid.name.toLowerCase();
                      const tag = /\b(vf|vff|vfq|version fran[çc]aise)\b/i.test(lower)
                        ? 'VF'
                        : /\b(vost|vostfr)\b/i.test(lower)
                        ? 'VOST'
                        : vid.language === 'fr'
                        ? 'FR'
                        : 'VO';
                      return (
                        <button
                          key={vid.key}
                          type="button"
                          onClick={() => setActiveTrailerKey(vid.key)}
                          className={`px-2 py-1 rounded-md text-[10px] font-mono font-bold border transition-colors cursor-pointer ${
                            activeTrailerKey === vid.key
                              ? 'bg-white text-zinc-950 border-white'
                              : 'bg-[#111113] text-zinc-400 border-zinc-800 hover:text-white'
                          }`}
                          title={vid.name}
                        >
                          {tag} {vid.size ? `${vid.size}p` : idx + 1}
                        </button>
                      );
                    })}
                  </div>
                )}

                <button
                  onClick={() => setShowTrailerModal(false)}
                  className="p-1.5 rounded-lg bg-[#111113] border border-zinc-800 text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="aspect-video w-full bg-[#09090b] flex items-center justify-center relative">
              {loadingTrailer ? (
                <div className="flex flex-col items-center gap-3 text-zinc-400 text-xs font-mono">
                  <Loader2 size={24} className="animate-spin text-white" />
                  <span>{t('detail.searchingTrailer')}</span>
                </div>
              ) : activeTrailerKey ? (
                <iframe
                  key={activeTrailerKey}
                  title={`${t('detail.trailerPrefix')} ${media.title}`}
                  className="w-full h-full"
                  src={`https://www.youtube-nocookie.com/embed/${activeTrailerKey}?autoplay=1&rel=0&vq=hd1080&hl=${lang}`}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              ) : (
                <div className="p-8 text-center space-y-3">
                  <p className="text-sm font-semibold text-zinc-300">
                    {t('detail.noTrailerFound')}
                  </p>
                  <a
                    href={`https://www.youtube.com/results?search_query=${encodeURIComponent(media.title + (lang === 'en' ? ' official trailer' : ' bande annonce officiel'))}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 font-bold text-xs transition-colors no-underline"
                  >
                    <Play size={13} fill="currentColor" />
                    <span>{t('detail.searchOnYoutube')}</span>
                  </a>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Integrated Web Video Player (Direct Play + HLS) */}
      {showWebPlayer && (
        <Suspense fallback={null}>
          <WebVideoPlayer
            isOpen={showWebPlayer}
            onClose={() => setShowWebPlayer(false)}
            userId={currentUser?.id}
            jellyfinUrl={settings?.jellyfinUrl}
            type={isMovie ? 'movie' : 'tv'}
            title={media.title}
            originalTitle={media.originalTitle}
            tmdbId={media.tmdbId || media.id}
            jellyfinId={media.jellyfinId}
            seasonNumber={playerTargetEpisode?.seasonNumber}
            episodeNumber={playerTargetEpisode?.episodeNumber}
          />
        </Suspense>
      )}

      {/* Interactive Release Search Modal */}
      <InteractiveSearchModal
        isOpen={showInteractiveSearch}
        onClose={() => setShowInteractiveSearch(false)}
        title={media.title}
        year={releaseYear}
        type={isMovie ? 'movie' : 'tv'}
        tmdbId={media.tmdbId}
        mediaId={media.id}
        seasonNumber={searchTargetEpisode?.seasonNumber}
        episodeNumber={searchTargetEpisode?.episodeNumber}
        episodeTitle={searchTargetEpisode?.episodeTitle}
        onGrabSuccess={() => {
          setShowInteractiveSearch(false);
          onMediaChanged?.();
        }}
      />

    </motion.div>
  );
}
