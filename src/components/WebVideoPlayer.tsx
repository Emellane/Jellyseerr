import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useI18n } from '../i18n';
import { getApiErrorMessage } from '../lib/apiError';
import { createPortal } from 'react-dom';
import type Hls from 'hls.js';
import {
  X,
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  Subtitles,
  Settings,
  Loader2,
  AlertCircle,
  RotateCcw,
  RotateCw,
  SkipForward,
  ExternalLink,
  Check,
  Languages,
  Info,
} from 'lucide-react';

export interface WebVideoPlayerProps {
  isOpen: boolean;
  onClose: () => void;
  type: 'movie' | 'tv';
  title: string;
  originalTitle?: string;
  tmdbId?: string;
  jellyfinId?: string;
  seasonNumber?: number;
  episodeNumber?: number;
}

interface AudioTrack {
  index: number;
  language: string;
  title: string;
  codec: string;
  channels: number;
  isDefault: boolean;
}

interface SubtitleTrack {
  index: number;
  language: string;
  title: string;
  codec: string;
  isDefault: boolean;
  vttUrl: string;
}

interface EpisodeSummary {
  id: string;
  seasonNumber: number;
  episodeNumber: number;
  name: string;
}

interface MediaSegment {
  type: string;
  startSeconds: number;
  endSeconds: number;
}

interface PlaybackInfo {
  itemId: string;
  seriesId: string | null;
  mediaSourceId: string;
  playSessionId: string;
  title: string;
  subtitle: string;
  durationSeconds: number;
  resumeSeconds: number;
  videoInfo: {
    codec: string;
    width: number;
    height: number;
    resolution: string;
    bitRate?: number;
    profile?: string;
    videoRange?: string;
    frameRate?: number;
  } | null;
  container?: string;
  sizeBytes?: number;
  bitrate?: number;
  canDirectPlay: boolean;
  directStreamUrl: string;
  hlsBaseUrl: string;
  hlsHevcUrl?: string;
  defaultAudioIndex: number | null;
  audioTracks: AudioTrack[];
  subtitleTracks: SubtitleTrack[];
  episodes: EpisodeSummary[];
  mediaSegments?: MediaSegment[];
  jellyfinWebUrl: string;
}

const QUALITY_OPTIONS = [
  { label: 'Original (Flux direct)', sub: 'Sans perte', bitrate: 0 },
  { label: '1080p HD', sub: '8 Mbps', bitrate: 8000000 },
  { label: '720p HD', sub: '4 Mbps', bitrate: 4000000 },
  { label: '480p SD', sub: '1.5 Mbps', bitrate: 1500000 },
];

// Shift every WebVTT cue timestamp by offsetSeconds (client-side, instant, zero server calls)
function shiftWebVttTimestamps(vtt: string, offsetSeconds: number): string {
  if (!offsetSeconds) return vtt;
  const shiftMs = Math.round(offsetSeconds * 1000);
  const formatMs = (totalMs: number) => {
    const clamped = Math.max(0, totalMs);
    const h = Math.floor(clamped / 3_600_000);
    const m = Math.floor((clamped % 3_600_000) / 60_000);
    const s = Math.floor((clamped % 60_000) / 1000);
    const ms = clamped % 1000;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
  };
  return vtt.replace(
    /(\d{2}):(\d{2}):(\d{2})\.(\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})\.(\d{3})/g,
    (_m, h1, m1, s1, ms1, h2, m2, s2, ms2) => {
      const start = (+h1 * 3600 + +m1 * 60 + +s1) * 1000 + +ms1 + shiftMs;
      const end = (+h2 * 3600 + +m2 * 60 + +s2) * 1000 + +ms2 + shiftMs;
      return `${formatMs(start)} --> ${formatMs(Math.max(start + 100, end))}`;
    }
  );
}

