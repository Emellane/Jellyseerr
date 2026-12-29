import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useI18n } from '../i18n';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap';
import { getApiErrorMessage } from '../lib/apiError';
import {
  X,
  Search,
  RefreshCw,
  Download,
  Loader2,
  AlertCircle,
  Check,
  Sparkles,
  Globe,
  ArrowUpDown,
  CheckCircle2,
  AlertTriangle,
  HardDrive,
  ArrowUp,
} from 'lucide-react';

function formatBytes(bytes: number, decimals = 1): string {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
}

function formatAge(ageHours?: number, publishDateStr?: string): string {
  if (ageHours !== undefined && ageHours !== null) {
    const days = Math.floor(ageHours / 24);
    if (days <= 0) return "Aujourd'hui";
    return `${days} j`;
  }
  if (publishDateStr) {
    try {
      const days = Math.floor((Date.now() - new Date(publishDateStr).getTime()) / (1000 * 60 * 60 * 24));
      if (days <= 0) return "Aujourd'hui";
      return `${days} j`;
    } catch {
      return '—';
    }
  }
  return '—';
}

function getReleaseLanguages(rel: any): string[] {
  const langs: string[] = [];
  if (Array.isArray(rel.languages)) {
    for (const l of rel.languages) {
      if (l?.name && l.name !== 'Unknown') langs.push(l.name);
    }
  }
  const upper = String(rel.title || '').toUpperCase();
  if (upper.includes('TRUEFRENCH') || upper.includes('VFF')) langs.push('VFF');
  else if (upper.includes('VFQ')) langs.push('VFQ');
  if (upper.includes('MULTI')) langs.push('MULTI');
  if (upper.includes('VOSTFR')) langs.push('VOSTFR');
  const unique = Array.from(new Set(langs));
  return unique.length > 0 ? unique.slice(0, 3) : [];
}

interface InteractiveSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  year?: string;
  type: 'movie' | 'tv';
  tmdbId?: number | string;
  mediaId?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  episodeTitle?: string;
  onGrabSuccess?: () => void;
}

type QuickFilter = 'all' | 'valid' | 'positive' | 'french' | 'hd';
type SortField = 'score' | 'seeders' | 'size' | 'age';

