import React, { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { 
  motion, 
  AnimatePresence 
} from 'motion/react';
import { 
  Film, 
  Tv, 
  Search, 
  Layers, 
  CheckCircle, 
  Clock, 
  Settings, 
  ListRestart, 
  FileText, 
  Database, 
  User, 
  Play, 
  Trash2, 
  ThumbsUp, 
  Check,
  Sliders, 
  Sparkles, 
  HardDrive, 
  Activity, 
  X,
  Plus,
  ArrowRight,
  Wifi,
  Loader2,
  RefreshCw,
  RotateCw,
  Users,
  ShieldCheck,
  ShieldAlert,
  UserPlus,
  UserCheck,
  Lock,
  Unlock,
  Filter,
  Smile,
  Orbit,
  Download,
  ChevronRight,
  Hexagon,
  AlertTriangle,
  Flame,
  Compass,
  BookOpen,
  Clapperboard,
  Wand2,
  Ghost,
  Heart,
  Zap,
  Swords,
  Landmark,
  Music,
  Sun,
  Baby
} from 'lucide-react';
import { MediaItem, MediaRequest, AppSettings, ActivityLog, DashboardStats, MediaType, User as UserType, UserRole, UserPermissions } from './types';
import { useI18n } from './i18n';
import { getTmdbPosterSrc, getTmdbPosterSrcSet, POSTER_SIZES, prefetchPosters } from './utils/imagePerf';
import { cachedFetchJson, invalidateClientCache } from './utils/clientCache';
import DiscoverView from './components/DiscoverView';
import { DiskSpaceStatsCard } from './components/DiskSpaceStatsCard';
import { PageSuspenseSkeleton, PosterGridSkeleton } from './components/Skeleton';

const MediaDetailView = lazy(() => import('./components/MediaDetailView'));
const RequestModal = lazy(() => import('./components/RequestModal'));
const ManageMediaModal = lazy(() => import('./components/ManageMediaModal'));
const CollectionView = lazy(() => import('./components/CollectionView').then(m => ({ default: m.CollectionView })));
const PersonDetails = lazy(() => import('./components/PersonDetails').then(m => ({ default: m.PersonDetails })));
const GenreView = lazy(() => import('./components/GenreView').then(m => ({ default: m.GenreView })));
const CategoryOverviewView = lazy(() => import('./components/CategoryOverviewView').then(m => ({ default: m.CategoryOverviewView })));
const JobsView = lazy(() => import('./components/JobsView').then(m => ({ default: m.JobsView })));
const LogsView = lazy(() => import('./components/LogsView').then(m => ({ default: m.LogsView })));
const SettingsView = lazy(() => import('./components/SettingsView').then(m => ({ default: m.SettingsView })));
const DownloadsView = lazy(() => import('./components/DownloadsView').then(m => ({ default: m.DownloadsView })));
const RequestsView = lazy(() => import('./components/RequestsView').then(m => ({ default: m.RequestsView })));
const SearchResultsView = lazy(() => import('./components/SearchResultsView').then(m => ({ default: m.SearchResultsView })));
const CacheSettingsView = lazy(() => import('./components/CacheSettingsView').then(m => ({ default: m.CacheSettingsView })));
const ProfileView = lazy(() => import('./components/ProfileView').then(m => ({ default: m.ProfileView })));

export default function App() {
  const { lang, toggleLang, t } = useI18n();
  const [activeTab, setActiveTab] = useState<'discover' | 'movies' | 'series' | 'requests' | 'downloads' | 'settings' | 'logs' | 'users' | 'jobs' | 'profile'>('discover');
  const [profileInitialTab, setProfileInitialTab] = useState<'overview' | 'watchlist' | 'preferences'>('overview');
  const [settingsSubTab, setSettingsSubTab] = useState<'general' | 'cache'>('general');
  const [selectedCollectionId, setSelectedCollectionId] = useState<number | null>(null);
  const [selectedPersonId, setSelectedPersonId] = useState<number | null>(null);
  const [selectedGenreView, setSelectedGenreView] = useState<{
    filterType: 'genre' | 'studio' | 'network' | 'keyword' | 'language' | 'trending' | 'popular_movies' | 'upcoming_movies' | 'popular_series' | 'upcoming_series';
    filterId: number | string;
    filterName: string;
    mediaType?: 'movie' | 'tv' | 'all';
  } | null>(null);
  const [selectedCategoryOverview, setSelectedCategoryOverview] = useState<'studios' | 'networks' | 'tv_genres' | 'movie_genres' | null>(null);
  const [isMediaLoading, setIsMediaLoading] = useState(false);
  const [trendingMedia, setTrendingMedia] = useState<MediaItem[]>([]);
  const [searchResults, setSearchResults] = useState<MediaItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedGenre, setSelectedGenre] = useState<string | null>(null);
  const [catalogSort, setCatalogSort] = useState<'popular' | 'release_desc' | 'rating_desc' | 'title_asc'>('popular');
  const [availableOnly, setAvailableOnly] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  
  // Downloads queue state
  const [downloads, setDownloads] = useState<any[]>([]);
  const [qbitInfo, setQbitInfo] = useState<any>(null);
  const [isDownloadsLoading, setIsDownloadsLoading] = useState(false);
  
  // Requests/Stats/Logs structures
  const [requests, setRequests] = useState<MediaRequest[]>([]);
  const [requestFilterStatus, setRequestFilterStatus] = useState<'all' | 'pending' | 'approved' | 'downloading' | 'available' | 'declined'>('all');
  const [requestSearchQuery, setRequestSearchQuery] = useState('');
  const [stats, setStats] = useState<DashboardStats>({
    totalRequests: 0,
    pendingRequests: 0,
    approvedRequests: 0,
    availableRequests: 0
  });
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [settings, setSettings] = useState<AppSettings>({
    radarrUrl: '',
    radarrApiKey: '',
    radarrEnabled: true,
    sonarrUrl: '',
    sonarrApiKey: '',
    sonarrEnabled: true,
    jellyfinUrl: '',
    jellyfinApiKey: '',
    jellyfinEnabled: true,
    autoApproveMovies: false,
    autoApproveTV: false
  });

  // Modal active item parameters
  const [selectedMedia, setSelectedMedia] = useState<MediaItem | null>(null);
  const [manageMediaItem, setManageMediaItem] = useState<MediaItem | null>(null);
  const [isManageModalOpen, setIsManageModalOpen] = useState(false);
  const [isRequestModalOpen, setIsRequestModalOpen] = useState(false);

  const handleOpenManageModal = (media: MediaItem) => {
    setManageMediaItem(media);
    setIsManageModalOpen(true);
  };
  const [requestQuality, setRequestQuality] = useState(() => {
    try {
      return localStorage.getItem('jellyseerr_default_quality') || 'HD-1080p';
    } catch {
      return 'HD-1080p';
    }
  });
  const [requestFolder, setRequestFolder] = useState('/media/movies');
  const [movieFolders, setMovieFolders] = useState<any[]>([]);
  const [tvFolders, setTvFolders] = useState<any[]>([]);
  const [selectedSeasons, setSelectedSeasons] = useState<number[]>([1]);
  const [autoRequestNewSeasons, setAutoRequestNewSeasons] = useState<boolean>(false);
  const [isSubmitingRequest, setIsSubmitingRequest] = useState(false);

  // Status Notification systems
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [testStatus, setTestStatus] = useState<{ [key: string]: 'testing' | 'success' | 'error' | null }>({
    Radarr: null,
    Sonarr: null,
    Jellyfin: null
  });

  // Jellyfin Library Sync & SQLite Scanner state
  const [jellyfinLibraries, setJellyfinLibraries] = useState<any[]>([]);
  const [isSyncingLibs, setIsSyncingLibs] = useState(false);
  const [scanState, setScanState] = useState<{ status: 'Not running' | 'Running'; progress: number; currentStep: string; lastFullScan?: string }>({
    status: 'Not running',
    progress: 0,
    currentStep: ''
  });
  const [isStartingScan, setIsStartingScan] = useState(false);

  // User Management State
  const [users, setUsers] = useState<UserType[]>([]);
  const [currentUser, setCurrentUser] = useState<UserType | null>(() => {
    try {
      const saved = localStorage.getItem('jellyseerr_user');
      return saved ? JSON.parse(saved) : null;
    } catch {
      localStorage.removeItem('jellyseerr_user');
      return null;
    }
  });

  const [sessionChecked, setSessionChecked] = useState(false);

  // Verify server-side HttpOnly session cookie on boot so protected API routes always have a valid session
  useEffect(() => {
    let active = true;
    fetch('/api/auth/me')
      .then(async (res) => {
        if (!active) return;
        if (res.ok) {
          const data = await res.json();
          if (data?.user) {
            setCurrentUser(data.user);
            localStorage.setItem('jellyseerr_user', JSON.stringify(data.user));
          }
        } else if (res.status === 401 && currentUser) {
          localStorage.removeItem('jellyseerr_user');
          setCurrentUser(null);
        }
      })
      .catch(() => {
        // Keep current state if server is temporarily unreachable
      })
      .finally(() => {
        if (active) setSessionChecked(true);
      });
    return () => { active = false; };
  }, []);
  
  // Login State
  const [loginUrl, setLoginUrl] = useState('');
  const [loginUser, setLoginUser] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [loginError, setLoginError] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const isAdmin = Boolean(currentUser && (currentUser.role === 'admin' || currentUser.permissions?.canManageSettings));
  const ADMIN_ONLY_TABS = new Set(['downloads', 'jobs', 'logs', 'users', 'settings']);

  const handleTabSelect = (tab: typeof activeTab) => {
    if (!isAdmin && ADMIN_ONLY_TABS.has(tab)) {
      setActiveTab('discover');
      setMobileSidebarOpen(false);
      return;
    }
    setActiveTab(tab);
    setHasSearched(false);
    setSearchQuery('');
    setSelectedMedia(null);
    setSelectedGenreView(null);
    setSelectedCategoryOverview(null);
    setSelectedPersonId(null);
    setSelectedCollectionId(null);
    setMobileSidebarOpen(false);
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    setIsLoggingIn(true);

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jellyfinUrl: loginUrl,
          username: loginUser,
          password: loginPass
        })
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Erreur d\'authentification');
      }

      if (data.success && data.user) {
        localStorage.setItem('jellyseerr_user', JSON.stringify(data.user));
        setCurrentUser(data.user);
        setSessionChecked(true);
        triggerNotification('success', `Bienvenue, ${data.user.username} !`);

        // Refresh only endpoints allowed for this user role (prevents 403 for Members)
        const loggedIsAdmin = data.user.role === 'admin' || Boolean(data.user.permissions?.canManageSettings);
        fetchDiscover();
        fetchRequests();
        fetchStats();
        fetchSettings(loggedIsAdmin);
      }
    } catch (err: any) {
      console.error(err);
      setLoginError(err.message || 'Erreur lors de la connexion au serveur Jellyfin.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const logout = () => {
    fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    localStorage.removeItem('jellyseerr_user');
    setCurrentUser(null);
    triggerNotification('success', 'Vous avez été déconnecté avec succès.');
  };

  const [userModalOpen, setUserModalOpen] = useState(false);
  const [isSavingUser, setIsSavingUser] = useState(false);
  const [userForm, setUserForm] = useState<{
    id?: string;
    username: string;
    email: string;
    role: UserRole;
    permissions: UserPermissions;
  }>({
    username: '',
    email: '',
    role: 'user',
    permissions: {
      canRequest: true,
      canApprove: false,
      canReject: false,
      canManageSettings: false,
    },
  });

  const fetchUsers = async () => {
    try {
      const res = await fetch('/api/users');
      const data = await res.json();
      if (data.users) {
        setUsers(data.users);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userForm.username || !userForm.email) {
      triggerNotification('error', "Veuillez remplir tous les champs obligatoires.");
      return;
    }

    setIsSavingUser(true);
    try {
      const url = userForm.id ? `/api/users/${userForm.id}` : '/api/users';
      const method = userForm.id ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(userForm)
      });
      const data = await res.json();
      if (res.ok) {
        triggerNotification('success', userForm.id ? "Utilisateur mis à jour !" : "Nouvel utilisateur créé !");
        setUserModalOpen(false);
        fetchUsers();
        fetchLogs();
      } else {
        triggerNotification('error', data.error || "Une erreur est survenue.");
      }
    } catch (err) {
      triggerNotification('error', "Erreur réseau.");
    } finally {
      setIsSavingUser(false);
    }
  };

  const pendingConfirmRef = useRef<{ key: string; expiresAt: number } | null>(null);

  const requireTwoClickConfirm = (key: string, promptMessage: string): boolean => {
    const now = Date.now();
    if (pendingConfirmRef.current && pendingConfirmRef.current.key === key && pendingConfirmRef.current.expiresAt > now) {
      pendingConfirmRef.current = null;
      return true;
    }
    pendingConfirmRef.current = { key, expiresAt: now + 5000 };
    triggerNotification('error', promptMessage);
    return false;
  };

  const handleDeleteUser = async (id: string, email: string) => {
    if (email === "hley59@gmail.com") {
      triggerNotification('error', "L'administrateur principal ne peut pas être supprimé.");
      return;
    }
    if (!requireTwoClickConfirm(`del_user_${id}`, "Cliquez à nouveau sous 5 s pour confirmer la suppression de l'utilisateur.")) return;

    try {
      const res = await fetch(`/api/users/${id}`, { method: 'DELETE' });
      const data = await res.json();
      if (res.ok) {
        triggerNotification('success', "Utilisateur supprimé de la base.");
        fetchUsers();
        fetchLogs();
      } else {
        triggerNotification('error', data.error || "Une erreur est survenue.");
      }
    } catch (err) {
      triggerNotification('error', "Erreur de connexion.");
    }
  };

  // Fetch telemetry / general setup data
  const fetchStats = async () => {
    try {
      const res = await fetch('/api/stats?t=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (data.stats) setStats(data.stats);
    } catch (err) {
      console.error(err);
    }
  };

  const fetchRequests = async (langOverride?: string) => {
    try {
      const activeLang = langOverride || lang;
      const res = await fetch(`/api/requests?lang=${activeLang}&t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (data.requests) {
        const incoming: MediaRequest[] = data.requests;
        setRequests((prev) => {
          const changed =
            prev.length !== incoming.length ||
            incoming.some((r) => {
              const old = prev.find((p) => p.id === r.id);
              return !old || old.status !== r.status || old.progress !== r.progress;
            });
          if (changed) {
            invalidateClientCache('/api/media/details');
          }
          return incoming;
        });
        // Immediately reflect live request status changes (e.g. downloading -> available) on the currently open detail page
        setSelectedMedia((prev) => {
          if (!prev) return prev;
          const prevTmdb = String(prev.tmdbId || prev.id.replace(/^(movie_|tv_|jellyfin_)/, ''));
          const matchedReq = incoming.find(
            (r) =>
              r.mediaId === prev.id ||
              (r.tmdbId && String(r.tmdbId) === prevTmdb && r.type === prev.type) ||
              (r.title && prev.title && r.title.toLowerCase() === prev.title.toLowerCase() && r.type === prev.type)
          );
          if (matchedReq && (matchedReq.status !== prev.status || matchedReq.progress !== prev.progress)) {
            if (matchedReq.status === 'available' || matchedReq.status === 'partially_available' || prev.status !== 'available') {
              return {
                ...prev,
                status: matchedReq.status,
                progress: matchedReq.progress !== undefined ? matchedReq.progress : prev.progress,
              };
            }
          }
          return prev;
        });
      }
    } catch (err) {
      console.error(err);
    }
  };

  const fetchDownloads = async () => {
    setIsDownloadsLoading(true);
    try {
      const res = await fetch('/api/downloads?t=' + Date.now(), { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setDownloads(data.downloads || []);
        setQbitInfo(data.qbittorrent || null);
      }
    } catch (err) {
      console.error("Failed to fetch downloads queue:", err);
    } finally {
      setIsDownloadsLoading(false);
    }
  };

  const fetchLogs = async () => {
    try {
      const res = await fetch('/api/logs?t=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (data.logs) setLogs(data.logs);
    } catch (err) {
      console.error(err);
    }
  };

  const fetchSettings = async (adminOverride?: boolean) => {
    try {
      const useAdminEndpoint = adminOverride !== undefined ? adminOverride : isAdmin;
      const endpoint = useAdminEndpoint ? '/api/settings?t=' + Date.now() : '/api/settings/public?t=' + Date.now();
      const res = await fetch(endpoint, { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (data.settings) {
        setSettings(data.settings);
      } else if (typeof data.jellyfinEnabled === 'boolean') {
        setSettings((prev) => ({ ...prev, jellyfinEnabled: data.jellyfinEnabled }));
      }
    } catch (err) {
      console.error(err);
    }
  };

  const fetchRootFolders = async () => {
    try {
      const res = await fetch('/api/media/rootfolders');
      if (!res.ok) return;
      const data = await res.json();
      if (data.movieRootFolders && Array.isArray(data.movieRootFolders)) {
        setMovieFolders(data.movieRootFolders);
      } else if (data.movieFolders) {
        setMovieFolders(data.movieFolders);
      }
      
      if (data.tvRootFolders && Array.isArray(data.tvRootFolders)) {
        setTvFolders(data.tvRootFolders);
      } else if (data.tvFolders) {
        setTvFolders(data.tvFolders);
      }
    } catch (err) {
      console.error("Failed to fetch root folders:", err);
    }
  };

  const fetchJellyfinLibraries = async () => {
    try {
      const res = await fetch('/api/settings/jellyfin/libraries');
      if (res.ok) {
        const data = await res.json();
        setJellyfinLibraries(data);
      }
    } catch (err) {
      console.error("Failed to fetch Jellyfin libraries", err);
    }
  };

  const handleSyncLibraries = async () => {
    setIsSyncingLibs(true);
    try {
      const res = await fetch('/api/settings/jellyfin/sync-libraries', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        if (data.libraries) setJellyfinLibraries(data.libraries);
        triggerNotification('success', "Bibliothèques synchronisées avec succès.");
      } else {
        triggerNotification('error', "Échec de la synchronisation des bibliothèques.");
      }
    } catch (err) {
      triggerNotification('error', "Erreur lors de la synchronisation des bibliothèques.");
    } finally {
      setIsSyncingLibs(false);
    }
  };

  const handleToggleLibrary = async (libId: string, currentEnabled: boolean) => {
    try {
      const res = await fetch(`/api/settings/jellyfin/libraries/${encodeURIComponent(libId)}/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !currentEnabled })
      });
      if (res.ok) {
        const data = await res.json();
        if (data.libraries) setJellyfinLibraries(data.libraries);
      }
    } catch (err) {
      console.error("Failed to toggle library status", err);
    }
  };

  const fetchScanStatus = async () => {
    try {
      const res = await fetch('/api/settings/jellyfin/scan/status');
      if (res.ok) {
        const data = await res.json();
        setScanState(data);
      }
    } catch (err) {
      console.error("Failed to fetch scan status", err);
    }
  };

  const handleStartScan = async () => {
    setIsStartingScan(true);
    setScanState(prev => ({
      ...prev,
      status: 'Running',
      progress: 5,
      currentStep: "Initialisation de l'analyse..."
    }));
    try {
      const res = await fetch('/api/settings/jellyfin/scan/start', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        triggerNotification(data.success ? 'success' : 'error', data.message || "Analyse initiée.");
        await fetchScanStatus();
      }
    } catch (err) {
      triggerNotification('error', "Erreur lors du lancement de l'analyse.");
    } finally {
      setIsStartingScan(false);
    }
  };

  const matchesGenre = (mediaItem: MediaItem, genreFilter: string | null) => {
    if (!genreFilter) return true;
    if (!mediaItem.genres || !Array.isArray(mediaItem.genres)) return false;

    const filterLower = genreFilter.toLowerCase();

    return mediaItem.genres.some(g => {
      const gLower = g.toLowerCase();
      switch (filterLower) {
        case 'action':
          return gLower.includes('action');
        case 'aventure':
          return gLower.includes('aventure') || gLower.includes('adventure');
        case 'animation':
          return gLower.includes('animation');
        case 'comédie':
        case 'comedie':
          return gLower.includes('comédie') || gLower.includes('comedie') || gLower.includes('comedy');
        case 'crime':
          return gLower.includes('crime') || gLower.includes('policier');
        case 'documentaire':
          return gLower.includes('documentaire') || gLower.includes('documentary');
        case 'drame':
          return gLower.includes('drame') || gLower.includes('drama');
        case 'famille':
          return gLower.includes('famille') || gLower.includes('family') || gLower.includes('familial');
        case 'fantastique':
          return gLower.includes('fantastique') || gLower.includes('fantasy');
        case 'horreur':
          return gLower.includes('horreur') || gLower.includes('horror') || gLower.includes('épouvante');
        case 'mystère':
          return gLower.includes('mystère') || gLower.includes('mystere') || gLower.includes('mystery');
        case 'romance':
          return gLower.includes('romance');
        case 'sci-fi':
        case 'scifi':
          return gLower.includes('sci-fi') || gLower.includes('science-fiction') || gLower.includes('science fiction');
        case 'thriller':
          return gLower.includes('thriller');
        case 'guerre':
          return gLower.includes('guerre') || gLower.includes('war');
        case 'histoire':
          return gLower.includes('histoire') || gLower.includes('history');
        case 'musique':
          return gLower.includes('musique') || gLower.includes('music');
        case 'western':
          return gLower.includes('western');
        case 'téléfilm':
        case 'telefilm':
          return gLower.includes('téléfilm') || gLower.includes('telefilm') || gLower.includes('tv movie');
        case 'enfants':
          return gLower.includes('enfant') || gLower.includes('kids');
        default:
          return gLower.includes(filterLower);
      }
    });
  };

  const [mediaPage, setMediaPage] = useState(1);
  const [hasMoreMedia, setHasMoreMedia] = useState(true);
  const [isLoadingMoreMedia, setIsLoadingMoreMedia] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const discoverAbortControllerRef = useRef<AbortController | null>(null);
  const loadingMoreLockRef = useRef(false);
  const mediaPageRef = useRef(1);
  const loadMoreDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchDiscover = async (tab: string = activeTab, targetPage: number = 1) => {
    if (targetPage === 1) {
      if (discoverAbortControllerRef.current) {
        discoverAbortControllerRef.current.abort();
      }
      discoverAbortControllerRef.current = new AbortController();
      loadingMoreLockRef.current = false;
      mediaPageRef.current = 1;
    }
    const currentController = discoverAbortControllerRef.current;
    const signal = currentController?.signal;

    if (targetPage === 1) {
      setIsMediaLoading(true);
      setMediaPage(1);
      setHasMoreMedia(true);
    }
    try {
      let endpoint = `/api/media/discover?page=${targetPage}&lang=${lang}`;
      const extraParams = `&lang=${lang}&sort=${encodeURIComponent(catalogSort)}${selectedGenre ? `&genre=${encodeURIComponent(selectedGenre)}` : ''}${availableOnly ? '&availableOnly=true' : ''}`;
      if (tab === 'movies') endpoint = `/api/media/movies?page=${targetPage}${extraParams}`;
      else if (tab === 'series') endpoint = `/api/media/series?page=${targetPage}${extraParams}`;
      
      const res = await fetch(endpoint, signal ? { signal } : undefined);
      const data = await res.json();
      
      if (signal?.aborted) return;

      if (data.results) {
        if (targetPage === 1) {
          setTrendingMedia(data.results);
        } else {
          setTrendingMedia(prev => {
            const existing = new Set(prev.map(item => item.id));
            const newItems = data.results.filter((item: MediaItem) => !existing.has(item.id));
            return newItems.length > 0 ? [...prev, ...newItems] : prev;
          });
        }
        // Prefetch upcoming poster images in idle time
        prefetchPosters(data.results.map((item: MediaItem) => item.posterUrl), 12);

        if (
          data.hasMore === false ||
          !data.results.length ||
          targetPage >= (data.totalPages || 50)
        ) {
          setHasMoreMedia(false);
        }
      } else {
        setHasMoreMedia(false);
      }
    } catch (err: any) {
      if (err.name === 'AbortError') {
        return;
      }
      console.error(err);
    } finally {
      loadingMoreLockRef.current = false;
      if (!signal?.aborted) {
        if (targetPage === 1) setIsMediaLoading(false);
        setIsLoadingMoreMedia(false);
      }
    }
  };

  const loadMoreMedia = async () => {
    if (loadingMoreLockRef.current || isLoadingMoreMedia || !hasMoreMedia || isMediaLoading) return;
    loadingMoreLockRef.current = true;
    setIsLoadingMoreMedia(true);
    const nextPage = mediaPageRef.current + 1;
    mediaPageRef.current = nextPage;
    setMediaPage(nextPage);
    await fetchDiscover(activeTab, nextPage);
  };

  // IntersectionObserver for Infinite Scrolling (anticipated trigger + debounce + sync lock)
  useEffect(() => {
    if (!sentinelRef.current || !hasMoreMedia) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && hasMoreMedia && !loadingMoreLockRef.current && !isMediaLoading) {
        if (loadMoreDebounceRef.current) clearTimeout(loadMoreDebounceRef.current);
        loadMoreDebounceRef.current = setTimeout(() => {
          loadMoreMedia();
        }, 120);
      }
    }, { rootMargin: '900px 0px' });

    observer.observe(sentinelRef.current);
    return () => {
      observer.disconnect();
      if (loadMoreDebounceRef.current) {
        clearTimeout(loadMoreDebounceRef.current);
        loadMoreDebounceRef.current = null;
      }
    };
  }, [hasMoreMedia, isLoadingMoreMedia, isMediaLoading, mediaPage, activeTab]);

  // Fetch discover items when active tab, sort, genre, availableOnly, or language changes
  useEffect(() => {
    if (activeTab === 'discover' || activeTab === 'movies' || activeTab === 'series') {
      fetchDiscover(activeTab, 1);
    }
    if (activeTab === 'downloads') {
      fetchDownloads();
    }
  }, [activeTab, catalogSort, selectedGenre, availableOnly, lang]);

  // Scroll to top of window on page/view navigation change (including SearchResultsView)
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
  }, [
    activeTab,
    hasSearched,
    selectedMedia,
    selectedGenreView,
    selectedCategoryOverview,
    selectedPersonId,
    selectedCollectionId
  ]);

  // Initial Boot loader — wait until /api/auth/me validates session (prevents pre-login 401 burst)
  // Heavy admin endpoints (logs, users, downloads, libraries, rootfolders) are deferred until their tab/modal opens
  useEffect(() => {
    if (!sessionChecked || !currentUser) return;
    fetchRequests();
    fetchStats();
    fetchSettings();
    if (!isAdmin && ADMIN_ONLY_TABS.has(activeTab)) {
      setActiveTab('discover');
    }
  }, [sessionChecked, currentUser?.id, currentUser?.role, isAdmin]);

  // Lazy-load admin & settings datasets only when visiting Settings/Users/Logs/Jobs or opening RequestModal
  useEffect(() => {
    if (!sessionChecked || !currentUser) return;
    if (isAdmin && ['settings', 'users', 'logs', 'jobs'].includes(activeTab)) {
      fetchUsers();
      fetchLogs();
      fetchJellyfinLibraries();
      fetchScanStatus();
      fetchRootFolders();
    }
  }, [sessionChecked, currentUser?.id, isAdmin, activeTab]);

  useEffect(() => {
    if (isRequestModalOpen && movieFolders.length === 0 && tvFolders.length === 0) {
      fetchRootFolders();
    }
  }, [isRequestModalOpen]);

  // Refresh requests whenever UI language switches (FR <-> EN) so titles & posters localize immediately
  useEffect(() => {
    if (!sessionChecked || !currentUser) return;
    fetchRequests(lang);
  }, [lang, sessionChecked, currentUser?.id]);

  // Smart polling: pauses when logged out or tab is hidden and only polls endpoints relevant to the active view
  useEffect(() => {
    if (!currentUser) return;
    const runPoll = () => {
      if (document.hidden) return;
      fetchRequests();
      fetchStats();
      if (isAdmin && activeTab === 'downloads') fetchDownloads();
      if (isAdmin && activeTab === 'logs') fetchLogs();
      if (isAdmin && (activeTab === 'settings' || scanState.status === 'Running')) fetchScanStatus();
    };

    const pollInterval = scanState.status === 'Running' ? 1500 : 20000;
    const timer = setInterval(runPoll, pollInterval);
    document.addEventListener('visibilitychange', runPoll);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', runPoll);
    };
  }, [activeTab, scanState.status]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        document.getElementById('global-search-input')?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Show status toasts/notifications
  const triggerNotification = (type: 'success' | 'error', message: string) => {
    setNotification({ type, message });
    setTimeout(() => {
      setNotification(null);
    }, 4000);
  };

  const searchAbortRef = useRef<AbortController | null>(null);

  // Core search execution with AbortController to avoid race conditions
  const executeSearch = async (rawQuery: string) => {
    const query = rawQuery.trim();
    if (!query) return;

    if (searchAbortRef.current) {
      searchAbortRef.current.abort();
    }
    const controller = new AbortController();
    searchAbortRef.current = controller;

    setIsSearching(true);
    setHasSearched(true);
    try {
      const res = await fetch(`/api/media/search?q=${encodeURIComponent(query)}&lang=${lang}`, {
        signal: controller.signal,
      });
      const data = await res.json();
      if (!controller.signal.aborted) {
        setSearchResults(Array.isArray(data.results) ? data.results : []);
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      console.error(err);
      triggerNotification('error', "Une erreur s'est produite lors de la recherche.");
    } finally {
      if (!controller.signal.aborted) {
        setIsSearching(false);
      }
    }
  };

  // Search trigger (Enter key fallback)
  const handleSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!searchQuery.trim()) return;
    await executeSearch(searchQuery);
  };

  // Live debounced search as the user types (no Enter or button click needed)
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      if (searchAbortRef.current) {
        searchAbortRef.current.abort();
        searchAbortRef.current = null;
      }
      setSearchResults([]);
      setHasSearched(false);
      setIsSearching(false);
      return;
    }

    const timer = setTimeout(() => {
      if (selectedMedia) setSelectedMedia(null);
      if (selectedPersonId) setSelectedPersonId(null);
      if (selectedCollectionId) setSelectedCollectionId(null);
      if (selectedGenreView) setSelectedGenreView(null);
      if (selectedCategoryOverview) setSelectedCategoryOverview(null);
      if (activeTab !== 'discover') setActiveTab('discover');
      executeSearch(trimmed);
    }, 300);

    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Clear search results
  const clearSearch = () => {
    if (searchAbortRef.current) {
      searchAbortRef.current.abort();
      searchAbortRef.current = null;
    }
    setSearchQuery('');
    setSearchResults([]);
    setHasSearched(false);
    setIsSearching(false);
  };

  // Initiate Request workflow modal (Opens detailed view)
  const openRequestModal = async (media: MediaItem) => {
    setSelectedMedia(media);
    setIsRequestModalOpen(false);
    
    // Default folder from fetched lists if available
    const defaultFolder = media.type === 'movie' 
      ? (movieFolders[0] || '/media/movies') 
      : (tvFolders[0] || '/media/tv');
    setRequestFolder(defaultFolder);

    try {
      const lookupId = media.tmdbId
        ? String(media.tmdbId)
        : media.id.replace('movie_', '').replace('tv_', '').replace('jellyfin_', '');
      const details = await cachedFetchJson(`/api/media/details?type=${media.type}&id=${lookupId}&title=${encodeURIComponent(media.originalTitle || media.title)}&lang=${lang}`);
      if (details) {

        setSelectedMedia(prev => {
          if (prev && (prev.id === media.id || (prev.tmdbId && String(prev.tmdbId) === String(details.tmdbId)))) {
            const isSimulated = details.isSimulated || details.title === "Média simulé" || details.title === "Simulated Media";

            const normalize = (str: string) => (str || '').toLowerCase().replace(/[\(\[\)\]:.\-\s]/g, '');
            const pNorm = normalize(prev.title || '');
            const dNorm = normalize(details.title || '');
            const pOrig = normalize(prev.originalTitle || '');
            const dOrig = normalize(details.originalTitle || '');
            const sameTmdbId = Boolean(details.tmdbId && (String(details.tmdbId) === String(lookupId) || String(details.tmdbId) === String(prev.tmdbId)));
            const sameOrigTitle = Boolean(pOrig && dOrig && pOrig === dOrig);
            const isTitleMatch = sameTmdbId || sameOrigTitle || !pNorm || !dNorm || pNorm === dNorm || pNorm.includes(dNorm) || dNorm.includes(pNorm);

            if (isSimulated || !isTitleMatch) {
              return {
                ...prev,
                collection: details.collection || prev.collection,
                seasons: (details.seasons && details.seasons.length > 0) ? details.seasons : prev.seasons,
                status: (details.status && details.status !== 'none') ? details.status : prev.status,
                progress: details.progress !== undefined ? details.progress : prev.progress
              };
            }

            // Never let a stale cached details.status downgrade an already-available status
            const resolvedStatus =
              (prev.status === 'available' && details.status !== 'available')
                ? 'available'
                : (details.status && details.status !== 'none' ? details.status : prev.status);

            return {
              ...prev,
              ...details,
              status: resolvedStatus,
              progress: resolvedStatus === 'available' ? 100 : (details.progress !== undefined ? details.progress : prev.progress),
              collection: details.collection || prev.collection,
              title: (details.title && details.title !== "Média simulé" && details.title !== "Média") ? details.title : prev.title,
              overview: (details.overview && !details.overview.includes("Synopsis de média simulé") && details.overview !== "Synopsis non disponible.") ? details.overview : prev.overview,
              posterUrl: details.posterUrl || prev.posterUrl,
              backdropUrl: details.backdropUrl || prev.backdropUrl,
              cast: (details.cast && details.cast.length > 0 && details.cast[0] !== "Acteur Simulé") ? details.cast : prev.cast,
              creator: (details.creator && details.creator !== "Créateur Simulé" && details.creator !== "") ? details.creator : prev.creator,
            };
          }
          return prev;
        });
      }
    } catch (err) {
      console.error("Error fetching media details:", err);
    }
  };

  // Re-fetch currently open media detail when switching UI language (FR <-> EN)
  const prevLangRef = useRef(lang);
  useEffect(() => {
    if (prevLangRef.current !== lang) {
      prevLangRef.current = lang;
      if (selectedMedia) {
        openRequestModal(selectedMedia);
      }
    }
  }, [lang]);

  // Submit media request to server from RequestModal
  const submitRequestFromModal = async (data: {
    selectedSeasons: number[];
    qualityProfile: string;
    rootFolder: string;
    requestAsUserId?: string;
    autoRequestNewSeasons: boolean;
  }) => {
    if (!selectedMedia) return;
    
    if (currentUser && !currentUser.permissions.canRequest) {
      triggerNotification('error', "Action refusée : Votre profil simulé n'a pas la permission de soumettre des demandes.");
      return;
    }
    
    setIsSubmitingRequest(true);
    try {
      const cleanId = selectedMedia.id.replace('movie_', '').replace('tv_', '').replace('jellyfin_', '');
      
      const requestedUserObj = users.find(u => u.id === data.requestAsUserId) || currentUser;
      const requestByVal = requestedUserObj 
        ? { userId: requestedUserObj.id, userName: requestedUserObj.username } 
        : { userId: "guest", userName: "Hadrien (Guest)" };

      const response = await fetch('/api/requests', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          mediaId: selectedMedia.id,
          tmdbId: cleanId,
          title: selectedMedia.title,
          type: selectedMedia.type,
          posterUrl: selectedMedia.posterUrl,
          posterPath: selectedMedia.posterUrl,
          releaseDate: selectedMedia.releaseDate,
          releaseYear: selectedMedia.releaseDate ? selectedMedia.releaseDate.substring(0, 4) : '2024',
          qualityProfile: data.qualityProfile,
          rootFolder: data.rootFolder,
          requestedBy: requestByVal,
          seasons: selectedMedia.type === 'tv' ? (selectedMedia.seasons || [])
            .filter((s: any) => data.selectedSeasons.includes(s.seasonNumber))
            .map((s: any) => {
              const isAlreadyRequested = s.status === 'pending' || s.status === 'approved' || s.status === 'downloading' || s.status === 'available';
              return {
                seasonNumber: s.seasonNumber,
                status: isAlreadyRequested ? s.status : 'pending',
                episodeCount: s.episodeCount
              };
            }) : undefined,
          autoRequestNewSeasons: selectedMedia.type === 'tv' ? data.autoRequestNewSeasons : undefined
        })
      });

      const resData = await response.json();
      if (!response.ok) {
        throw new Error(resData.error || "Échec de l'envoi de la demande.");
      }

      const createdReq = resData.request;
      const createdStatus = createdReq?.status || 'pending';

      triggerNotification('success', createdStatus === 'approved' 
        ? `Demande créée et approuvée automatiquement pour "${selectedMedia.title}" !`
        : `Demande envoyée avec succès pour "${selectedMedia.title}" !`
      );
      
      // Update local state representation immediately
      if (createdReq) {
        setRequests(prev => [createdReq, ...prev.filter(r => r.id !== createdReq.id)]);
        setStats(prev => ({
          ...prev,
          totalRequests: prev.totalRequests + 1,
          pendingRequests: createdStatus === 'pending' ? prev.pendingRequests + 1 : prev.pendingRequests,
          approvedRequests: (createdStatus === 'approved' || createdStatus === 'downloading') ? prev.approvedRequests + 1 : prev.approvedRequests
        }));
      }

      setSelectedMedia(prev => prev ? { ...prev, status: createdStatus as any } : null);
      setIsRequestModalOpen(false);

      setTrendingMedia(prev => prev.map(item => {
        if (item.id === selectedMedia.id) {
          return { ...item, status: createdStatus as any };
        }
        return item;
      }));

      fetchDiscover();
      fetchRequests();
      fetchStats();
      fetchLogs();
      
      // If we made a search, update status inside the search list too
      setSearchResults(prev => prev.map(item => {
        if (item.id === selectedMedia.id) {
          return { ...item, status: createdStatus as any };
        }
        return item;
      }));
    } catch (err: any) {
      console.error(err);
      triggerNotification('error', err.message || "Erreur lors de l'envoi de la demande.");
    } finally {
      setIsSubmitingRequest(false);
    }
  };

  const selectAllMissingSeasons = () => {
    if (selectedMedia && selectedMedia.seasons) {
      // Find seasons that are not available, pending, approved, or downloading
      const missing = selectedMedia.seasons
        .filter((s: any) => s.status !== 'available' && s.status !== 'pending' && s.status !== 'approved' && s.status !== 'downloading')
        .map((s: any) => s.seasonNumber);
      
      // Also preserve the already pre-checked (disabled) ones in the selection
      const prechecked = selectedMedia.seasons
        .filter((s: any) => s.status === 'available' || s.status === 'pending' || s.status === 'approved' || s.status === 'downloading')
        .map((s: any) => s.seasonNumber);
      
      setSelectedSeasons([...prechecked, ...missing].sort());
    }
  };

  // Admin triggers: Approve Request
  const handleApprove = async (id: string) => {
    if (currentUser && !currentUser.permissions.canApprove) {
      triggerNotification('error', "Action refusée : Votre profil simulé n'a pas la permission d'approuver des demandes.");
      return;
    }
    // Optimistically update request status in UI
    setRequests(prev => prev.map(r => r.id === id ? { ...r, status: 'approved' as const } : r));
    try {
      const res = await fetch(`/api/requests/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'approved' })
      });
      if (res.ok) {
        triggerNotification('success', "Demande approuvée. Les agents Radarr/Sonarr s'activent !");
        fetchRequests();
        fetchStats();
        fetchLogs();
        fetchDiscover();
      } else {
        fetchRequests();
      }
    } catch (err) {
      console.error(err);
      fetchRequests();
    }
  };

  // Admin triggers: Update Status per season for TV shows
  const handleUpdateSeasonStatus = async (reqId: string, seasonNumber: number, newStatus: 'approved' | 'declined' | 'pending') => {
    if (currentUser && !currentUser.permissions.canApprove) {
      triggerNotification('error', "Action refusée : Votre profil simulé n'a pas la permission de modifier les demandes.");
      return;
    }
    const req = requests.find(r => r.id === reqId);
    if (!req) return;

    const currentSeasons = req.seasons || req.seasonsSelected?.map((sNum: number) => ({
      seasonNumber: sNum,
      status: req.status,
      episodeCount: 0
    })) || [];

    const updatedSeasons = currentSeasons.map((s: any) => {
      if (s.seasonNumber === seasonNumber) {
        return { ...s, status: newStatus };
      }
      return s;
    });

    // Optimistically update season status
    setRequests(prev => prev.map(r => {
      if (r.id === reqId) {
        return { ...r, seasons: updatedSeasons };
      }
      return r;
    }));

    try {
      const res = await fetch(`/api/requests/${reqId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seasons: updatedSeasons })
      });
      if (res.ok) {
        triggerNotification('success', `Saison ${seasonNumber} mise à jour en "${newStatus === 'approved' ? 'Approuvée' : newStatus === 'declined' ? 'Refusée' : 'En attente'}" !`);
        fetchRequests();
        fetchStats();
        fetchLogs();
        fetchDiscover();
      } else {
        const errData = await res.json();
        triggerNotification('error', errData.error || "Une erreur s'est produite.");
        fetchRequests();
      }
    } catch (err) {
      console.error(err);
      triggerNotification('error', "Erreur lors de la mise à jour de la saison.");
      fetchRequests();
    }
  };

  // Admin triggers: Refuser/Supprimer Request
  const handleDelete = async (id: string) => {
    if (currentUser && !currentUser.permissions.canReject) {
      triggerNotification('error', "Action refusée : Votre profil simulé n'a pas la permission de rejeter/supprimer des demandes.");
      return;
    }
    if (!requireTwoClickConfirm(`del_req_${id}`, "Cliquez à nouveau sous 5 s pour confirmer la suppression de la demande.")) return;

    setRequests(prev => prev.filter(r => r.id !== id));

    try {
      const res = await fetch(`/api/requests/${id}`, {
        method: 'DELETE'
      });
      if (res.ok) {
        triggerNotification('success', "Demande rejetée et supprimée de la file.");
        fetchRequests();
        fetchStats();
        fetchLogs();
        fetchDiscover();
      } else {
        fetchRequests();
      }
    } catch (err) {
      console.error(err);
      fetchRequests();
    }
  };

  // Sync request with Sonarr / Radarr directly
  const handleSyncRequest = async (id: string) => {
    setSyncingId(id);
    // Optimistically mark as approved
    setRequests(prev => prev.map(r => r.id === id ? { ...r, status: 'approved' as const } : r));

    try {
      const res = await fetch(`/api/requests/${id}/sync`, { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.success) {
        triggerNotification('success', data.message || "Synchronisation transmise avec succès à l'agent !");
        fetchRequests();
        fetchStats();
        fetchLogs();
      } else {
        triggerNotification('error', data.error || data.message || "Échec de la transmission à Sonarr/Radarr.");
        fetchRequests();
        fetchLogs();
      }
    } catch (err: any) {
      triggerNotification('error', "Erreur réseau lors de la synchronisation.");
      fetchRequests();
    } finally {
      setSyncingId(null);
    }
  };

  // Save modified Settings
  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings)
      });
      if (res.ok) {
        triggerNotification('success', "Paramètres d'automatisation mis à jour.");
        fetchSettings();
        fetchLogs();
      }
    } catch (err) {
      triggerNotification('error', "Une erreur est survenue lors de l'enregistrement.");
    }
  };

  // Test active integration configurations
  const handleTestConnection = async (service: 'Radarr' | 'Sonarr' | 'Jellyfin' | 'qBittorrent') => {
    setTestStatus(prev => ({ ...prev, [service]: 'testing' }));
    try {
      const res = await fetch('/api/test-connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ service })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setTestStatus(prev => ({ ...prev, [service]: 'success' }));
        triggerNotification('success', data.message);
        fetchLogs();
      } else {
        setTestStatus(prev => ({ ...prev, [service]: 'error' }));
        triggerNotification('error', data.error || `Échec du test de connexion vers ${service}.`);
        fetchLogs();
      }
    } catch (err) {
      setTestStatus(prev => ({ ...prev, [service]: 'error' }));
      triggerNotification('error', "Erreur réseau lors de la communication.");
    } finally {
      setTimeout(() => {
        setTestStatus(prev => ({ ...prev, [service]: null }));
      }, 4000);
    }
  };

  // Helpers to get badges for requested media
  const getStatusBadge = (status?: string, progress?: number) => {
    switch (status) {
      case 'pending':
        return (
          <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-amber-500/15 text-amber-500 border border-amber-500/35 flex items-center gap-1">
            <Clock size={12} /> En attente
          </span>
        );
      case 'requested':
      case 'approved':
        return (
          <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-zinc-800/80 text-zinc-300 border border-zinc-700 flex items-center gap-1">
            <Check size={12} /> Demandé
          </span>
        );
      case 'error':
        return (
          <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/35 flex items-center gap-1">
            <AlertTriangle size={12} /> Erreur {progress ? `(${progress}%)` : ''}
          </span>
        );
      case 'downloading':
        return (
          <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-blue-500/15 text-blue-400 border border-blue-500/35 flex items-center gap-1 animate-pulse">
            <Loader2 className="animate-spin" size={12} /> Téléchargement
          </span>
        );
      case 'available':
        return (
          <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/35 flex items-center gap-1">
            <CheckCircle size={12} /> Sur Jellyfin
          </span>
        );
      case 'partially_available':
      case 'partially':
        return (
          <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 flex items-center gap-1">
            <CheckCircle size={12} /> Partiellement disponible
          </span>
        );
      case 'declined':
        return (
          <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-rose-500/15 text-rose-500 border border-rose-500/35 flex items-center gap-1">
            <X size={12} /> Refusée
          </span>
        );
      default:
        return null;
    }
  };

  if (!currentUser) {
    return (
      <div className="min-h-screen w-full bg-[#09090b] text-zinc-100 font-sans selection:bg-white/20 selection:text-white flex flex-col items-center justify-center px-4 relative overflow-hidden">
        <button
          type="button"
          onClick={toggleLang}
          className="absolute top-5 right-5 z-20 px-2.5 py-1 rounded-lg bg-[#111113] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-[11px] font-mono font-bold text-zinc-200 transition-colors cursor-pointer"
          title={lang === 'fr' ? 'Switch to English' : 'Passer en français'}
        >
          {lang === 'fr' ? 'FR / EN' : 'EN / FR'}
        </button>
        <div className="w-full max-w-md flex flex-col items-center space-y-6 z-10">
          {/* Brand Header (PreDB FR monochrome style) */}
          <div className="flex flex-col items-center text-center space-y-2">
            <div className="flex items-center gap-3">
              <Hexagon className="text-white fill-white" size={28} />
              <h1 className="text-3xl font-extrabold tracking-tight text-white">Jellyseerr</h1>
            </div>
            <p className="text-[11px] font-mono uppercase tracking-[0.2em] text-zinc-400">
              {t('login.subtitle')}
            </p>
          </div>

          <div className="w-full p-7 bg-[#111113] border border-zinc-800 rounded-xl shadow-2xl space-y-5">
            {loginError && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs text-left">
                {loginError}
              </div>
            )}

            <form onSubmit={handleLoginSubmit} className="space-y-4 text-left">
              <div className="space-y-1.5">
                <label className="text-[10px] uppercase font-bold text-zinc-400 tracking-wider font-mono">{t('login.serverLabel')}</label>
                <input
                  type="url"
                  placeholder="ex: http://192.168.1.10:8096"
                  value={loginUrl}
                  onChange={(e) => setLoginUrl(e.target.value)}
                  className="w-full bg-[#09090b] border border-zinc-800 focus:border-zinc-500 rounded-lg px-3 py-2.5 text-xs text-zinc-100 focus:outline-none transition-all placeholder:text-zinc-600"
                />
                <p className="text-[10px] text-zinc-500">{t('login.serverHint')}</p>
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] uppercase font-bold text-zinc-400 tracking-wider font-mono">{t('login.usernameLabel')}</label>
                <input
                  type="text"
                  required
                  placeholder={t('login.usernamePlaceholder')}
                  value={loginUser}
                  onChange={(e) => setLoginUser(e.target.value)}
                  className="w-full bg-[#09090b] border border-zinc-800 focus:border-zinc-500 rounded-lg px-3 py-2.5 text-xs text-zinc-100 focus:outline-none transition-all placeholder:text-zinc-600"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] uppercase font-bold text-zinc-400 tracking-wider font-mono">{t('login.passwordLabel')}</label>
                <input
                  type="password"
                  placeholder={t('login.passwordPlaceholder')}
                  value={loginPass}
                  onChange={(e) => setLoginPass(e.target.value)}
                  className="w-full bg-[#09090b] border border-zinc-800 focus:border-zinc-500 rounded-lg px-3 py-2.5 text-xs text-zinc-100 focus:outline-none transition-all placeholder:text-zinc-600"
                />
              </div>

              <button
                type="submit"
                disabled={isLoggingIn}
                className="w-full py-2.5 bg-white hover:bg-zinc-200 disabled:bg-zinc-700 text-zinc-950 font-bold text-xs rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1.5 mt-2"
              >
                {isLoggingIn ? (
                  <Loader2 className="animate-spin" size={14} />
                ) : (
                  <Lock size={14} />
                )}
                <span>{isLoggingIn ? t('login.connecting') : t('login.submit')}</span>
              </button>
            </form>

            <div className="text-center text-[10px] text-zinc-500 border-t border-zinc-800/80 pt-4">
              Utilisez vos identifiants Jellyfin locaux pour accéder à votre espace média.
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Handle global header search inputs
  const handleGlobalSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    if (selectedMedia) setSelectedMedia(null);
    setActiveTab('discover');
    handleSearch();
  };

  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100 font-sans selection:bg-white/20 selection:text-white flex flex-col overflow-x-clip">
      
      {/* Dynamic Status Notifications Bar */}
      <AnimatePresence>
        {notification && (
          <motion.div 
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className={`fixed top-4 right-4 z-50 flex items-center gap-2 px-4 py-3 rounded-lg shadow-xl text-sm border font-medium ${
              notification.type === 'success' 
              ? 'bg-emerald-950/80 text-emerald-200 border-emerald-500/30' 
              : 'bg-rose-950/80 text-rose-200 border-rose-500/30'
            }`}
          >
            {notification.type === 'success' ? <CheckCircle size={16} /> : <X size={16} />}
            {notification.message}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Mobile Drawer Sidebar Overlay (above sticky topbar z-40) */}
      <AnimatePresence>
        {mobileSidebarOpen && (
          <div className="lg:hidden fixed inset-0 z-50 flex">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileSidebarOpen(false)}
              className="fixed inset-0 bg-black/80 backdrop-blur-sm"
            />
            
            <motion.div 
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 200 }}
              className="relative flex-1 flex flex-col max-w-xs w-full bg-[#111113] border-r border-zinc-800 p-5 space-y-6"
            >
              {/* Logo / Branding */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <Hexagon className="text-white fill-white shrink-0" size={20} />
                  <div>
                    <h2 className="text-base font-extrabold text-white tracking-tight">Jellyseerr</h2>
                    <p className="text-[9px] text-zinc-500 font-mono uppercase tracking-widest">Media Gateway</p>
                  </div>
                </div>
                <button onClick={() => setMobileSidebarOpen(false)} className="text-gray-400 hover:text-white">
                  <X size={18} />
                </button>
              </div>

              {/* Navigation list */}
              <nav className="flex-1 space-y-1">
                <button
                  onClick={() => handleTabSelect('discover')}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-semibold transition-all ${
                    activeTab === 'discover' && !selectedMedia ? 'bg-zinc-800 text-zinc-300 border border-zinc-700' : 'text-gray-400 hover:text-white'
                  }`}
                >
                  <Sparkles size={16} />
                  {t('nav.discover')}
                </button>
                <button
                  onClick={() => handleTabSelect('movies')}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-semibold transition-all ${
                    activeTab === 'movies' && !selectedMedia ? 'bg-zinc-800 text-zinc-300 border border-zinc-700' : 'text-gray-400 hover:text-white'
                  }`}
                >
                  <Film size={16} />
                  {t('nav.movies')}
                </button>
                <button
                  onClick={() => handleTabSelect('series')}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-semibold transition-all ${
                    activeTab === 'series' && !selectedMedia ? 'bg-zinc-800 text-zinc-300 border border-zinc-700' : 'text-gray-400 hover:text-white'
                  }`}
                >
                  <Tv size={16} />
                  {t('nav.series')}
                </button>
                <button
                  onClick={() => handleTabSelect('requests')}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-semibold transition-all ${
                    activeTab === 'requests' && !selectedMedia ? 'bg-zinc-800 text-zinc-300 border border-zinc-700' : 'text-gray-400 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <ListRestart size={16} />
                    {t('nav.requests')}
                  </span>
                  {stats.pendingRequests > 0 ? (
                    <span className="h-4 px-1.5 rounded-full bg-amber-500 text-[9px] font-bold text-slate-950 flex items-center justify-center font-mono" title={`${stats.pendingRequests} ${t('status.pending').toLowerCase()}`}>
                      {stats.pendingRequests}
                    </span>
                  ) : (stats.approvedRequests > 0 || requests.filter(r => r.status !== 'available').length > 0) ? (
                    <span className="h-4 px-1.5 rounded-full bg-zinc-200 text-[9px] font-bold text-zinc-950 flex items-center justify-center font-mono">
                      {stats.approvedRequests || requests.filter(r => r.status !== 'available').length}
                    </span>
                  ) : requests.length > 0 ? (
                    <span className="h-4 px-1.5 rounded-full bg-zinc-800 text-[9px] font-bold text-gray-400 flex items-center justify-center font-mono">
                      {requests.length}
                    </span>
                  ) : null}
                </button>
                {isAdmin && (
                  <>
                    <button
                      onClick={() => handleTabSelect('downloads')}
                      className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-semibold transition-all ${
                        activeTab === 'downloads' && !selectedMedia ? 'bg-zinc-800 text-zinc-300 border border-zinc-700' : 'text-gray-400 hover:text-white'
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <Download size={16} />
                        {t('nav.downloads')}
                      </span>
                      {downloads.length > 0 && (
                        <span className="h-4 px-1.5 rounded-full bg-white text-[9px] font-bold text-zinc-950 flex items-center justify-center font-mono">
                          {downloads.length}
                        </span>
                      )}
                    </button>
                    <button
                      onClick={() => handleTabSelect('settings')}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-semibold transition-all ${
                        ['settings', 'users', 'jobs', 'logs'].includes(activeTab) && !selectedMedia ? 'bg-zinc-800 text-zinc-300 border border-zinc-700' : 'text-gray-400 hover:text-white'
                      }`}
                    >
                      <Settings size={16} />
                      {t('nav.settings')}
                    </button>
                  </>
                )}
              </nav>

              {/* Bottom user profile, language toggle & logout info */}
              <div className="border-t border-zinc-800/80 pt-4 flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setProfileInitialTab('overview');
                      handleTabSelect('profile');
                      setMobileSidebarOpen(false);
                    }}
                    className="flex items-center gap-2.5 min-w-0 text-left hover:opacity-90 transition-opacity cursor-pointer"
                    title={t('profile.title')}
                  >
                    <div className={`h-8 w-8 rounded-full border flex items-center justify-center font-bold text-sm uppercase shrink-0 ${
                      activeTab === 'profile' ? 'bg-white text-zinc-950 border-white' : 'bg-zinc-800/80 text-zinc-200 border-zinc-700'
                    }`}>
                      {currentUser.username[0]}
                    </div>
                    <div className="text-left min-w-0">
                      <p className="text-xs font-bold text-white leading-tight truncate">{currentUser.username}</p>
                      <span className="text-[9px] uppercase tracking-wider font-mono px-1.5 py-0.2 bg-zinc-800/80 text-zinc-300 rounded">
                        {currentUser.role === 'admin' ? t('nav.admin') : t('nav.member')}
                      </span>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={toggleLang}
                    className="h-8 px-2.5 rounded-lg bg-[#09090b] border border-zinc-800 hover:border-zinc-600 text-[11px] font-mono font-bold text-zinc-200 hover:text-white transition-colors cursor-pointer shrink-0"
                    title={t('nav.switchLanguage')}
                  >
                    {lang.toUpperCase()}
                  </button>
                </div>
                <button onClick={logout} className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-[#111113] border border-zinc-800 hover:bg-rose-950/20 hover:border-rose-900/30 text-rose-400 text-xs font-semibold transition-all">
                  <Unlock size={14} /> {t('nav.logout')}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Main panel layout container (Full Width Top-Nav Layout) */}
      <div className="flex flex-col flex-1 min-h-screen relative w-full">
        {/* Global sticky monochrome Topbar */}
        <header className="sticky top-0 z-40 h-14 flex-shrink-0 bg-[#09090b]/95 backdrop-blur-md border-b border-zinc-800/90 shadow-lg shadow-black/40 px-4 sm:px-6 lg:px-8">
          <div className="max-w-[1600px] mx-auto h-full flex items-center justify-between gap-3">
            {/* Left: Mobile toggle + Brand */}
            <div className="flex items-center gap-3 shrink-0">
              <button
                onClick={() => setMobileSidebarOpen(true)}
                className="lg:hidden p-1.5 rounded-lg bg-[#111113] border border-zinc-800 text-zinc-300 hover:text-white cursor-pointer"
                title="Menu"
              >
                <Layers size={17} />
              </button>
              <button
                onClick={() => handleTabSelect('discover')}
                className="flex items-center gap-2.5 text-left cursor-pointer group"
              >
                <Hexagon className="text-white fill-white group-hover:scale-105 transition-transform" size={20} />
                <span className="text-base font-extrabold tracking-tight text-white">Jellyseerr</span>
              </button>
            </div>

            {/* Center: Desktop horizontal navigation */}
            <nav className="hidden lg:flex items-center gap-0.5 xl:gap-1 min-w-0 overflow-x-auto no-scrollbar">
              {[
                { id: 'discover', label: t('nav.discover'), icon: Sparkles },
                { id: 'movies', label: t('nav.movies'), icon: Film },
                { id: 'series', label: t('nav.series'), icon: Tv },
                {
                  id: 'requests',
                  label: t('nav.requests'),
                  icon: ListRestart,
                  badge: stats.pendingRequests > 0 ? stats.pendingRequests : (requests.length > 0 ? requests.length : 0),
                  badgeHighlight: stats.pendingRequests > 0,
                },
                ...(isAdmin
                  ? [
                      {
                        id: 'downloads',
                        label: t('nav.downloads'),
                        icon: Download,
                        badge: downloads.length,
                        badgeHighlight: downloads.length > 0,
                      },
                      { id: 'settings', label: t('nav.settings'), icon: Settings },
                    ]
                  : []),
              ].map((navItem: any) => {
                const Icon = navItem.icon;
                const isActive = activeTab === navItem.id && !selectedMedia;
                return (
                  <button
                    key={navItem.id}
                    onClick={() => handleTabSelect(navItem.id)}
                    className={`flex items-center gap-1 xl:gap-1.5 px-1.5 xl:px-2.5 py-1.5 rounded-lg text-[11px] xl:text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'bg-white text-zinc-950 shadow-sm'
                        : 'text-zinc-400 hover:text-white hover:bg-zinc-900'
                    }`}
                  >
                    <Icon size={13} className="shrink-0" />
                    <span>{navItem.label}</span>
                    {navItem.badge > 0 && (
                      <span
                        className={`ml-0.5 px-1.5 py-0.2 rounded-full text-[9px] font-mono font-bold ${
                          isActive
                            ? 'bg-zinc-900 text-white'
                            : navItem.badgeHighlight
                            ? 'bg-zinc-200 text-zinc-950'
                            : 'bg-zinc-800 text-zinc-300'
                        }`}
                      >
                        {navItem.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Right: Compact Search + User Profile */}
            <div className="flex items-center gap-2 shrink-0">
              <form onSubmit={handleGlobalSearch} className="w-32 sm:w-36 xl:w-48 relative">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none">
                  {isSearching ? <Loader2 size={13} className="animate-spin text-zinc-300" /> : <Search size={13} />}
                </span>
                <input
                  id="global-search-input"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('nav.searchPlaceholder')}
                  className="w-full bg-[#111113] border border-zinc-800 hover:border-zinc-700 focus:border-zinc-500 rounded-lg pl-8 pr-7 py-1.5 text-xs text-zinc-100 focus:outline-none transition-all placeholder:text-zinc-500"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={clearSearch}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white cursor-pointer"
                    title={t('nav.clearSearch')}
                  >
                    <X size={12} />
                  </button>
                )}
              </form>

              <button
                type="button"
                onClick={toggleLang}
                className="px-2 py-1 rounded-lg bg-[#111113] hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-600 text-[10px] font-mono font-bold text-zinc-300 hover:text-white transition-colors cursor-pointer shrink-0 uppercase"
                title={lang === 'fr' ? 'Switch to English' : 'Passer en français'}
              >
                {lang.toUpperCase()}
              </button>

              <div className="hidden sm:flex items-center gap-2 pl-2 border-l border-zinc-800">
                <button
                  type="button"
                  onClick={() => {
                    setProfileInitialTab('overview');
                    handleTabSelect('profile');
                  }}
                  className={`flex items-center gap-2 px-1.5 py-1 rounded-xl border transition-colors cursor-pointer ${
                    activeTab === 'profile' && !selectedMedia
                      ? 'bg-zinc-800 border-zinc-600 text-white'
                      : 'border-transparent hover:bg-zinc-900 hover:border-zinc-800 text-zinc-300 hover:text-white'
                  }`}
                  title={t('profile.title')}
                >
                  <div className={`h-7 w-7 rounded-full border flex items-center justify-center font-bold text-xs uppercase ${
                    activeTab === 'profile' && !selectedMedia
                      ? 'bg-white text-zinc-950 border-white'
                      : 'bg-zinc-800 border-zinc-700 text-white'
                  }`}>
                    {currentUser.username[0]}
                  </div>
                  <span className="hidden xl:inline text-xs font-medium max-w-[90px] truncate pr-1">
                    {currentUser.username}
                  </span>
                </button>
                <button
                  onClick={logout}
                  title={t('nav.logout')}
                  className="p-1.5 rounded-lg bg-[#111113] hover:bg-zinc-800 border border-zinc-800 text-zinc-400 hover:text-rose-400 transition-all cursor-pointer"
                >
                  <Unlock size={13} />
                </button>
              </div>
            </div>
          </div>
        </header>

        {/* Primary Screen viewport content */}
        <main className="relative z-10 flex-1 max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6 w-full">
          <Suspense fallback={<PageSuspenseSkeleton />}>
          {selectedMedia ? (
            <MediaDetailView
              media={selectedMedia}
              onBack={() => {
                setSelectedMedia(null);
                setIsRequestModalOpen(false);
              }}
              onRequest={() => setIsRequestModalOpen(true)}
              onRequestMedia={(mediaItem) => openRequestModal(mediaItem)}
              settings={settings}
              currentUser={currentUser}
              onSelectMedia={(mediaItem) => openRequestModal(mediaItem)}
              onSearchActor={(actorName) => {
                setSearchQuery(actorName);
                setSelectedMedia(null);
                setActiveTab('discover');
                setTimeout(() => handleSearch(), 100);
              }}
              onSelectPerson={(personId) => {
                setSelectedMedia(null);
                setSelectedCategoryOverview(null);
                setSelectedGenreView(null);
                setSelectedCollectionId(null);
                setSelectedPersonId(personId);
              }}
              onOpenCollection={(colId) => {
                setSelectedMedia(null);
                setSelectedCategoryOverview(null);
                setSelectedGenreView(null);
                setSelectedPersonId(null);
                setSelectedCollectionId(colId);
              }}
              onOpenGenreView={(filterType, filterId, filterName, mediaType) => {
                setSelectedMedia(null);
                setSelectedCategoryOverview(null);
                setSelectedPersonId(null);
                setSelectedCollectionId(null);
                setSelectedGenreView({ filterType, filterId, filterName, mediaType });
              }}
              requests={requests}
            />
          ) : selectedCategoryOverview ? (
            <CategoryOverviewView
              initialTab={selectedCategoryOverview}
              onBack={() => setSelectedCategoryOverview(null)}
              onSelectGenre={(filterType, filterId, filterName, mediaType) => {
                setSelectedCategoryOverview(null);
                setSelectedGenreView({ filterType, filterId, filterName, mediaType });
              }}
            />
          ) : selectedGenreView ? (
            <GenreView
              filterType={selectedGenreView.filterType}
              filterId={selectedGenreView.filterId}
              filterName={selectedGenreView.filterName}
              mediaType={selectedGenreView.mediaType}
              onBack={() => setSelectedGenreView(null)}
              onSelectMedia={(mediaItem) => openRequestModal(mediaItem)}
              requests={requests}
            />
          ) : selectedPersonId ? (
            <PersonDetails
              personId={selectedPersonId}
              onBack={() => setSelectedPersonId(null)}
              onSelectMedia={(mediaItem) => {
                setSelectedPersonId(null);
                openRequestModal(mediaItem);
              }}
            />
          ) : selectedCollectionId ? (
            <CollectionView
              collectionId={selectedCollectionId}
              onBack={() => setSelectedCollectionId(null)}
              onSelectMedia={(mediaItem) => {
                setSelectedCollectionId(null);
                openRequestModal(mediaItem);
              }}
              onRequestSubmitted={fetchRequests}
              movieFolders={movieFolders}
              users={users}
              currentUser={currentUser}
              triggerNotification={triggerNotification}
            />
          ) : hasSearched ? (
            <SearchResultsView
              searchQuery={searchQuery}
              setSearchQuery={setSearchQuery}
              searchResults={searchResults}
              isSearching={isSearching}
              onClearSearch={clearSearch}
              onSelectMedia={(mediaItem) => {
                openRequestModal(mediaItem);
              }}
              requests={requests}
              handleSearch={handleSearch}
            />
          ) : (
            <>
              {activeTab === 'discover' && (
            <DiscoverView
              trendingMedia={trendingMedia}
              requests={requests}
              isMediaLoading={isMediaLoading}
              selectedGenre={selectedGenre}
              setSelectedGenre={setSelectedGenre}
              matchesGenre={matchesGenre}
              openRequestModal={openRequestModal}
              onOpenManageModal={isAdmin ? handleOpenManageModal : undefined}
              searchQuery={searchQuery}
              setSearchQuery={setSearchQuery}
              handleSearch={handleSearch}
              searchResults={searchResults}
              hasSearched={hasSearched}
              isSearching={isSearching}
              clearSearch={clearSearch}
              currentUser={currentUser}
              onOpenGenreView={(filterType, filterId, filterName, mediaType) => {
                setSelectedGenreView({ filterType, filterId, filterName, mediaType });
              }}
              onOpenCategoryOverview={(tab) => {
                setSelectedCategoryOverview(tab);
              }}
              onNavigateToRequests={() => handleTabSelect('requests')}
              onNavigateToWatchlist={() => {
                setProfileInitialTab('watchlist');
                handleTabSelect('profile');
              }}
            />
          )}

          {(activeTab === 'movies' || activeTab === 'series') && (
            <div className="space-y-8">
            
            {/* Search Frame Section */}
            <div className="bg-[#111113] border border-zinc-800 p-6 rounded-2xl shadow-xl flex flex-col md:flex-row items-center justify-between gap-6">
              <div className="space-y-1.5 text-left w-full md:max-w-md">
                <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest font-mono">{t('catalog.badge')}</span>
                <h2 className="text-xl font-bold text-white tracking-tight">{t('catalog.headline')}</h2>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  {t('catalog.description')}
                </p>
              </div>

              <form onSubmit={handleSearch} className="w-full md:flex-1 min-w-[260px] relative flex items-center mt-2 md:mt-0">
                <div className="relative flex-1">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none">
                    {isSearching ? <Loader2 size={16} className="animate-spin text-zinc-300" /> : <Search size={16} />}
                  </span>
                  <input
                    type="text"
                    placeholder={t('catalog.inputPlaceholder')}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full bg-[#09090b] border border-zinc-800 rounded-xl py-3 pl-10 pr-10 text-sm text-zinc-100 focus:outline-none focus:border-zinc-500 placeholder-zinc-500 transition-all font-sans"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={clearSearch}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white hover:bg-zinc-800 p-1 rounded-md cursor-pointer"
                      title={t('nav.clearSearch')}
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
              </form>
            </div>

            {/* Genre Filter Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#111113]/60 border border-zinc-800 p-3.5 rounded-xl backdrop-blur-sm text-left">
              <div className="flex items-center gap-2">
                <Filter size={14} className="text-zinc-300" />
                <span className="text-xs font-semibold text-gray-300">{t('catalog.filterByGenre')}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {[
                  { label: t('common.all'), value: null, icon: Layers },
                  { label: t('genre.Action'), value: 'Action', icon: Flame },
                  { label: t('genre.Aventure'), value: 'Aventure', icon: Compass },
                  { label: t('genre.Animation'), value: 'Animation', icon: Sparkles },
                  { label: t('genre.Comédie'), value: 'Comédie', icon: Smile },
                  { label: t('genre.Crime'), value: 'Crime', icon: ShieldAlert },
                  { label: t('genre.Documentaire'), value: 'Documentaire', icon: BookOpen },
                  { label: t('genre.Drame'), value: 'Drame', icon: Clapperboard },
                  { label: t('genre.Famille'), value: 'Famille', icon: Users },
                  { label: t('genre.Fantastique'), value: 'Fantastique', icon: Wand2 },
                  { label: t('genre.Guerre'), value: 'Guerre', icon: Swords },
                  ...(activeTab === 'movies' ? [{ label: t('genre.Histoire'), value: 'Histoire', icon: Landmark }] : []),
                  { label: t('genre.Horreur'), value: 'Horreur', icon: Ghost },
                  ...(activeTab === 'movies' ? [{ label: t('genre.Musique'), value: 'Musique', icon: Music }] : []),
                  { label: t('genre.Mystère'), value: 'Mystère', icon: Search },
                  { label: t('genre.Romance'), value: 'Romance', icon: Heart },
                  { label: t('genre.Sci-Fi'), value: 'Sci-Fi', icon: Orbit },
                  { label: t('genre.Thriller'), value: 'Thriller', icon: Zap },
                  { label: t('genre.Western'), value: 'Western', icon: Sun },
                  ...(activeTab === 'movies' ? [{ label: t('genre.Téléfilm'), value: 'Téléfilm', icon: Tv }] : []),
                  ...(activeTab === 'series' ? [{ label: t('genre.Enfants'), value: 'Enfants', icon: Baby }] : [])
                ].map((genre) => {
                  const Icon = genre.icon;
                  const isActive = selectedGenre === genre.value;
                  return (
                    <button
                      key={genre.label}
                      onClick={() => setSelectedGenre(genre.value)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold tracking-wide transition-all cursor-pointer border ${
                        isActive 
                          ? 'bg-zinc-800 text-zinc-300 border-zinc-700 shadow-sm shadow-black/40' 
                          : 'bg-[#111113]/40 text-gray-400 border-gray-850 hover:text-white hover:bg-[#111113]/80 hover:border-zinc-800'
                      }`}
                    >
                      <Icon size={12} className={isActive ? 'text-zinc-300 animate-pulse' : 'text-gray-500'} />
                      <span>{genre.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Seerr Header Bar for Movies & Series pages */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pt-1 pb-3 text-left">
              <h2 className="text-3xl font-extrabold text-white font-sans tracking-tight">
                {activeTab === 'movies' ? t('nav.movies') : t('nav.series')}
              </h2>

              <div className="flex items-center gap-3 self-end sm:self-auto">
                {/* Sort selector dropdown matching Seerr screenshot */}
                <div className="relative">
                  <select
                    value={catalogSort}
                    onChange={(e) => setCatalogSort(e.target.value as 'popular' | 'release_desc' | 'rating_desc' | 'title_asc')}
                    className="appearance-none [-webkit-appearance:none] [-moz-appearance:none] bg-[#111113] border border-zinc-800 text-gray-300 hover:text-white px-3.5 py-2 pr-8 rounded-xl text-xs font-semibold cursor-pointer focus:outline-none focus:border-zinc-400 transition-all shadow-sm"
                  >
                    <option value="popular">{t('catalog.sortPopular')}</option>
                    <option value="release_desc">{t('catalog.sortRelease')}</option>
                    <option value="rating_desc">{t('catalog.sortRating')}</option>
                    <option value="title_asc">{t('catalog.sortTitle')}</option>
                  </select>
                  <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-gray-400">
                    <ChevronRight size={14} className="rotate-90" />
                  </div>
                </div>

                {/* Available-only toggle button */}
                <button
                  type="button"
                  onClick={() => setAvailableOnly(prev => !prev)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 border transition-all cursor-pointer ${
                    availableOnly
                      ? 'bg-emerald-500 text-zinc-950 border-emerald-400 shadow-sm font-bold'
                      : 'bg-[#111113] border-zinc-800 text-gray-300 hover:text-white hover:border-gray-700'
                  }`}
                  title={t('catalog.availableOnlyTitle')}
                >
                  <CheckCircle size={14} />
                  <span>{t('catalog.availableOnly')}</span>
                </button>
              </div>
            </div>

            {/* Genre Filter Bar if active */}
            {selectedGenre && (
              <div className="flex items-center justify-between bg-[#111113] border border-zinc-800 p-3 rounded-xl text-left">
                <span className="text-xs text-gray-300 font-semibold">
                  {t('catalog.activeGenreFilter')} <strong className="text-zinc-300">{selectedGenre ? t(`genre.${selectedGenre}`, { defaultValue: selectedGenre }) : ''}</strong>
                </span>
                <button
                  onClick={() => setSelectedGenre(null)}
                  className="text-xs text-zinc-300 hover:text-white font-semibold underline cursor-pointer"
                >
                  {t('catalog.clearFilter')}
                </button>
              </div>
            )}

            {/* 6-Column Poster Grid matching Seerr UI (always full rows of 6 while more pages exist) */}
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
              {(() => {
                const filtered = trendingMedia.filter(
                  (item) => activeTab === 'discover' || (activeTab === 'movies' ? item.type === 'movie' : item.type === 'tv')
                );
                const visibleItems =
                  hasMoreMedia && filtered.length >= 6
                    ? filtered.slice(0, Math.floor(filtered.length / 6) * 6)
                    : filtered;
                return visibleItems.map((item, idx) => (
                  <div
                    key={item.id}
                    onClick={() => openRequestModal(item)}
                    className="cv-poster-card group cursor-pointer text-left"
                  >
                    <div className="relative aspect-[2/3] w-full bg-[#111113] border border-zinc-800 group-hover:border-zinc-500 rounded-xl overflow-hidden shadow-md transition-colors duration-150">
                      {/* Poster Image with crisp responsive srcset, explicit dimensions & obsidian fallback */}
                      {item.posterUrl ? (
                        <img
                          src={getTmdbPosterSrc(item.posterUrl, 'w342')}
                          srcSet={getTmdbPosterSrcSet(item.posterUrl)}
                          sizes={POSTER_SIZES}
                          width={342}
                          height={513}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          loading={idx < 6 ? 'eager' : 'lazy'}
                          fetchPriority={idx < 6 ? 'high' : 'auto'}
                          decoding="async"
                          onError={(e) => {
                            const target = e.currentTarget;
                            if (target.dataset.fb) return;
                            target.dataset.fb = '1';
                            const safeTitle = (item.title || 'Media').slice(0, 26).replace(/[&<>'"]/g, '');
                            target.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='300' height='450' viewBox='0 0 300 450'><rect width='300' height='450' fill='#111113'/><text x='150' y='225' fill='#71717a' font-family='sans-serif' font-size='16' font-weight='bold' text-anchor='middle'>${safeTitle}</text></svg>`)}`;
                          }}
                          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300 ease-out"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-[#111113] text-zinc-500 p-4 text-center">
                          {item.type === 'movie' ? <Film size={26} /> : <Tv size={26} />}
                          <span className="text-[11px] font-semibold text-zinc-400 line-clamp-2">{item.title}</span>
                        </div>
                      )}

                      {/* Top-Left Type Tag matching Seerr */}
                      <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded text-[9px] uppercase font-mono tracking-wider font-bold shadow-md bg-black/80 backdrop-blur-md text-zinc-100 border border-zinc-700">
                        {item.type === 'movie' ? t('common.movieUpper') : t('common.seriesUpper')}
                      </span>

                      {/* Top-Right Status Badge matching Seerr */}
                      {item.status === 'available' ? (
                        <div className="absolute top-2 right-2 flex items-center justify-center bg-emerald-500 text-slate-950 w-5.5 h-5.5 rounded-full shadow-lg border border-emerald-400/30" title={t('status.available')}>
                          <Check size={12} strokeWidth={3.5} />
                        </div>
                      ) : item.status === 'partially_available' ? (
                        <div className="absolute top-2 right-2 flex items-center justify-center bg-emerald-500/80 text-slate-950 w-5.5 h-5.5 rounded-full shadow-lg border border-emerald-300/50" title={t('status.partially_available')}>
                          <Check size={12} strokeWidth={3.5} />
                        </div>
                      ) : item.status === 'error' ? (
                        <div className="absolute top-2 right-2 flex items-center justify-center bg-amber-500 text-zinc-950 w-5.5 h-5.5 rounded-full shadow-lg border border-amber-300/60" title={t('status.error')}>
                          <AlertTriangle size={11} strokeWidth={3} />
                        </div>
                      ) : item.status === 'downloading' ? (
                        <div className="absolute top-2 right-2 flex items-center justify-center bg-blue-500 text-white w-5.5 h-5.5 rounded-full shadow-lg border border-blue-300/50" title={t('status.downloading')}>
                          <Loader2 size={11} strokeWidth={3} className="animate-spin" />
                        </div>
                      ) : item.status === 'pending' || item.status === 'requested' || item.status === 'approved' ? (
                        <div className="absolute top-2 right-2 flex items-center justify-center bg-zinc-900/95 text-zinc-200 w-5.5 h-5.5 rounded-full shadow-lg border border-zinc-700" title={t('status.requested')}>
                          <Clock size={11} strokeWidth={3} />
                        </div>
                      ) : item.status === 'declined' ? (
                        <div className="absolute top-2 right-2 flex items-center justify-center bg-rose-500 text-white w-5.5 h-5.5 rounded-full shadow-lg border border-rose-400/40" title={t('status.declined')}>
                          <X size={11} strokeWidth={3} />
                        </div>
                      ) : null}

                      {/* Gradient Overlay on Hover */}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex flex-col justify-end p-2.5 text-left">
                        <p className="text-xs font-bold text-white line-clamp-2 leading-tight">{item.title}</p>
                        <div className="flex items-center justify-between text-[10px] text-gray-300 font-mono mt-1">
                          <span>{item.releaseDate ? item.releaseDate.split('-')[0] : ''}</span>
                          <span className="text-amber-400 font-bold">★ {item.rating.toFixed(1)}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                ));
              })()}
              {/* Fixed-aspect Obsidian shimmer skeletons during infinite scroll pagination (0 CLS) */}
              {isLoadingMoreMedia &&
                Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={`skel-more-${idx}`}
                    aria-hidden="true"
                    className="aspect-[2/3] w-full rounded-xl skeleton-shimmer border border-zinc-800/80 relative overflow-hidden"
                  >
                    <div className="absolute top-2 left-2 h-4 w-10 rounded bg-zinc-800/70" />
                    <div className="absolute top-2 right-2 h-5 w-5 rounded-full bg-zinc-800/70" />
                  </div>
                ))}
            </div>

            {/* Infinite Scroll Sentinel & Compact Loading Indicator (fixed height to prevent scroll jitter) */}
            <div className="py-8 min-h-[64px] flex flex-col items-center justify-center gap-3">
              {isLoadingMoreMedia && (
                <div className="inline-flex items-center gap-2 text-xs text-zinc-400 font-mono bg-[#111113] border border-zinc-800 px-3.5 py-1.5 rounded-full">
                  <Loader2 size={13} className="animate-spin text-zinc-300" />
                  <span>{t('common.loading')}</span>
                </div>
              )}
              {!hasMoreMedia && trendingMedia.length > 0 && (
                <div className="text-xs text-gray-500 font-mono bg-[#111113]/40 border border-zinc-800 px-3 py-1.5 rounded-full">
                  Tous les titres ont été chargés (Fin du catalogue).
                </div>
              )}
              {hasMoreMedia && <div ref={sentinelRef} className="h-2 w-full" />}
            </div>

          </div>
        )}

        {/* ---------------- PROFIL UTILISATEUR CONTENT ---------------- */}
        {activeTab === 'profile' && currentUser && (
          <ProfileView
            currentUser={currentUser}
            requests={requests}
            defaultQuality={requestQuality}
            initialSubTab={profileInitialTab}
            onChangeDefaultQuality={setRequestQuality}
            onSelectMedia={(mediaItem) => openRequestModal(mediaItem)}
            onNavigateToRequests={() => handleTabSelect('requests')}
            onLogout={logout}
          />
        )}

        {/* ---------------- DEMANDES CONTENT ---------------- */}
        {activeTab === 'requests' && (
          <RequestsView
            requests={requests}
            stats={stats}
            currentUser={currentUser}
            syncingId={syncingId}
            downloadsCount={downloads.length}
            onApprove={handleApprove}
            onDelete={handleDelete}
            onSync={handleSyncRequest}
            onUpdateSeasonStatus={handleUpdateSeasonStatus}
            onSelectMedia={(mediaItem) => openRequestModal(mediaItem)}
            onNavigateToDownloads={() => handleTabSelect('downloads')}
          />
        )}

        {/* ---------------- TÉLÉCHARGEMENTS CONTENT ---------------- */}
        {activeTab === 'downloads' && (
          <DownloadsView 
            downloads={downloads} 
            qbitInfo={qbitInfo}
            isLoading={isDownloadsLoading} 
            onRefresh={fetchDownloads} 
            onSelectMedia={(mediaItem) => openRequestModal(mediaItem)}
            requestsCount={requests.length}
            onNavigateToRequests={() => handleTabSelect('requests')}
          />
        )}

        {/* ---------------- PARAMÈTRES (AVEC ONGLETS SERVICES, LIBRARIES, STORAGE, CACHE, USERS, JOBS, LOGS) ---------------- */}
        {['settings', 'jobs', 'logs', 'users'].includes(activeTab) && (
          <SettingsView
            settings={settings}
            setSettings={setSettings}
            handleSaveSettings={handleSaveSettings}
            testStatus={testStatus}
            handleTestConnection={handleTestConnection}
            jellyfinLibraries={jellyfinLibraries}
            isSyncingLibs={isSyncingLibs}
            handleSyncLibraries={handleSyncLibraries}
            handleToggleLibrary={handleToggleLibrary}
            scanState={scanState}
            isStartingScan={isStartingScan}
            handleStartScan={handleStartScan}
            initialSubTab={
              activeTab === 'jobs' ? 'jobs' : activeTab === 'logs' ? 'logs' : activeTab === 'users' ? 'users' : 'services'
            }
            usersCount={users.length}
            logsCount={logs.length}
            jobsContent={<JobsView />}
            logsContent={<LogsView logs={logs} onRefresh={fetchLogs} />}
            usersContent={
          <div className="space-y-6 text-left">
            
            {/* Header info card */}
            <div className="bg-[#111113] border border-zinc-800 p-5 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-xl">
              <div className="space-y-1">
                <div className="flex items-center gap-2.5">
                  <h3 className="text-lg font-extrabold text-white tracking-tight flex items-center gap-2">
                    <Users size={18} className="text-zinc-300" /> {t('users.title')}
                  </h3>
                  <span className="text-[10px] font-mono uppercase tracking-widest px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-400">
                    {t('users.badge')}
                  </span>
                </div>
                <p className="text-xs text-zinc-400">
                  {t('users.subtitle')}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => {
                    fetchUsers();
                    triggerNotification('success', t('users.syncedNotice'));
                  }}
                  className="px-3 py-2 bg-[#09090b] hover:bg-zinc-900 text-zinc-200 border border-zinc-800 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-all"
                >
                  <RefreshCw size={13} /> {t('common.sync')}
                </button>
                {currentUser && (currentUser.role === 'admin' || currentUser.permissions.canManageSettings) ? (
                  <button
                    onClick={() => {
                      setUserForm({
                        username: '',
                        email: '',
                        role: 'user',
                        permissions: {
                          canRequest: true,
                          canApprove: false,
                          canReject: false,
                          canManageSettings: false
                        }
                      });
                      setUserModalOpen(true);
                    }}
                    className="px-4 py-2 bg-white hover:bg-zinc-200 text-zinc-950 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all"
                  >
                    <UserPlus size={14} /> {t('users.newUser')}
                  </button>
                ) : (
                  <div className="text-[11px] font-mono font-medium max-w-[240px] px-3 py-1.5 rounded-lg bg-rose-500/5 text-rose-400 border border-rose-500/25 flex items-center gap-1.5">
                    <Lock size={12} /> Modifs bloquées (Non-Admin)
                  </div>
                )}
              </div>
            </div>

            {/* Users list table */}
            <div className="bg-[#111113] border border-zinc-800 rounded-xl overflow-hidden shadow-xl">
              <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between bg-[#09090b]/20">
                <span className="text-xs font-bold uppercase tracking-wider text-zinc-300">{t('users.configuredAccounts')}</span>
                <span className="text-[11px] text-gray-500 font-mono">{t('common.total')}: {users.length}</span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-zinc-800 bg-[#09090b]/40 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      <th className="py-3.5 px-5">{t('users.colUser')}</th>
                      <th className="py-3.5 px-4">{t('users.colRole')}</th>
                      <th className="py-3.5 px-4 text-center">{t('users.colCanRequest')}</th>
                      <th className="py-3.5 px-4 text-center">{t('users.colCanApprove')}</th>
                      <th className="py-3.5 px-4 text-center">{t('users.colCanReject')}</th>
                      <th className="py-3.5 px-4 text-center">{t('users.colSettingsAccess')}</th>
                      <th className="py-3.5 px-5 text-right">{t('users.colActions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-800/50">
                    {users.map((u) => {
                      const canModify = currentUser && (currentUser.role === 'admin' || currentUser.permissions.canManageSettings);
                      const isMainAdmin = u.email === "hley59@gmail.com";

                      // Toggle helper
                      const togglePerm = async (permField: keyof UserPermissions) => {
                        if (!canModify) {
                          triggerNotification('error', "Action refusée : Votre compte n'a pas les droits suffisants.");
                          return;
                        }
                        if (isMainAdmin) {
                          triggerNotification('error', "Action refusée : Les privilèges du Super-Admin sont requis pour tout le système.");
                          return;
                        }

                        const updatedPerms = { ...u.permissions, [permField]: !u.permissions[permField] };
                        try {
                          const res = await fetch(`/api/users/${u.id}`, {
                            method: 'PUT',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ permissions: updatedPerms })
                          });
                          if (res.ok) {
                            triggerNotification('success', "Permissions de l'utilisateur mises à jour.");
                            fetchUsers();
                            fetchLogs();
                          }
                        } catch (err) {
                          console.error(err);
                        }
                      };

                      return (
                        <tr key={u.id} className={`hover:bg-zinc-900/50 transition-all ${currentUser && currentUser.id === u.id ? "bg-zinc-900/60" : ""}`}>
                          <td className="py-4 px-5">
                            <div className="flex items-center gap-3">
                              <div className="h-8 w-8 rounded-full bg-zinc-900 border border-zinc-700 flex items-center justify-center text-xs font-bold text-white font-mono">
                                {u.username[0]?.toUpperCase() || '?'}
                              </div>
                              <div>
                                <span className="text-xs font-bold text-white flex items-center gap-1.5">
                                  {u.username}
                                  {u.email.endsWith("@jellyfin.local") && (
                                    <span className="text-[9px] font-mono font-semibold px-1.5 py-0.5 rounded bg-zinc-900 text-zinc-300 border border-zinc-700 flex items-center gap-1">
                                      Jellyfin
                                    </span>
                                  )}
                                  {currentUser && currentUser.id === u.id && (
                                    <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-white text-zinc-950">{t('users.me')}</span>
                                  )}
                                </span>
                                <p className="text-[10px] text-zinc-500 font-mono">{u.email}</p>
                              </div>
                            </div>
                          </td>
                          <td className="py-4 px-4 text-xs font-medium">
                            {u.role === 'admin' ? (
                              <span className="px-2 py-0.5 rounded text-[9px] font-mono font-bold uppercase tracking-wider bg-white text-zinc-950">{t('nav.admin')}</span>
                            ) : u.role === 'user' ? (
                              <span className="px-2 py-0.5 rounded text-[9px] font-mono font-bold uppercase tracking-wider bg-zinc-900 text-zinc-300 border border-zinc-700">{t('nav.member')}</span>
                            ) : (
                              <span className="px-2 py-0.5 rounded text-[9px] font-mono font-bold uppercase tracking-wider bg-zinc-900 text-zinc-500 border border-zinc-800">Invité</span>
                            )}
                          </td>
                          
                          {/* Perm toggles */}
                          <td className="py-4 px-4 text-center">
                            <button
                              onClick={() => togglePerm('canRequest')}
                              disabled={!canModify || isMainAdmin}
                              className={`mx-auto h-5 w-9 rounded-full transition-all focus:outline-none flex items-center p-0.5 ${(u.permissions.canRequest) ? "bg-emerald-500 justify-end" : "bg-zinc-800 justify-start"} ${(!canModify || isMainAdmin) ? "opacity-40 cursor-not-allowed" : "cursor-pointer"}`}
                            >
                              <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
                            </button>
                          </td>
                          <td className="py-4 px-4 text-center">
                            <button
                              onClick={() => togglePerm('canApprove')}
                              disabled={!canModify || isMainAdmin}
                              className={`mx-auto h-5 w-9 rounded-full transition-all focus:outline-none flex items-center p-0.5 ${(u.permissions.canApprove) ? "bg-emerald-500 justify-end" : "bg-zinc-800 justify-start"} ${(!canModify || isMainAdmin) ? "opacity-40 cursor-not-allowed" : "cursor-pointer"}`}
                            >
                              <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
                            </button>
                          </td>
                          <td className="py-4 px-4 text-center">
                            <button
                              onClick={() => togglePerm('canReject')}
                              disabled={!canModify || isMainAdmin}
                              className={`mx-auto h-5 w-9 rounded-full transition-all focus:outline-none flex items-center p-0.5 ${(u.permissions.canReject) ? "bg-emerald-500 justify-end" : "bg-zinc-800 justify-start"} ${(!canModify || isMainAdmin) ? "opacity-40 cursor-not-allowed" : "cursor-pointer"}`}
                            >
                              <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
                            </button>
                          </td>
                          <td className="py-4 px-4 text-center">
                            <button
                              onClick={() => togglePerm('canManageSettings')}
                              disabled={!canModify || isMainAdmin}
                              className={`mx-auto h-5 w-9 rounded-full transition-all focus:outline-none flex items-center p-0.5 ${(u.permissions.canManageSettings) ? "bg-emerald-500 justify-end" : "bg-zinc-800 justify-start"} ${(!canModify || isMainAdmin) ? "opacity-40 cursor-not-allowed" : "cursor-pointer"}`}
                            >
                              <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
                            </button>
                          </td>

                          <td className="py-4 px-5 text-right">
                            <div className="flex items-center justify-end gap-1.5 text-xs">
                              {canModify && !isMainAdmin ? (
                                <>
                                  <button
                                    onClick={() => {
                                      setUserForm({
                                        id: u.id,
                                        username: u.username,
                                        email: u.email,
                                        role: u.role,
                                        permissions: u.permissions
                                      });
                                      setUserModalOpen(true);
                                    }}
                                    className="px-2 py-1 hover:bg-zinc-800 border border-transparent hover:border-zinc-800 rounded text-slate-300 font-semibold cursor-pointer"
                                  >
                                    {t('users.edit')}
                                  </button>
                                  {currentUser?.id !== u.id && (
                                    <button
                                      onClick={() => handleDeleteUser(u.id, u.email)}
                                      className="px-2 py-1 hover:bg-rose-500/10 text-rose-400 rounded cursor-pointer border border-transparent"
                                      title={t('users.deleteTitle')}
                                    >
                                      {t('users.delete')}
                                    </button>
                                  )}
                                </>
                              ) : (
                                <span className="text-[10px] text-gray-600 italic">{t('users.protected')}</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
            }
          />
        )}
            </>
          )}
          </Suspense>

        </main>
      </div>

      {/* ---------------- USER CREATE/EDIT MODAL ---------------- */}
      <AnimatePresence>
        {userModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            
            {/* Backdrop */}
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setUserModalOpen(false)}
              className="absolute inset-0 bg-black/85 backdrop-blur-sm"
            />

            {/* Card */}
            <motion.div 
              initial={{ scale: 0.95, y: 20, opacity: 0 }}
              animate={{ scale: 1, y: 0, opacity: 1 }}
              exit={{ scale: 0.95, y: 20, opacity: 0 }}
              className="relative w-full max-w-md bg-[#111113] border border-zinc-800 rounded-2xl p-6 shadow-2xl z-10 text-left flex flex-col"
            >
              <button 
                onClick={() => setUserModalOpen(false)}
                className="absolute top-4 right-4 text-gray-500 hover:text-white p-1 rounded-lg hover:bg-zinc-800 transition-all cursor-pointer"
              >
                <X size={18} />
              </button>

              <h3 className="text-sm font-bold uppercase tracking-wider text-zinc-300 flex items-center gap-1.5 mb-5">
                <UserCheck size={16} /> {userForm.id ? "Modifier l'utilisateur" : "Créer un utilisateur"}
              </h3>

              <form onSubmit={handleSaveUser} className="space-y-4">
                {/* Username */}
                <div className="space-y-1.5">
                  <label className="text-[10px] uppercase font-bold text-gray-500 font-mono">Nom d'utilisateur</label>
                  <input
                    type="text"
                    required
                    value={userForm.username}
                    onChange={(e) => setUserForm({ ...userForm, username: e.target.value })}
                    placeholder="Ex: Hadrien, Lucas..."
                    className="w-full bg-[#09090b] border border-zinc-800 rounded-lg px-3 py-2 text-xs text-gray-300 focus:outline-none focus:border-zinc-400 font-medium"
                  />
                </div>

                {/* Email */}
                <div className="space-y-1.5">
                  <label className="text-[10px] uppercase font-bold text-gray-500 font-mono">Adresse Email</label>
                  <input
                    type="email"
                    required
                    value={userForm.email}
                    onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
                    placeholder="Ex: lucas@domaine.local"
                    className="w-full bg-[#09090b] border border-zinc-800 rounded-lg px-3 py-2 text-xs text-gray-300 focus:outline-none focus:border-zinc-400 font-mono"
                  />
                </div>

                {/* Role */}
                <div className="space-y-1.5">
                  <label className="text-[10px] uppercase font-bold text-gray-500 font-mono">Rôle et Permissions de Base</label>
                  <select
                    value={userForm.role}
                    onChange={(e) => {
                      const newRole = e.target.value as UserRole;
                      const newPerms = newRole === 'admin' 
                        ? { canRequest: true, canApprove: true, canReject: true, canManageSettings: true }
                        : { canRequest: true, canApprove: false, canReject: false, canManageSettings: false };
                      setUserForm({ ...userForm, role: newRole, permissions: newPerms });
                    }}
                    className="w-full bg-[#09090b] border border-zinc-800 rounded-lg px-3 py-2 text-xs text-gray-300 focus:outline-none focus:border-zinc-400 cursor-pointer"
                  >
                    <option value="admin">Administrateur (Tous les droits)</option>
                    <option value="user">Membre (Demandes autorisées)</option>
                    <option value="requestor">Invité (Droits limités)</option>
                  </select>
                </div>

                {/* Rights summary */}
                <div className="bg-[#09090b]/45 p-3 rounded-lg border border-gray-900 space-y-2 mt-2">
                  <span className="text-[10px] font-bold text-zinc-300 uppercase tracking-widest font-mono">Droits accordés initialement</span>
                  <div className="grid grid-cols-2 gap-2 text-[11px] text-gray-400 font-sans">
                    <div className="flex items-center gap-1.5">
                      <span className={`h-2.5 w-2.5 rounded-full ${userForm.permissions.canRequest ? "bg-emerald-500" : "bg-red-500"}`} />
                      <span>Peut Demander</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className={`h-2.5 w-2.5 rounded-full ${userForm.permissions.canApprove ? "bg-emerald-500" : "bg-red-500"}`} />
                      <span>Peut Approuver</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className={`h-2.5 w-2.5 rounded-full ${userForm.permissions.canReject ? "bg-emerald-500" : "bg-red-500"}`} />
                      <span>Peut Rejeter</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className={`h-2.5 w-2.5 rounded-full ${userForm.permissions.canManageSettings ? "bg-emerald-500" : "bg-red-500"}`} />
                      <span>Peut Configurer</span>
                    </div>
                  </div>
                </div>

                {/* Modal actions */}
                <div className="flex justify-end pt-4 border-t border-zinc-800/80 gap-3 mt-4">
                  <button
                    type="button"
                    onClick={() => setUserModalOpen(false)}
                    className="px-4 py-2 text-xs font-semibold rounded-xl bg-[#111113] border border-gray-850 text-gray-300 hover:bg-zinc-800 transition-all cursor-pointer"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingUser}
                    className="px-4 py-2 text-xs font-bold rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 transition-all flex items-center gap-1.5 shadow-md shadow-black/40 cursor-pointer"
                  >
                    {isSavingUser && <Loader2 className="animate-spin" size={12} />}
                    <span>{userForm.id ? "Mettre à jour" : "Créer le compte"}</span>
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ---------------- REQUEST MODAL ---------------- */}

      <Suspense fallback={null}>
        <RequestModal
          isOpen={isRequestModalOpen}
          media={selectedMedia}
          onClose={() => setIsRequestModalOpen(false)}
          onSubmit={submitRequestFromModal}
          movieFolders={movieFolders}
          tvFolders={tvFolders}
          users={users}
          currentUser={currentUser}
          isSubmitting={isSubmitingRequest}
          defaultQuality={requestQuality}
        />

        <ManageMediaModal
          isOpen={isManageModalOpen}
          onClose={() => setIsManageModalOpen(false)}
          media={manageMediaItem}
          settings={settings}
          onMediaUpdated={() => {
            fetchRequests();
            if (activeTab === 'discover' || activeTab === 'movies' || activeTab === 'series') {
              fetchDiscover(activeTab, 1);
            }
          }}
        />
      </Suspense>

    </div>
  );
}