export function WebVideoPlayer({
  isOpen,
  onClose,
  type,
  title,
  originalTitle,
  tmdbId,
  jellyfinId,
  seasonNumber,
  episodeNumber,
}: WebVideoPlayerProps) {
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSeekRef = useRef<number>(0);

  const [playback, setPlayback] = useState<PlaybackInfo | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Target episode override (for Next Episode button inside player)
  const [targetSeason, setTargetSeason] = useState<number | undefined>(seasonNumber);
  const [targetEpisode, setTargetEpisode] = useState<number | undefined>(episodeNumber);

  // Stream settings
  const [selectedAudioIndex, setSelectedAudioIndex] = useState<number | null>(null);
  const [selectedSubtitleIndex, setSelectedSubtitleIndex] = useState<number | null>(null);
  const [subtitleBlobUrl, setSubtitleBlobUrl] = useState<string | null>(null);
  const [subtitleOffsetSec, setSubtitleOffsetSec] = useState<number>(0);
  const [rawSubtitleVtt, setRawSubtitleVtt] = useState<string | null>(null);
  const [hlsBandwidthMbps, setHlsBandwidthMbps] = useState<number | null>(null);
  const [loadingSubtitle, setLoadingSubtitle] = useState(false);

  // Lot 1: Real timestamp-based playback diagnostics (reset per playback session, never estimated)
  const sessionStartRef = useRef<number>(0);
  const firstFrameRenderedRef = useRef<boolean>(false);
  const waitingStartRef = useRef<number | null>(null);
  const seekStartRef = useRef<number | null>(null);
  const firstFragRecordedRef = useRef<boolean>(false);
  const manifestStartRef = useRef<number | null>(null);
  const [diag, setDiag] = useState<{
    apiMs: number | null;
    manifestMs: number | null;
    firstFragMs: number | null;
    ttffMs: number | null;
    rebufferCount: number;
    rebufferTotalMs: number;
    lastSeekMs: number | null;
  }>({
    apiMs: null,
    manifestMs: null,
    firstFragMs: null,
    ttffMs: null,
    rebufferCount: 0,
    rebufferTotalMs: 0,
    lastSeekMs: null,
  });

  // Lot 2: Real MediaCapabilities.decodingInfo() result (supported + smooth + powerEfficient)
  const [mediaCap, setMediaCap] = useState<{
    codecLabel: string;
    supported: boolean;
    smooth: boolean;
    powerEfficient: boolean;
  } | null>(null);
  const userPausedRef = useRef(false);
  const [selectedBitrate, setSelectedBitrate] = useState<number>(0);
  const [useDirectPlay, setUseDirectPlay] = useState<boolean>(false);
  const [hevcFallback, setHevcFallback] = useState<boolean>(false);

  const browserSupportsHevc =
    typeof window !== 'undefined' &&
    ((typeof MediaSource !== 'undefined' &&
      (MediaSource.isTypeSupported('video/mp4; codecs="hvc1.1.6.L120.90"') ||
        MediaSource.isTypeSupported('video/mp4; codecs="hev1.1.6.L120.90"'))) ||
      (typeof document !== 'undefined' &&
        document.createElement('video').canPlayType('application/vnd.apple.mpegurl') !== ''));

  const isUsingHevcDirectStream =
    !useDirectPlay &&
    browserSupportsHevc &&
    !hevcFallback &&
    Boolean(playback?.hlsHevcUrl) &&
    selectedBitrate === 0;

  // Player UI state
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [openMenu, setOpenMenu] = useState<'audio' | 'subtitles' | 'quality' | null>(null);
  const [showResumeBanner, setShowResumeBanner] = useState(false);
  const [nextEpCountdown, setNextEpCountdown] = useState<number | null>(null);
  const [showPlaybackInfo, setShowPlaybackInfo] = useState(false);

  // Next episode lookup (for TV series auto-play)
  const nextEpisode = useMemo(() => {
    if (!playback?.episodes || playback.episodes.length === 0) return null;
    const currentIdx = playback.episodes.findIndex((e) => e.id === playback.itemId);
    if (currentIdx >= 0 && currentIdx + 1 < playback.episodes.length) {
      return playback.episodes[currentIdx + 1];
    }
    return null;
  }, [playback]);

  const playNextEpisode = useCallback(() => {
    if (!nextEpisode) return;
    setNextEpCountdown(null);
    pendingSeekRef.current = 0;
    setCurrentTime(0);
    setBuffered(0);
    setTargetSeason(nextEpisode.seasonNumber);
    setTargetEpisode(nextEpisode.episodeNumber);
  }, [nextEpisode]);

  // Active skippable segment (Intro / Recap / Outro) from Jellyfin MediaSegments or Chapters
  const activeSkipSegment = useMemo(() => {
    const segs = playback?.mediaSegments;
    if (!segs || segs.length === 0) return null;
    return (
      segs.find(
        (s) =>
          currentTime >= s.startSeconds &&
          currentTime < Math.max(s.startSeconds + 1, s.endSeconds - 1)
      ) || null
    );
  }, [playback?.mediaSegments, currentTime]);

  const handleSkipSegment = useCallback(() => {
    if (!activeSkipSegment) return;
    const t = activeSkipSegment.type.toLowerCase();
    if (t === 'outro' && type === 'tv' && nextEpisode) {
      playNextEpisode();
      return;
    }
    if (videoRef.current) {
      videoRef.current.currentTime = activeSkipSegment.endSeconds;
      setCurrentTime(activeSkipSegment.endSeconds);
    }
  }, [activeSkipSegment, type, nextEpisode, playNextEpisode]);

  const skipButtonLabel = useMemo(() => {
    if (!activeSkipSegment) return '';
    const t = activeSkipSegment.type.toLowerCase();
    if (t === 'intro') return "Passer l'intro";
    if (t === 'recap') return 'Passer le résumé';
    if (t === 'outro') return type === 'tv' && nextEpisode ? 'Épisode suivant' : 'Passer le générique';
    return 'Passer';
  }, [activeSkipSegment, type, nextEpisode]);

  // Auto-advance countdown timer when an episode ends
  useEffect(() => {
    if (nextEpCountdown === null) return;
    if (nextEpCountdown <= 0) {
      playNextEpisode();
      return;
    }
    const timer = setTimeout(() => {
      setNextEpCountdown((prev) => (prev !== null ? prev - 1 : null));
    }, 1000);
    return () => clearTimeout(timer);
  }, [nextEpCountdown, playNextEpisode]);

  // Lock background page scroll while fullscreen video player is open
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  // Sync props when opened
  useEffect(() => {
    if (isOpen) {
      setTargetSeason(seasonNumber);
      setTargetEpisode(episodeNumber);
      setOpenMenu(null);
      setError(null);
      setShowResumeBanner(false);
      setHevcFallback(false);
      setNextEpCountdown(null);
      pendingSeekRef.current = 0;
    }
  }, [isOpen, seasonNumber, episodeNumber]);

  // Reset the HEVC fallback on every episode change (including internal next-episode switches)
  useEffect(() => {
    setHevcFallback(false);
  }, [targetSeason, targetEpisode]);

  // Fetch Jellyfin playback metadata (resets per-session diagnostics)
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setLoadingInfo(true);
    setError(null);
    setPlayback(null);
    setMediaCap(null);
    const tOpen = performance.now();
    sessionStartRef.current = tOpen;
    firstFrameRenderedRef.current = false;
    waitingStartRef.current = null;
    seekStartRef.current = null;
    firstFragRecordedRef.current = false;
    manifestStartRef.current = null;
    setDiag({
      apiMs: null,
      manifestMs: null,
      firstFragMs: null,
      ttffMs: null,
      rebufferCount: 0,
      rebufferTotalMs: 0,
      lastSeekMs: null,
    });

    const params = new URLSearchParams();
    params.set('type', type);
    params.set('title', title);
    if (originalTitle && originalTitle !== title) params.set('originalTitle', originalTitle);
    if (tmdbId) params.set('tmdbId', tmdbId);
    if (jellyfinId) params.set('jellyfinId', jellyfinId);
    if (targetSeason !== undefined) params.set('season', String(targetSeason));
    if (targetEpisode !== undefined) params.set('episode', String(targetEpisode));

    fetch(`/api/jellyfin/playback?${params.toString()}`)
      .then(async (res) => {
        const apiMs = Math.round(performance.now() - tOpen);
        const data = await res.json();
        if (!res.ok) throw new Error(getApiErrorMessage(data, 'Impossible de charger la vidéo.'));
        return { data: data as PlaybackInfo, apiMs };
      })
      .then(({ data, apiMs }) => {
        if (cancelled) return;
        setDiag((prev) => ({ ...prev, apiMs }));
        setPlayback(data);
        setSelectedAudioIndex(data.defaultAudioIndex);
        setSelectedSubtitleIndex(null);
        setUseDirectPlay(data.canDirectPlay);
        setDuration(data.durationSeconds || 0);
        if (data.resumeSeconds > 15 && data.resumeSeconds < (data.durationSeconds || 999999) - 30) {
          setShowResumeBanner(true);
        }
      })
      .catch((err: any) => {
        if (!cancelled) setError(err?.message || 'Erreur lors du chargement du flux.');
      })
      .finally(() => {
        if (!cancelled) setLoadingInfo(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, type, title, tmdbId, jellyfinId, targetSeason, targetEpisode]);

  // Lot 2: Evaluate real browser decoding capabilities via navigator.mediaCapabilities.decodingInfo()
  useEffect(() => {
    if (!isOpen || !playback?.videoInfo) {
      setMediaCap(null);
      return;
    }
    const vInfo = playback.videoInfo;
    const codec = String(vInfo.codec || '').toLowerCase();
    const contentType =
      codec === 'hevc' || codec === 'h265'
        ? 'video/mp4; codecs="hvc1.1.6.L120.90"'
        : codec === 'h264'
        ? 'video/mp4; codecs="avc1.640028"'
        : codec === 'vp9'
        ? 'video/webm; codecs="vp09.00.10.08"'
        : codec === 'av1'
        ? 'video/mp4; codecs="av01.0.08M.08"'
        : null;
    if (!contentType || !vInfo.width || !vInfo.height || !navigator?.mediaCapabilities?.decodingInfo) {
      setMediaCap(null);
      return;
    }
    let cancelled = false;
    const config: MediaDecodingConfiguration = {
      type: 'media-source',
      video: {
        contentType,
        width: vInfo.width,
        height: vInfo.height,
        bitrate: vInfo.bitRate || playback.bitrate || 5_000_000,
        framerate: vInfo.frameRate || 24,
      },
    };
    navigator.mediaCapabilities
      .decodingInfo(config)
      .then((res) => {
        if (cancelled || !res) return;
        setMediaCap({
          codecLabel: codec.toUpperCase(),
          supported: Boolean(res.supported),
          smooth: Boolean(res.smooth),
          powerEfficient: Boolean(res.powerEfficient),
        });
      })
      .catch(() => {
        if (!cancelled) setMediaCap(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, playback]);

  // Lot 1: Measure exact Time To First Frame (TTFF) via requestVideoFrameCallback
  useEffect(() => {
    if (!isOpen || !playback || !videoRef.current) return;
    const video = videoRef.current as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
      cancelVideoFrameCallback?: (id: number) => void;
    };
    if (typeof video.requestVideoFrameCallback !== 'function') return;
    let cancelled = false;
    const handle = video.requestVideoFrameCallback(() => {
      if (cancelled || firstFrameRenderedRef.current) return;
      firstFrameRenderedRef.current = true;
      const ttffMs = Math.round(performance.now() - sessionStartRef.current);
      setDiag((prev) => ({ ...prev, ttffMs }));
    });
    return () => {
      cancelled = true;
      if (typeof video.cancelVideoFrameCallback === 'function') {
        video.cancelVideoFrameCallback(handle);
      }
    };
  }, [isOpen, playback]);

  // Attach video stream (Direct Play or HLS)
  useEffect(() => {
    if (!isOpen || !playback || !videoRef.current) return;
    const video = videoRef.current;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    setIsBuffering(true);
    setError(null);

    const applySeekAndPlay = () => {
      if (pendingSeekRef.current > 0 && video) {
        try {
          video.currentTime = pendingSeekRef.current;
        } catch {
          // ignore
        }
        pendingSeekRef.current = 0;
      }
      video.play().catch(() => {
        // autoplay may be blocked until interaction
      });
    };

    if (useDirectPlay) {
      video.src = playback.directStreamUrl;
      video.load();
      video.addEventListener('loadedmetadata', applySeekAndPlay, { once: true });
      return () => {
        video.removeEventListener('loadedmetadata', applySeekAndPlay);
      };
    }

    // Build HLS URL: always prefer lossless HEVC/fMP4 Direct Stream in Original mode (even on 5G/mobile)
    const baseHls = isUsingHevcDirectStream && playback.hlsHevcUrl ? playback.hlsHevcUrl : playback.hlsBaseUrl;
    const effectiveBitrate = selectedBitrate === 0 ? 120000000 : selectedBitrate;
    let hlsUrl = `${baseHls}&VideoBitrate=${effectiveBitrate}&MaxStreamingBitrate=${effectiveBitrate}`;
    if (selectedAudioIndex !== null) {
      hlsUrl += `&AudioStreamIndex=${selectedAudioIndex}`;
    }

    // Lazy-load hls.js only when HLS playback is actually required (keeps Direct Play chunk lean)
    let cancelledHls = false;
    let activeHls: Hls | null = null;
    const activePlaySessionId = playback.playSessionId;

    const initHls = async () => {
      let HlsCtor: typeof Hls;
      try {
        const mod = await import('hls.js');
        HlsCtor = mod.default;
      } catch {
        if (!cancelledHls) setError('Impossible de charger le moteur HLS.');
        return;
      }
      if (cancelledHls) return;

      if (HlsCtor.isSupported()) {
        const hls = new HlsCtor({
          enableWorker: true,
          lowLatencyMode: false,
          capLevelToPlayerSize: false,
          startFragPrefetch: true,
          maxBufferLength: 30,
          maxMaxBufferLength: 60,
          backBufferLength: 30,
          maxBufferHole: 1.5,
          nudgeOffset: 0.2,
          nudgeMaxRetry: 10,
          manifestLoadingTimeOut: 30000,
          levelLoadingTimeOut: 30000,
          fragLoadingTimeOut: 45000,
          fragLoadingMaxRetry: 6,
          startPosition: pendingSeekRef.current > 0 ? pendingSeekRef.current : 0,
        });
        activeHls = hls;
        hlsRef.current = hls;
        manifestStartRef.current = performance.now();
        hls.loadSource(hlsUrl);
        hls.attachMedia(video);

        let nudgedInitialGap = false;
        hls.on(HlsCtor.Events.MANIFEST_PARSED, () => {
          if (manifestStartRef.current !== null) {
            const manifestMs = Math.round(performance.now() - manifestStartRef.current);
            setDiag((prev) => ({ ...prev, manifestMs }));
          }
          pendingSeekRef.current = 0;
          video.play().catch(() => {});
        });

        hls.on(HlsCtor.Events.FRAG_LOADED, (_evt, data) => {
          if (!firstFragRecordedRef.current && sessionStartRef.current > 0) {
            firstFragRecordedRef.current = true;
            const firstFragMs = Math.round(performance.now() - sessionStartRef.current);
            setDiag((prev) => ({ ...prev, firstFragMs }));
          }
          const stats = (data as any)?.frag?.stats;
          const totalBytes = Number(stats?.total || stats?.loaded || 0);
          const durationMs =
            stats?.loading && typeof stats.loading.end === 'number' && typeof stats.loading.start === 'number'
              ? stats.loading.end - stats.loading.start
              : 0;
          if (totalBytes > 0 && durationMs > 0) {
            setHlsBandwidthMbps((totalBytes * 8) / (durationMs / 1000) / 1_000_000);
          }
        });

        hls.on(HlsCtor.Events.FRAG_BUFFERED, () => {
          // Jellyfin -copyts can leave a small initial PTS gap (e.g. 0.04s - 0.5s) causing Chrome to stall at 0:00
          if (!nudgedInitialGap && video.buffered.length > 0) {
            const bufStart = video.buffered.start(0);
            if (video.currentTime < bufStart) {
              nudgedInitialGap = true;
              try {
                video.currentTime = bufStart + 0.05;
              } catch {
                // ignore
              }
            }
          }
          if (video.readyState >= 2) {
            setIsBuffering(false);
            if (!userPausedRef.current && video.paused && !video.ended) {
              video.play().catch(() => {});
            }
          }
        });

        let networkErrorRetries = 0;
        let mediaErrorRetries = 0;
        hls.on(HlsCtor.Events.ERROR, (_event, data) => {
          if (data.fatal) {
            if (data.type === HlsCtor.ErrorTypes.NETWORK_ERROR) {
              networkErrorRetries++;
              const status = data.response?.code;
              if (status === 401 || status === 403 || status === 404 || networkErrorRetries > 3) {
                setError('Impossible de charger le flux HLS (erreur réseau). Essayez une autre qualité ou ouvrez sur Jellyfin.');
                setIsBuffering(false);
                hls.destroy();
                return;
              }
              hls.startLoad();
            } else if (data.type === HlsCtor.ErrorTypes.MEDIA_ERROR) {
              mediaErrorRetries++;
              if (isUsingHevcDirectStream && mediaErrorRetries >= 2) {
                // Auto-fallback from HEVC fMP4 to H.264 TS transcoding if decoder rejects stream (e.g. 10-bit HEVC)
                if (videoRef.current) pendingSeekRef.current = videoRef.current.currentTime;
                setHevcFallback(true);
                hls.destroy();
                return;
              }
              if (mediaErrorRetries > 3) {
                setError('Erreur de décodage du flux HLS. Essayez une autre qualité ou ouvrez sur Jellyfin.');
                setIsBuffering(false);
                hls.destroy();
                return;
              }
              hls.recoverMediaError();
            } else {
              if (isUsingHevcDirectStream) {
                if (videoRef.current) pendingSeekRef.current = videoRef.current.currentTime;
                setHevcFallback(true);
                hls.destroy();
                return;
              }
              setError('Erreur de lecture du flux HLS. Essayez une autre qualité ou ouvrez sur Jellyfin.');
              hls.destroy();
            }
          }
        });
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = hlsUrl;
        video.addEventListener('loadedmetadata', applySeekAndPlay, { once: true });
      } else {
        setError('Votre navigateur ne supporte pas la lecture HLS.');
      }
    };

    void initHls();

    return () => {
      cancelledHls = true;
      setHlsBandwidthMbps(null);
      video.removeEventListener('loadedmetadata', applySeekAndPlay);
      if (activeHls) {
        activeHls.destroy();
        activeHls = null;
      }
      hlsRef.current = null;
      if (activePlaySessionId) {
        fetch(`/api/jellyfin/stop-transcode?playSessionId=${encodeURIComponent(activePlaySessionId)}`, {
          method: 'POST',
        }).catch(() => {});
      }
    };
  }, [isOpen, playback, useDirectPlay, isUsingHevcDirectStream, selectedAudioIndex, selectedBitrate]);

  // Sync WebVTT subtitle track visibility
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const tracks = video.textTracks;
    for (let i = 0; i < tracks.length; i++) {
      const track = tracks[i];
      track.mode =
        selectedSubtitleIndex !== null && track.id === `sub-${selectedSubtitleIndex}`
          ? 'showing'
          : 'hidden';
    }
  }, [selectedSubtitleIndex, playback]);

  // Controls auto-hide on mouse move
  const revealControls = useCallback(() => {
    setShowControls(true);
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => {
      if (isPlaying && !openMenu) {
        setShowControls(false);
      }
    }, 3000);
  }, [isPlaying, openMenu]);

  useEffect(() => {
    if (!isPlaying || openMenu) {
      setShowControls(true);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    }
  }, [isPlaying, openMenu]);

  useEffect(() => {
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, []);

  // Fullscreen listener
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Cleanup on close
  useEffect(() => {
    if (!isOpen && hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
  }, [isOpen]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    setOpenMenu(null);
    if (video.paused) {
      userPausedRef.current = false;
      video.play().catch(() => {});
    } else {
      userPausedRef.current = true;
      video.pause();
    }
  }, []);

  const seekBy = useCallback((delta: number) => {
    const video = videoRef.current;
    if (!video) return;
    const maxDur = video.duration || duration || 0;
    video.currentTime = Math.max(0, Math.min(maxDur, video.currentTime + delta));
    revealControls();
  }, [duration, revealControls]);

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setIsMuted(video.muted);
  }, []);

  const toggleFullscreen = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      el.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.fullscreenElement) {
        onClose();
      } else if (e.key === ' ' || e.key === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seekBy(-10);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        seekBy(10);
      } else if (e.key.toLowerCase() === 'm') {
        toggleMute();
      } else if (e.key.toLowerCase() === 'f') {
        toggleFullscreen();
      } else if (e.key.toLowerCase() === 's' && activeSkipSegment) {
        e.preventDefault();
        handleSkipSegment();
      } else if (e.key.toLowerCase() === 'i') {
        setShowPlaybackInfo((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose, togglePlay, seekBy, toggleMute, toggleFullscreen, activeSkipSegment, handleSkipSegment]);

  // Close any open menu & reset pause state when switching episodes or closing player
  useEffect(() => {
    setOpenMenu(null);
    userPausedRef.current = false;
  }, [isOpen, targetSeason, targetEpisode]);

  const activeSubtitleTrack =
    selectedSubtitleIndex !== null
      ? playback?.subtitleTracks.find((s) => s.index === selectedSubtitleIndex) || null
      : null;

  // Fetch selected subtitle via AbortController and store raw VTT so offset changes apply instantaneously
  useEffect(() => {
    setSubtitleOffsetSec(0);
    if (!isOpen || !activeSubtitleTrack?.vttUrl) {
      setRawSubtitleVtt(null);
      setLoadingSubtitle(false);
      return;
    }

    const controller = new AbortController();
    setLoadingSubtitle(true);

    fetch(activeSubtitleTrack.vttUrl, { signal: controller.signal })
      .then((res) => (res.ok ? res.text() : null))
      .then((vttText) => {
        if (controller.signal.aborted || !vttText) return;
        setRawSubtitleVtt(vttText);
      })
      .catch(() => {
        // aborted or failed
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingSubtitle(false);
      });

    return () => {
      controller.abort();
    };
  }, [isOpen, activeSubtitleTrack?.vttUrl]);

  // Build Blob URL from cached VTT + current sync offset
  useEffect(() => {
    if (!isOpen || !rawSubtitleVtt) {
      setSubtitleBlobUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      return;
    }
    const shifted = shiftWebVttTimestamps(rawSubtitleVtt, subtitleOffsetSec);
    const createdUrl = URL.createObjectURL(new Blob([shifted], { type: 'text/vtt' }));
    setSubtitleBlobUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return createdUrl;
    });
    return () => {
      URL.revokeObjectURL(createdUrl);
    };
  }, [isOpen, rawSubtitleVtt, subtitleOffsetSec]);

  if (!isOpen) return null;

  const formatTime = (sec: number) => {
    if (!isFinite(sec) || sec < 0) return '0:00';
    const s = Math.floor(sec);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
    return `${m}:${String(rem).padStart(2, '0')}`;
  };

  const handleSwitchAudio = (index: number) => {
    if (videoRef.current) pendingSeekRef.current = videoRef.current.currentTime;
    setUseDirectPlay(false); // HLS supports instant audio track switching
    setSelectedAudioIndex(index);
    setOpenMenu(null);
  };

  const handleSwitchQuality = (bitrate: number) => {
    if (videoRef.current) pendingSeekRef.current = videoRef.current.currentTime;
    if (bitrate === 0 && playback?.canDirectPlay) {
      setUseDirectPlay(true);
    } else {
      setUseDirectPlay(false);
    }
    setSelectedBitrate(bitrate);
    setOpenMenu(null);
  };

  const effectiveDuration = duration || videoRef.current?.duration || 0;
  const progressPercent = effectiveDuration > 0 ? Math.min(100, (currentTime / effectiveDuration) * 100) : 0;
  const bufferedPercent = effectiveDuration > 0 ? Math.min(100, (buffered / effectiveDuration) * 100) : 0;

  return createPortal(
    <div
      ref={containerRef}
      onMouseMove={revealControls}
      className="fixed inset-0 z-[100] bg-black flex flex-col justify-between select-none overflow-hidden"
    >
      {/* Video Element */}
      <video
        ref={videoRef}
        onClick={() => {
          if (openMenu) setOpenMenu(null);
          else togglePlay();
        }}
        onDoubleClick={toggleFullscreen}
        onPlay={() => {
          setIsPlaying(true);
          setNextEpCountdown(null);
        }}
        onPause={() => setIsPlaying(false)}
        onEnded={() => {
          setIsPlaying(false);
          setIsBuffering(false);
          if (type === 'tv' && nextEpisode) {
            setShowControls(true);
            setNextEpCountdown(5);
          }
        }}
        onWaiting={() => {
          setIsBuffering(true);
          if (firstFrameRenderedRef.current && waitingStartRef.current === null) {
            waitingStartRef.current = performance.now();
          }
        }}
        onPlaying={() => {
          setIsBuffering(false);
          if (waitingStartRef.current !== null) {
            const delta = Math.round(performance.now() - waitingStartRef.current);
            waitingStartRef.current = null;
            setDiag((prev) => ({
              ...prev,
              rebufferCount: prev.rebufferCount + 1,
              rebufferTotalMs: prev.rebufferTotalMs + delta,
            }));
          }
        }}
        onCanPlay={() => setIsBuffering(false)}
        onSeeking={() => {
          seekStartRef.current = performance.now();
        }}
        onSeeked={() => {
          if (seekStartRef.current !== null) {
            const lastSeekMs = Math.round(performance.now() - seekStartRef.current);
            seekStartRef.current = null;
            setDiag((prev) => ({ ...prev, lastSeekMs }));
          }
        }}
        onCanPlayThrough={() => setIsBuffering(false)}
        onLoadedData={() => setIsBuffering(false)}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          setCurrentTime(v.currentTime);
          if (v.currentTime > 0 && !v.paused) {
            setIsBuffering(false);
          }
          if (v.duration && isFinite(v.duration) && v.duration > 0) {
            setDuration(v.duration);
          }
          if (v.buffered.length > 0) {
            setBuffered(v.buffered.end(v.buffered.length - 1));
          }
        }}
        playsInline
        crossOrigin="anonymous"
        className="w-full h-full object-contain bg-black cursor-pointer"
      >
        {/* Only mount <track> once abortable Blob VTT is loaded so closing player cancels slow MKV extraction cleanly */}
        {activeSubtitleTrack && subtitleBlobUrl && (
          <track
            key={`${activeSubtitleTrack.index}-${subtitleBlobUrl}`}
            id={`sub-${activeSubtitleTrack.index}`}
            kind="subtitles"
            src={subtitleBlobUrl}
            srcLang={activeSubtitleTrack.language.toLowerCase()}
            label={activeSubtitleTrack.title}
            default
          />
        )}
      </video>

      {/* Top Gradient & Header Bar */}
      <div
        className={`absolute top-0 inset-x-0 z-20 bg-gradient-to-b from-black/90 via-black/50 to-transparent px-5 py-4 flex items-center justify-between gap-4 transition-opacity duration-200 ${
          showControls ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={onClose}
            className="p-2 rounded-xl bg-[#111113]/90 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 hover:text-white transition-colors cursor-pointer shrink-0"
            title={t('player.close')}
            aria-label={t('player.close')}
          >
            <X size={18} />
          </button>

          <div className="min-w-0 text-left">
            <h2 className="text-sm sm:text-base font-bold text-white truncate">
              {playback?.title || title}
            </h2>
            {playback?.subtitle && (
              <p className="text-xs text-zinc-400 font-mono truncate">{playback.subtitle}</p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {(() => {
            if (!playback) return null;
            const rangeRaw = String(playback.videoInfo?.videoRange || '').toUpperCase();
            const hdrBadge = rangeRaw.includes('DOVI') || rangeRaw.includes('DOLBY')
              ? 'DV'
              : rangeRaw.includes('HDR10PLUS') || rangeRaw.includes('HDR10+')
              ? 'HDR10+'
              : rangeRaw.includes('HDR')
              ? 'HDR'
              : null;
            const codecUpper = playback.videoInfo?.codec ? playback.videoInfo.codec.toUpperCase() : null;
            const activeAudio = playback.audioTracks.find((a) => a.index === selectedAudioIndex) || playback.audioTracks[0];
            const isAtmos = Boolean(activeAudio && /atmos/i.test(`${activeAudio.title} ${activeAudio.codec}`));
            const modeDotClass = useDirectPlay
              ? 'bg-emerald-400'
              : isUsingHevcDirectStream
              ? 'bg-sky-400'
              : 'bg-amber-400';
            const modeText = useDirectPlay
              ? 'DIRECT PLAY'
              : isUsingHevcDirectStream
              ? 'DIRECT STREAM'
              : 'HLS';
            return (
              <>
                {playback.videoInfo?.resolution && (
                  <span className="px-2 py-0.5 rounded bg-black/75 backdrop-blur-sm border border-white/10 text-[10px] font-mono font-bold text-zinc-100">
                    {playback.videoInfo.resolution}
                  </span>
                )}
                {hdrBadge && (
                  <span className="hidden md:inline-block px-2 py-0.5 rounded bg-amber-500/15 backdrop-blur-sm border border-amber-400/30 text-[10px] font-mono font-bold text-amber-300">
                    {hdrBadge}
                  </span>
                )}
                {codecUpper && (
                  <span className="hidden lg:inline-block px-2 py-0.5 rounded bg-black/75 backdrop-blur-sm border border-white/10 text-[10px] font-mono text-zinc-300">
                    {codecUpper}
                  </span>
                )}
                {isAtmos && (
                  <span className="hidden md:inline-block px-2 py-0.5 rounded bg-sky-500/15 backdrop-blur-sm border border-sky-400/30 text-[10px] font-mono font-bold text-sky-300">
                    ATMOS
                  </span>
                )}
                <span className="hidden sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-black/75 backdrop-blur-sm border border-white/10 text-[10px] font-mono text-zinc-200">
                  <span className={`h-1.5 w-1.5 rounded-full ${modeDotClass}`} />
                  {modeText}
                </span>
              </>
            );
          })()}
          {playback?.jellyfinWebUrl && (
            <a
              href={playback.jellyfinWebUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#111113]/90 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 hover:text-white text-[11px] font-semibold transition-colors no-underline"
              title={t('player.openJellyfin')}
              aria-label={t('player.openJellyfin')}
            >
              <ExternalLink size={12} />
              <span className="hidden sm:inline">Jellyfin</span>
            </a>
          )}
          {playback && (
            <button
              type="button"
              onClick={() => setShowPlaybackInfo((prev) => !prev)}
              className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                showPlaybackInfo
                  ? 'bg-white text-zinc-950 border-white'
                  : 'bg-[#111113]/90 hover:bg-zinc-800 border-zinc-800 text-zinc-300 hover:text-white'
              }`}
              title="Informations de lecture (i)"
              aria-label="Informations de lecture"
            >
              <Info size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Toggleable Jellyfin Playback Info Overlay (shortcut: i) */}
      {showPlaybackInfo && playback && (() => {
        const formatBitrate = (bps?: number) => {
          if (!bps || bps <= 0) return null;
          return bps >= 1_000_000
            ? `${(bps / 1_000_000).toFixed(1)} Mbps`
            : `${Math.round(bps / 1_000)} kbps`;
        };
        const formatSize = (bytes?: number) => {
          if (!bytes || bytes <= 0) return null;
          const gb = bytes / (1024 ** 3);
          return gb >= 1 ? `${gb.toFixed(2)} Go` : `${(bytes / (1024 ** 2)).toFixed(0)} Mo`;
        };
        const activeAudio = playback.audioTracks.find((a) => a.index === selectedAudioIndex) || playback.audioTracks[0];
        const bufferAhead = Math.max(0, Math.round(buffered - currentTime));
        const bufferPct = Math.min(100, Math.round((bufferAhead / 60) * 100));
        const quality = (videoRef.current as (HTMLVideoElement & { getVideoPlaybackQuality?: () => { droppedVideoFrames: number; totalVideoFrames: number } }) | null)?.getVideoPlaybackQuality?.();
        const modeDotClass = useDirectPlay
          ? 'bg-emerald-400'
          : isUsingHevcDirectStream
          ? 'bg-sky-400'
          : 'bg-amber-400';
        const modeLabel = useDirectPlay
          ? 'Direct Play'
          : isUsingHevcDirectStream
          ? 'Direct Stream (HEVC)'
          : selectedBitrate > 0
          ? `HLS Transcode (${(selectedBitrate / 1_000_000).toFixed(1)} Mbps)`
          : 'HLS Transcode';
        return (
          <div className="absolute top-16 right-5 z-30 w-80 sm:w-96 bg-black/85 backdrop-blur-md border border-white/10 rounded-2xl shadow-2xl p-4 text-[11px] font-mono text-zinc-200 space-y-3 text-left">
            <div className="flex items-center justify-between border-b border-white/10 pb-2">
              <span className="inline-flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-zinc-300">
                <span className={`h-2 w-2 rounded-full ${modeDotClass}`} />
                Infos Jellyfin
              </span>
              <button
                type="button"
                onClick={() => setShowPlaybackInfo(false)}
                className="text-zinc-500 hover:text-white cursor-pointer"
                aria-label="Fermer les informations"
              >
                <X size={12} />
              </button>
            </div>

            <div className="space-y-1">
              <p className="text-[9px] uppercase tracking-widest text-zinc-500 font-bold">Flux</p>
              <div className="grid grid-cols-[96px_1fr] gap-y-1 gap-x-2">
                <span className="text-zinc-500">Mode</span>
                <span className="text-white font-semibold">{modeLabel}</span>
                {playback.container && (
                  <>
                    <span className="text-zinc-500">Conteneur</span>
                    <span>{playback.container}</span>
                  </>
                )}
                {(formatSize(playback.sizeBytes) || formatBitrate(playback.bitrate)) && (
                  <>
                    <span className="text-zinc-500">Fichier</span>
                    <span>
                      {[formatSize(playback.sizeBytes), formatBitrate(playback.bitrate)].filter(Boolean).join(' · ')}
                    </span>
                  </>
                )}
              </div>
            </div>

            {playback.videoInfo && (
              <div className="space-y-1 border-t border-white/5 pt-2">
                <p className="text-[9px] uppercase tracking-widest text-zinc-500 font-bold">Vidéo</p>
                <div className="grid grid-cols-[96px_1fr] gap-y-1 gap-x-2">
                  <span className="text-zinc-500">Format</span>
                  <span>
                    {playback.videoInfo.width && playback.videoInfo.height
                      ? `${playback.videoInfo.width}×${playback.videoInfo.height}`
                      : playback.videoInfo.resolution}
                    {playback.videoInfo.codec ? ` · ${playback.videoInfo.codec.toUpperCase()}` : ''}
                    {playback.videoInfo.videoRange ? ` · ${playback.videoInfo.videoRange}` : ''}
                    {playback.videoInfo.frameRate ? ` · ${playback.videoInfo.frameRate} fps` : ''}
                  </span>
                  {formatBitrate(playback.videoInfo.bitRate) && (
                    <>
                      <span className="text-zinc-500">Débit vidéo</span>
                      <span>{formatBitrate(playback.videoInfo.bitRate)}</span>
                    </>
                  )}
                </div>
              </div>
            )}

            <div className="space-y-1 border-t border-white/5 pt-2">
              <p className="text-[9px] uppercase tracking-widest text-zinc-500 font-bold">Audio &amp; sous-titres</p>
              <div className="grid grid-cols-[96px_1fr] gap-y-1 gap-x-2">
                {activeAudio && (
                  <>
                    <span className="text-zinc-500">Audio</span>
                    <span className="truncate">
                      {activeAudio.language}
                      {activeAudio.codec ? ` · ${activeAudio.codec.toUpperCase()}` : ''}
                      {activeAudio.channels ? ` · ${activeAudio.channels} ch` : ''}
                    </span>
                  </>
                )}
                <span className="text-zinc-500">Sous-titres</span>
                <span className="truncate">
                  {activeSubtitleTrack
                    ? `${activeSubtitleTrack.language} (${activeSubtitleTrack.codec.toUpperCase()})${subtitleOffsetSec !== 0 ? ` · ${subtitleOffsetSec > 0 ? '+' : ''}${subtitleOffsetSec.toFixed(1)}s` : ''}`
                    : 'Désactivés'}
                </span>
              </div>
            </div>

            <div className="space-y-1.5 border-t border-white/5 pt-2">
              <p className="text-[9px] uppercase tracking-widest text-zinc-500 font-bold">Réseau &amp; lecture</p>
              <div className="grid grid-cols-[96px_1fr] gap-y-1 gap-x-2 items-center">
                {hlsBandwidthMbps !== null && (
                  <>
                    <span className="text-zinc-500">Débit réseau</span>
                    <span className="text-emerald-300 font-semibold">{hlsBandwidthMbps.toFixed(1)} Mbps</span>
                  </>
                )}
                <span className="text-zinc-500">Buffer</span>
                <div className="flex items-center gap-2">
                  <div className="flex-1 h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                    <div className="h-full bg-white/80 rounded-full transition-all duration-300" style={{ width: `${bufferPct}%` }} />
                  </div>
                  <span className="shrink-0">{bufferAhead}s</span>
                </div>
                {quality && (
                  <>
                    <span className="text-zinc-500">Frames</span>
                    <span>
                      {quality.droppedVideoFrames} perdues / {quality.totalVideoFrames}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="space-y-1 border-t border-white/5 pt-2">
              <p className="text-[9px] uppercase tracking-widest text-zinc-500 font-bold">Diagnostics démarrage</p>
              <div className="grid grid-cols-[96px_1fr] gap-y-1 gap-x-2">
                <span className="text-zinc-500">API /playback</span>
                <span>{diag.apiMs !== null ? `${diag.apiMs} ms` : '—'}</span>
                <span className="text-zinc-500">Manifeste HLS</span>
                <span>{diag.manifestMs !== null ? `${diag.manifestMs} ms` : '—'}</span>
                <span className="text-zinc-500">1er fragment</span>
                <span>{diag.firstFragMs !== null ? `${diag.firstFragMs} ms` : '—'}</span>
                <span className="text-zinc-500">TTFF</span>
                <span className="text-white font-semibold">{diag.ttffMs !== null ? `${diag.ttffMs} ms` : '—'}</span>
                <span className="text-zinc-500">Rebuffering</span>
                <span>{diag.rebufferCount > 0 ? `${diag.rebufferCount}× (${diag.rebufferTotalMs} ms)` : '0×'}</span>
                <span className="text-zinc-500">Dernier seek</span>
                <span>{diag.lastSeekMs !== null ? `${diag.lastSeekMs} ms` : '—'}</span>
                <span className="text-zinc-500">Décodage</span>
                <span>
                  {mediaCap
                    ? `${mediaCap.codecLabel} · ${mediaCap.supported ? 'OK' : 'Non'}${mediaCap.smooth ? ' · Fluide' : ''}${mediaCap.powerEfficient ? ' · Matériel' : ''}`
                    : '—'}
                </span>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Center Loading / Error / Resume Pill */}
      {(loadingInfo || (isBuffering && !error)) && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center pointer-events-none gap-3">
          <div className="p-4 rounded-2xl bg-black/70 border border-zinc-800 backdrop-blur-md flex flex-col items-center gap-2.5">
            <Loader2 size={28} className="animate-spin text-white" />
            <span className="text-xs font-mono text-zinc-300">
              {loadingInfo ? t('player.preparingStream') : t('player.buffering')}
            </span>
          </div>
        </div>
      )}

      {error && (
        <div className="absolute inset-0 z-20 flex items-center justify-center p-6 bg-black/80">
          <div className="max-w-md w-full bg-[#111113] border border-zinc-800 rounded-2xl p-6 text-center space-y-4">
            <AlertCircle size={32} className="mx-auto text-rose-400" />
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-white">{t('player.playbackFailed')}</h3>
              <p className="text-xs text-zinc-400">{error}</p>
            </div>
            <div className="flex items-center justify-center gap-2.5">
              <button
                onClick={onClose}
                className="px-4 py-2 rounded-lg bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 text-zinc-200 text-xs font-semibold cursor-pointer"
              >
                Fermer
              </button>
              {playback?.jellyfinWebUrl && (
                <a
                  href={playback.jellyfinWebUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="px-4 py-2 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-bold no-underline"
                >
                  Ouvrir sur Jellyfin
                </a>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Skip Intro / Recap / Outro Floating Button */}
      {activeSkipSegment && nextEpCountdown === null && !error && (
        <div className="absolute bottom-24 right-6 z-30">
          <button
            type="button"
            onClick={handleSkipSegment}
            className="px-4 py-2.5 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 font-bold text-xs shadow-2xl border border-white/20 flex items-center gap-2 transition-all hover:scale-[1.02] active:scale-[0.98] cursor-pointer"
            title={t('player.skipShortcut')}
            aria-label={t('player.skipShortcut')}
          >
            <SkipForward size={14} />
            <span>{skipButtonLabel}</span>
          </button>
        </div>
      )}

      {/* Auto-Next Episode Countdown Overlay */}
      {nextEpCountdown !== null && nextEpisode && !error && (
        <div className="absolute bottom-24 right-6 z-30 w-80 max-w-[calc(100vw-3rem)] bg-[#111113]/95 border border-zinc-700 rounded-2xl p-4 shadow-2xl backdrop-blur-md space-y-3 text-left">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
                Épisode suivant dans <span className="text-white font-bold">{nextEpCountdown}s</span>
              </p>
              <p className="text-sm font-bold text-white truncate mt-0.5">
                S{String(nextEpisode.seasonNumber).padStart(2, '0')}E{String(nextEpisode.episodeNumber).padStart(2, '0')} · {nextEpisode.name}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setNextEpCountdown(null)}
              className="text-zinc-500 hover:text-white p-1 cursor-pointer shrink-0"
              title={t('player.cancel')}
            aria-label={t('player.cancel')}
            >
              <X size={14} />
            </button>
          </div>
          <div className="h-1 w-full bg-zinc-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-white transition-all duration-1000 ease-linear"
              style={{ width: `${Math.max(0, Math.min(100, ((5 - nextEpCountdown) / 5) * 100))}%` }}
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={playNextEpisode}
              className="flex-1 py-2 px-3 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <SkipForward size={13} />
              <span>Lancer maintenant</span>
            </button>
            <button
              type="button"
              onClick={() => setNextEpCountdown(null)}
              className="py-2 px-3 rounded-xl bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-white font-semibold text-xs transition-colors cursor-pointer"
            >
              Annuler
            </button>
          </div>
        </div>
      )}

      {/* Resume Banner */}
      {showResumeBanner && playback && playback.resumeSeconds > 15 && !error && (
        <div className="absolute bottom-24 left-6 z-30 flex items-center gap-2 bg-[#111113]/95 border border-zinc-700 rounded-xl px-4 py-2.5 shadow-2xl backdrop-blur-md">
          <span className="text-xs text-zinc-300">
            Reprendre à <span className="font-mono font-bold text-white">{formatTime(playback.resumeSeconds)}</span> ?
          </span>
          <button
            onClick={() => {
              if (videoRef.current) videoRef.current.currentTime = playback.resumeSeconds;
              setShowResumeBanner(false);
            }}
            className="px-2.5 py-1 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-bold cursor-pointer"
          >
            Reprendre
          </button>
          <button
            onClick={() => setShowResumeBanner(false)}
            className="text-zinc-500 hover:text-white p-1 cursor-pointer"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Bottom Controls Bar */}
      <div
        className={`absolute bottom-0 inset-x-0 z-20 bg-gradient-to-t from-black/95 via-black/70 to-transparent px-5 pt-10 pb-4 space-y-3 transition-opacity duration-200 ${
          showControls ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Scrubbing Progress Bar */}
        <div className="flex items-center gap-3">
          <span className="text-[11px] font-mono text-zinc-300 tabular-nums w-12 text-right shrink-0">
            {formatTime(currentTime)}
          </span>

          <div
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              if (videoRef.current && effectiveDuration > 0) {
                videoRef.current.currentTime = ratio * effectiveDuration;
              }
            }}
            className="relative flex-1 h-1.5 hover:h-2.5 bg-zinc-800 rounded-full cursor-pointer transition-all group"
          >
            <div
              className="absolute inset-y-0 left-0 bg-zinc-600/80 rounded-full"
              style={{ width: `${bufferedPercent}%` }}
            />
            <div
              className="absolute inset-y-0 left-0 bg-white rounded-full"
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          <span className="text-[11px] font-mono text-zinc-400 tabular-nums w-12 shrink-0">
            {formatTime(effectiveDuration)}
          </span>
        </div>

        {/* Control Buttons Row */}
        <div className="flex items-center justify-between gap-3">
          {/* Left Controls */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              onClick={togglePlay}
              className="p-2 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 transition-colors cursor-pointer"
              title={isPlaying ? 'Pause (Espace)' : 'Lecture (Espace)'}
            >
              {isPlaying ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
            </button>

            <button
              onClick={() => seekBy(-10)}
              className="p-2 rounded-xl bg-[#111113]/80 hover:bg-zinc-800 text-zinc-200 border border-zinc-800 transition-colors cursor-pointer"
              title={t('player.rewind10')}
                  aria-label={t('player.rewind10')}
            >
              <RotateCcw size={15} />
            </button>

            <button
              onClick={() => seekBy(10)}
              className="p-2 rounded-xl bg-[#111113]/80 hover:bg-zinc-800 text-zinc-200 border border-zinc-800 transition-colors cursor-pointer"
              title={t('player.forward10')}
                  aria-label={t('player.forward10')}
            >
              <RotateCw size={15} />
            </button>

            {/* Volume */}
            <div className="hidden sm:flex items-center gap-2 pl-1">
              <button
                onClick={toggleMute}
                className="p-2 rounded-xl bg-[#111113]/80 hover:bg-zinc-800 text-zinc-200 border border-zinc-800 transition-colors cursor-pointer"
                title={t('player.mute')}
                    aria-label={t('player.mute')}
              >
                {isMuted || volume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={isMuted ? 0 : volume}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  setVolume(v);
                  if (videoRef.current) {
                    videoRef.current.volume = v;
                    videoRef.current.muted = v === 0;
                    setIsMuted(v === 0);
                  }
                }}
                className="w-20 accent-white cursor-pointer"
              />
            </div>

            {/* Next Episode button */}
            {nextEpisode && (
              <button
                onClick={() => {
                  pendingSeekRef.current = 0;
                  setTargetSeason(nextEpisode.seasonNumber);
                  setTargetEpisode(nextEpisode.episodeNumber);
                }}
                className="ml-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#111113]/90 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs font-semibold transition-colors cursor-pointer"
                title={`Suivant : S${String(nextEpisode.seasonNumber).padStart(2, '0')}E${String(nextEpisode.episodeNumber).padStart(2, '0')} · ${nextEpisode.name}`}
              >
                <SkipForward size={13} />
                <span className="hidden md:inline">
                  S{String(nextEpisode.seasonNumber).padStart(2, '0')}E{String(nextEpisode.episodeNumber).padStart(2, '0')}
                </span>
              </button>
            )}
          </div>

          {/* Right Controls (Audio, Subtitles, Quality, Fullscreen) */}
          <div className="flex items-center gap-1.5 sm:gap-2 relative">
            {/* Audio Tracks Menu */}
            {playback && playback.audioTracks.length > 0 && (
              <div className="relative">
                <button
                  onClick={() => setOpenMenu(openMenu === 'audio' ? null : 'audio')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                    openMenu === 'audio'
                      ? 'bg-white text-zinc-950 border-white'
                      : 'bg-[#111113]/90 hover:bg-zinc-800 text-zinc-200 border-zinc-800'
                  }`}
                  title={t('player.audioTrack')}
                      aria-label={t('player.audioTrack')}
                >
                  <Languages size={14} />
                  <span className="hidden sm:inline">Audio</span>
                </button>

                {openMenu === 'audio' && (
                  <div className="absolute bottom-12 right-0 w-64 bg-[#111113] border border-zinc-800 rounded-xl shadow-2xl p-1.5 space-y-0.5 z-30 max-h-64 overflow-y-auto">
                    <p className="px-2.5 py-1.5 text-[10px] font-mono uppercase tracking-wider text-zinc-500 font-bold">
                      Piste audio
                    </p>
                    {playback.audioTracks.map((track) => {
                      const active = selectedAudioIndex === track.index;
                      return (
                        <button
                          key={track.index}
                          onClick={() => handleSwitchAudio(track.index)}
                          className={`w-full text-left px-2.5 py-2 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            active ? 'bg-zinc-800 text-white font-bold' : 'text-zinc-300 hover:bg-zinc-900'
                          }`}
                        >
                          <span className="truncate">{track.title}</span>
                          {active && <Check size={13} className="text-emerald-400 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Subtitles Menu */}
            {playback && playback.subtitleTracks.length > 0 && (
              <div className="relative">
                <button
                  onClick={() => setOpenMenu(openMenu === 'subtitles' ? null : 'subtitles')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                    openMenu === 'subtitles' || selectedSubtitleIndex !== null
                      ? 'bg-white text-zinc-950 border-white'
                      : 'bg-[#111113]/90 hover:bg-zinc-800 text-zinc-200 border-zinc-800'
                  }`}
                  title={t('player.subtitles')}
                    aria-label={t('player.subtitles')}
                >
                  {loadingSubtitle ? <Loader2 size={14} className="animate-spin" /> : <Subtitles size={14} />}
                  <span className="hidden sm:inline">Sous-titres</span>
                </button>

                {openMenu === 'subtitles' && (
                  <div className="absolute bottom-12 right-0 w-68 bg-[#111113]/95 backdrop-blur-md border border-white/10 rounded-xl shadow-2xl p-1.5 space-y-0.5 z-30 max-h-72 overflow-y-auto">
                    <p className="px-2.5 py-1.5 text-[10px] font-mono uppercase tracking-wider text-zinc-500 font-bold">
                      Sous-titres
                    </p>
                    <button
                      onClick={() => {
                        setSelectedSubtitleIndex(null);
                        setOpenMenu(null);
                      }}
                      className={`w-full text-left px-2.5 py-2 rounded-lg text-xs flex items-center justify-between gap-2 cursor-pointer ${
                        selectedSubtitleIndex === null ? 'bg-zinc-800 text-white font-bold' : 'text-zinc-300 hover:bg-zinc-900'
                      }`}
                    >
                      <span>Désactivés</span>
                      {selectedSubtitleIndex === null && <Check size={13} className="text-emerald-400" />}
                    </button>
                    {playback.subtitleTracks.map((sub) => {
                      const active = selectedSubtitleIndex === sub.index;
                      return (
                        <button
                          key={sub.index}
                          onClick={() => {
                            setSelectedSubtitleIndex(sub.index);
                            setOpenMenu(null);
                          }}
                          className={`w-full text-left px-2.5 py-2 rounded-lg text-xs flex items-center justify-between gap-2 cursor-pointer ${
                            active ? 'bg-zinc-800 text-white font-bold' : 'text-zinc-300 hover:bg-zinc-900'
                          }`}
                        >
                          <span className="truncate">{sub.title}</span>
                          {active && <Check size={13} className="text-emerald-400 shrink-0" />}
                        </button>
                      );
                    })}
                    {selectedSubtitleIndex !== null && (
                      <div className="mt-1 pt-1.5 border-t border-white/10 px-2 pb-1 space-y-1">
                        <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400">
                          <span>SYNCHRO</span>
                          <span className="text-white font-bold">
                            {subtitleOffsetSec > 0 ? '+' : ''}
                            {subtitleOffsetSec.toFixed(1)}s
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setSubtitleOffsetSec((v) => Number((v - 0.5).toFixed(1)))}
                            className="flex-1 py-1 rounded bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-[10px] font-mono text-zinc-200 cursor-pointer"
                          >
                            −0.5s
                          </button>
                          <button
                            type="button"
                            onClick={() => setSubtitleOffsetSec(0)}
                            className="px-2 py-1 rounded bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-[10px] font-mono text-zinc-400 hover:text-white cursor-pointer"
                          >
                            0s
                          </button>
                          <button
                            type="button"
                            onClick={() => setSubtitleOffsetSec((v) => Number((v + 0.5).toFixed(1)))}
                            className="flex-1 py-1 rounded bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-[10px] font-mono text-zinc-200 cursor-pointer"
                          >
                            +0.5s
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Quality Menu */}
            <div className="relative">
              <button
                onClick={() => setOpenMenu(openMenu === 'quality' ? null : 'quality')}
                className={`p-2 rounded-xl border transition-colors cursor-pointer ${
                  openMenu === 'quality'
                    ? 'bg-white text-zinc-950 border-white'
                    : 'bg-[#111113]/90 hover:bg-zinc-800 text-zinc-200 border-zinc-800'
                }`}
                title={t('player.videoQuality')}
                    aria-label={t('player.videoQuality')}
              >
                <Settings size={15} />
              </button>

              {openMenu === 'quality' && (
                <div className="absolute bottom-12 right-0 w-52 bg-[#111113] border border-zinc-800 rounded-xl shadow-2xl p-1.5 space-y-0.5 z-30">
                  <p className="px-2.5 py-1.5 text-[10px] font-mono uppercase tracking-wider text-zinc-500 font-bold">
                    Qualité
                  </p>
                  {QUALITY_OPTIONS.map((q) => {
                    const active = selectedBitrate === q.bitrate;
                    return (
                      <button
                        key={q.bitrate}
                        onClick={() => handleSwitchQuality(q.bitrate)}
                        className={`w-full text-left px-2.5 py-2 rounded-lg text-xs flex items-center justify-between gap-2 cursor-pointer ${
                          active ? 'bg-zinc-800 text-white font-bold' : 'text-zinc-300 hover:bg-zinc-900'
                        }`}
                      >
                        <div>
                          <span className="block">{q.label}</span>
                          <span className="text-[10px] font-mono text-zinc-500">{q.sub}</span>
                        </div>
                        {active && <Check size={13} className="text-emerald-400 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Fullscreen */}
            <button
              onClick={toggleFullscreen}
              className="p-2 rounded-xl bg-[#111113]/90 hover:bg-zinc-800 text-zinc-200 border border-zinc-800 transition-colors cursor-pointer"
              title={t('player.fullscreen')}
                  aria-label={t('player.fullscreen')}
            >
              {isFullscreen ? <Minimize size={15} /> : <Maximize size={15} />}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