export const InteractiveSearchModal: React.FC<InteractiveSearchModalProps> = ({
  isOpen,
  onClose,
  title,
  year,
  type,
  tmdbId,
  mediaId,
  seasonNumber,
  episodeNumber,
  episodeTitle,
  onGrabSuccess,
}) => {
  const { t } = useI18n();
  const [isLoading, setIsLoading] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [releases, setReleases] = useState<any[]>([]);
  const [isCached, setIsCached] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [grabError, setGrabError] = useState<string | null>(null);

  const [filterText, setFilterText] = useState('');
  const [activeFilter, setActiveFilter] = useState<QuickFilter>('all');
  const [protocolFilter, setProtocolFilter] = useState<'all' | 'torrent' | 'usenet'>('all');
  const [sortBy, setSortBy] = useState<SortField>('score');
  const [sortDesc, setSortDesc] = useState(true);
  const dialogRef = useRef<HTMLDivElement>(null);
  const requestIdRef = useRef(0);
  const grabTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useDialogFocusTrap(isOpen, dialogRef);

  const [grabbingGuid, setGrabbingGuid] = useState<string | null>(null);
  const [grabbedGuids, setGrabbedGuids] = useState<Set<string>>(new Set());
  const [selectedRejectionRelease, setSelectedRejectionRelease] = useState<any | null>(null);

  const service = type === 'movie' ? 'radarr' : 'sonarr';

  // Live elapsed timer during indexer search
  useEffect(() => {
    if (!isLoading) {
      setElapsedSec(0);
      return;
    }
    const timer = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [isLoading]);

  // Escape key to close
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedRejectionRelease) setSelectedRejectionRelease(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose, selectedRejectionRelease]);

  const fetchReleases = async (forceRefresh = false) => {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    setError(null);
    setGrabError(null);
    try {
      let url = `/api/releases/search?service=${service}&title=${encodeURIComponent(title)}`;
      if (tmdbId) url += `&tmdbId=${encodeURIComponent(String(tmdbId))}`;
      if (mediaId) url += `&id=${encodeURIComponent(mediaId)}`;
      if (type === 'tv') {
        if (seasonNumber !== undefined) url += `&seasonNumber=${seasonNumber}`;
        if (episodeNumber !== undefined) url += `&episodeNumber=${episodeNumber}`;
      }
      if (forceRefresh) url += '&refresh=1';

      const res = await fetch(url);
      const data = await res.json();
      // Ignore a response that arrived after the modal closed, the media changed
      // or a newer search was started: it belongs to another title/request.
      if (requestId !== requestIdRef.current) return;

      if (res.ok && data.success) {
        setReleases(data.releases || []);
        setIsCached(Boolean(data.cached));
      } else {
        setError(getApiErrorMessage(data, "Impossible d'interroger les indexeurs."));
      }
    } catch {
      if (requestId !== requestIdRef.current) return;
      setError('Erreur réseau lors de la recherche des releases.');
    } finally {
      if (requestId === requestIdRef.current) setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setFilterText('');
      setActiveFilter('all');
      setProtocolFilter('all');
      setSelectedRejectionRelease(null);
      fetchReleases(false);
    }
    return () => {
      // Invalidate any in-flight search when closing, switching media or unmounting.
      requestIdRef.current += 1;
      if (grabTimerRef.current !== null) {
        clearTimeout(grabTimerRef.current);
        grabTimerRef.current = null;
      }
    };
  }, [isOpen, title, seasonNumber, episodeNumber]);

  const hasUsenet = useMemo(
    () => releases.some((r) => String(r.protocol || '').toLowerCase() === 'usenet'),
    [releases]
  );

  const counts = useMemo(() => {
    let valid = 0;
    let positive = 0;
    let french = 0;
    let hd = 0;
    for (const rel of releases) {
      const hasRej = Array.isArray(rel.rejections) && rel.rejections.length > 0;
      if (!hasRej) valid++;
      if ((rel.customFormatScore ?? 0) > 0) positive++;
      const upper = String(rel.title || '').toUpperCase();
      if (
        upper.includes('FRENCH') ||
        upper.includes('VFF') ||
        upper.includes('VFQ') ||
        upper.includes('MULTI') ||
        upper.includes('VOSTFR')
      ) {
        french++;
      }
      const q = `${rel.quality?.quality?.name || ''} ${upper}`;
      if (q.includes('1080') || q.includes('2160') || q.includes('4K') || q.includes('UHD')) {
        hd++;
      }
    }
    return { all: releases.length, valid, positive, french, hd };
  }, [releases]);

  const filteredReleases = useMemo(() => {
    const query = filterText.toLowerCase().trim();
    return releases
      .filter((rel) => {
        const relTitle = String(rel.title || '').toLowerCase();
        const indexer = String(rel.indexer || '').toLowerCase();
        const protocol = String(rel.protocol || '').toLowerCase();

        if (protocolFilter !== 'all' && protocol !== protocolFilter) return false;
        if (query && !relTitle.includes(query) && !indexer.includes(query)) return false;

        const score = rel.customFormatScore ?? 0;
        const hasRejections = Array.isArray(rel.rejections) && rel.rejections.length > 0;

        if (activeFilter === 'positive' && score <= 0) return false;
        if (activeFilter === 'valid' && hasRejections) return false;
        if (activeFilter === 'french') {
          const upper = relTitle.toUpperCase();
          if (
            !upper.includes('FRENCH') &&
            !upper.includes('VFF') &&
            !upper.includes('VFQ') &&
            !upper.includes('MULTI') &&
            !upper.includes('VOSTFR')
          ) {
            return false;
          }
        }
        if (activeFilter === 'hd') {
          const q = `${rel.quality?.quality?.name || ''} ${relTitle.toUpperCase()}`;
          if (!q.includes('1080') && !q.includes('2160') && !q.includes('4K') && !q.includes('UHD')) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => {
        let valA = 0;
        let valB = 0;
        if (sortBy === 'score') {
          valA = a.customFormatScore ?? 0;
          valB = b.customFormatScore ?? 0;
        } else if (sortBy === 'seeders') {
          valA = a.seeders ?? 0;
          valB = b.seeders ?? 0;
        } else if (sortBy === 'size') {
          valA = a.size ?? 0;
          valB = b.size ?? 0;
        } else if (sortBy === 'age') {
          valA = a.ageHours ?? 0;
          valB = b.ageHours ?? 0;
        }
        return sortDesc ? valB - valA : valA - valB;
      });
  }, [releases, filterText, activeFilter, protocolFilter, sortBy, sortDesc]);

  if (!isOpen) return null;

  const handleGrab = async (release: any) => {
    const guid = release.guid || release.indexerId || release.title;
    setGrabbingGuid(guid);
    setGrabError(null);
    try {
      const res = await fetch('/api/releases/grab', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ service, release }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setGrabbedGuids((prev) => new Set(prev).add(guid));
        if (onGrabSuccess) {
          if (grabTimerRef.current !== null) clearTimeout(grabTimerRef.current);
          grabTimerRef.current = setTimeout(() => {
            grabTimerRef.current = null;
            onGrabSuccess();
          }, 1200);
        }
      } else {
        setGrabError(getApiErrorMessage(data, "Échec de l'envoi de la release."));
      }
    } catch {
      setGrabError("Erreur réseau lors de l'envoi de la release.");
    } finally {
      setGrabbingGuid(null);
    }
  };

  const toggleSort = (field: SortField) => {
    if (sortBy === field) setSortDesc((d) => !d);
    else {
      setSortBy(field);
      setSortDesc(true);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/85 backdrop-blur-md text-left font-sans"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title || t('interactiveSearch.title')}
        className="bg-[#111113] border border-zinc-800 rounded-2xl w-full max-w-6xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden relative"
      >
        {/* Header Bar */}
        <div className="px-5 py-4 bg-[#09090b] border-b border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2 py-0.5 rounded bg-[#111113] border border-zinc-800 text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-300">
                {service === 'radarr' ? 'Radarr' : 'Sonarr'}
              </span>
              {!isLoading && releases.length > 0 && (
                <span className="px-2 py-0.5 rounded bg-[#111113] border border-zinc-800 text-[10px] font-mono text-zinc-500">
                  {isCached ? 'CACHE' : 'LIVE'}
                </span>
              )}
              <h3 className="text-sm sm:text-base font-bold text-white truncate">
                {title} {year ? <span className="text-zinc-500 font-normal">({year})</span> : ''}
              </h3>
            </div>
            {seasonNumber !== undefined && (
              <p className="text-[11px] text-zinc-400 font-mono">
                Saison {seasonNumber}
                {episodeNumber !== undefined ? ` · Épisode ${episodeNumber}` : ''}
                {episodeTitle ? ` — ${episodeTitle}` : ''}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => fetchReleases(true)}
              disabled={isLoading}
              className="px-3 py-1.5 rounded-lg bg-[#111113] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-xs font-semibold text-zinc-200 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={12} className={isLoading ? 'animate-spin' : ''} />
              <span>Actualiser</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg bg-[#111113] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-400 hover:text-white transition-colors cursor-pointer"
              title="Fermer (Échap)"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Filter, Sort & Search Toolbar */}
        <div className="px-5 py-3 bg-[#111113] border-b border-zinc-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                { id: 'all', label: 'Toutes', count: counts.all },
                { id: 'valid', label: 'Valides', count: counts.valid, icon: CheckCircle2 },
                { id: 'positive', label: 'Score (+)', count: counts.positive, icon: Sparkles },
                { id: 'french', label: 'FR / Multi', count: counts.french, icon: Globe },
                { id: 'hd', label: '1080p / 4K', count: counts.hd },
              ] as const
            ).map((tab) => {
              const active = activeFilter === tab.id;
              const Icon = 'icon' in tab ? tab.icon : null;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveFilter(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                    active
                      ? 'bg-white text-zinc-950 border-white'
                      : 'bg-[#09090b] text-zinc-400 border-zinc-800 hover:text-white hover:border-zinc-700'
                  }`}
                >
                  {Icon && <Icon size={12} />}
                  <span>{tab.label}</span>
                  <span
                    className={`px-1 rounded text-[10px] font-mono font-bold ${
                      active ? 'bg-zinc-950/15 text-zinc-950' : 'bg-zinc-900 text-zinc-500'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}

            {hasUsenet && (
              <>
                <div className="h-4 w-px bg-zinc-800 mx-1" />
                {(['all', 'torrent', 'usenet'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setProtocolFilter(p)}
                    className={`px-2 py-1 rounded-md text-[10px] font-mono uppercase font-bold border transition-colors cursor-pointer ${
                      protocolFilter === p
                        ? 'bg-zinc-800 text-white border-zinc-600'
                        : 'bg-[#09090b] text-zinc-500 border-zinc-800 hover:text-zinc-300'
                    }`}
                  >
                    {p === 'all' ? 'Tous' : p}
                  </button>
                ))}
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* Sort Pills */}
            <div className="hidden sm:flex items-center gap-1 bg-[#09090b] p-1 rounded-lg border border-zinc-800">
              {(
                [
                  { id: 'score', label: 'Score' },
                  { id: 'seeders', label: 'Seeds' },
                  { id: 'size', label: 'Taille' },
                  { id: 'age', label: 'Âge' },
                ] as const
              ).map((s) => {
                const active = sortBy === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => toggleSort(s.id)}
                    className={`px-2 py-1 rounded text-[10px] font-mono font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                      active ? 'bg-zinc-800 text-white' : 'text-zinc-500 hover:text-zinc-300'
                    }`}
                  >
                    <span>{s.label}</span>
                    {active && <ArrowUpDown size={10} />}
                  </button>
                );
              })}
            </div>

            {/* Instant Search */}
            <div className="relative flex-1 sm:w-56">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Filtrer (VFF, 1080p, C411...)"
                className="w-full bg-[#09090b] border border-zinc-800 focus:border-zinc-500 rounded-lg pl-8 pr-7 py-1.5 text-xs text-zinc-200 placeholder-zinc-500 outline-none"
              />
              {filterText && (
                <button
                  type="button"
                  onClick={() => setFilterText('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white cursor-pointer"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Inline Grab Error Banner */}
        {grabError && (
          <div className="px-5 py-2.5 bg-rose-500/10 border-b border-rose-500/30 text-xs text-rose-300 flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <AlertCircle size={14} className="shrink-0" />
              {grabError}
            </span>
            <button onClick={() => setGrabError(null)} className="text-rose-400 hover:text-white cursor-pointer">
              <X size={13} />
            </button>
          </div>
        )}

        {/* Results Body */}
        <div className="flex-1 overflow-y-auto bg-[#09090b]">
          {isLoading ? (
            <div className="p-5 space-y-3">
              <div className="flex items-center justify-center gap-2.5 py-2 text-xs font-mono text-zinc-400">
                <Loader2 size={15} className="animate-spin text-white" />
                <span>
                  Interrogation des indexeurs {service === 'radarr' ? 'Radarr' : 'Sonarr'}...
                  {elapsedSec > 0 ? ` ${elapsedSec}s` : ''}
                </span>
              </div>
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-16 rounded-xl bg-[#111113] border border-zinc-800/80 animate-pulse"
                />
              ))}
            </div>
          ) : error ? (
            <div className="py-16 px-6 text-center space-y-3">
              <AlertCircle size={28} className="mx-auto text-rose-400" />
              <p className="text-sm font-bold text-white">Recherche impossible</p>
              <p className="text-xs text-zinc-400 max-w-md mx-auto">{error}</p>
              <button
                type="button"
                onClick={() => fetchReleases(true)}
                className="px-4 py-2 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 font-bold text-xs cursor-pointer"
              >
                Réessayer
              </button>
            </div>
          ) : filteredReleases.length === 0 ? (
            <div className="py-16 px-6 text-center space-y-2">
              <Search size={26} className="mx-auto text-zinc-700" />
              <p className="text-sm font-semibold text-zinc-300">Aucune release trouvée</p>
              <p className="text-xs text-zinc-500">
                {releases.length > 0
                  ? 'Essayez de modifier vos filtres ou votre mot-clé.'
                  : 'Les indexeurs n’ont renvoyé aucun résultat pour ce titre.'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-zinc-800/70">
              {filteredReleases.map((rel, idx) => {
                const guid = rel.guid || rel.indexerId || `${rel.title}-${idx}`;
                const isGrabbing = grabbingGuid === guid;
                const isGrabbed = grabbedGuids.has(guid);
                const qualityName = rel.quality?.quality?.name || 'Unknown';
                const langs = getReleaseLanguages(rel);
                const score = rel.customFormatScore ?? 0;
                const rejections: string[] = Array.isArray(rel.rejections) ? rel.rejections : [];
                const protocol = String(rel.protocol || 'torrent').toUpperCase();

                return (
                  <div
                    key={guid}
                    className="px-5 py-3.5 hover:bg-[#111113] transition-colors flex flex-col md:flex-row md:items-center justify-between gap-3"
                  >
                    {/* Left: Release Title & Meta Badges */}
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <p className="text-xs font-semibold text-zinc-100 break-all leading-snug select-text">
                        {rel.title}
                      </p>

                      <div className="flex items-center gap-1.5 flex-wrap text-[10px] font-mono">
                        <span className="px-1.5 py-0.5 rounded bg-[#111113] border border-zinc-800 text-zinc-300 font-bold">
                          {qualityName}
                        </span>

                        <span className="px-1.5 py-0.5 rounded bg-[#111113] border border-zinc-800 text-zinc-400">
                          {protocol}
                        </span>

                        {langs.map((l) => (
                          <span
                            key={l}
                            className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-700 text-zinc-200 font-semibold"
                          >
                            {l}
                          </span>
                        ))}

                        {rel.indexer && (
                          <span className="text-zinc-400 px-1">
                            {rel.indexer}
                          </span>
                        )}

                        <span className="text-zinc-500">·</span>
                        <span className="text-zinc-300 inline-flex items-center gap-1">
                          <HardDrive size={10} className="text-zinc-500" />
                          {formatBytes(rel.size)}
                        </span>

                        <span className="text-zinc-500">·</span>
                        <span className="text-zinc-400">{formatAge(rel.ageHours, rel.publishDate)}</span>

                        {rel.seeders !== undefined && (
                          <>
                            <span className="text-zinc-500">·</span>
                            <span className="text-emerald-400 font-bold inline-flex items-center gap-0.5">
                              <ArrowUp size={10} />
                              {rel.seeders}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Right: Score + Rejections + Grab */}
                    <div className="flex items-center gap-2 shrink-0 self-end md:self-center">
                      {score !== 0 && (
                        <span
                          className={`px-2 py-1 rounded-lg text-[11px] font-mono font-bold border ${
                            score > 0
                              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                              : 'bg-rose-500/10 border-rose-500/30 text-rose-400'
                          }`}
                          title="Score Custom Format"
                        >
                          {score > 0 ? `+${score}` : score}
                        </span>
                      )}

                      {rejections.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedRejectionRelease(rel)}
                          className="p-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-amber-300 transition-colors cursor-pointer"
                          title={`${rejections.length} avertissement(s) — cliquer pour voir`}
                        >
                          <AlertTriangle size={13} />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleGrab(rel)}
                        disabled={isGrabbing || isGrabbed}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                          isGrabbed
                            ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 cursor-default'
                            : 'bg-white hover:bg-zinc-200 text-zinc-950 disabled:opacity-50'
                        }`}
                      >
                        {isGrabbing ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : isGrabbed ? (
                          <Check size={12} strokeWidth={3} />
                        ) : (
                          <Download size={12} />
                        )}
                        <span>{isGrabbed ? 'Envoyé' : 'Télécharger'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-[#09090b] border-t border-zinc-800 flex items-center justify-between text-[11px] font-mono text-zinc-500">
          <div className="flex items-center gap-2">
            <span className={`w-1.5 h-1.5 rounded-full ${filteredReleases.length > 0 ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
            <span>
              <strong className="text-zinc-200">{filteredReleases.length}</strong> / {releases.length} release
              {releases.length > 1 ? 's' : ''}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1 rounded-lg bg-[#111113] hover:bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-white font-sans font-semibold text-xs cursor-pointer"
          >
            Fermer
          </button>
        </div>

        {/* Rejection Details Sub-Modal */}
        {selectedRejectionRelease && (
          <div
            className="absolute inset-0 z-30 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setSelectedRejectionRelease(null);
            }}
          >
            <div className="bg-[#111113] border border-zinc-800 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <AlertTriangle size={15} className="text-amber-400" />
                    Raisons de rejet ({selectedRejectionRelease.rejections?.length || 0})
                  </h4>
                  <p className="text-[11px] text-zinc-400 break-all font-mono">
                    {selectedRejectionRelease.title}
                  </p>
                </div>
                <button
                  onClick={() => setSelectedRejectionRelease(null)}
                  className="text-zinc-500 hover:text-white cursor-pointer"
                >
                  <X size={15} />
                </button>
              </div>

              <ul className="space-y-1.5 text-xs text-zinc-300">
                {(selectedRejectionRelease.rejections || []).map((reason: string, i: number) => (
                  <li
                    key={i}
                    className="p-2.5 rounded-lg bg-[#09090b] border border-zinc-800 text-amber-200/90"
                  >
                    {reason}
                  </li>
                ))}
              </ul>

              <div className="flex justify-end">
                <button
                  onClick={() => setSelectedRejectionRelease(null)}
                  className="px-4 py-1.5 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 font-bold text-xs cursor-pointer"
                >
                  Compris
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
