import React, { useState, useEffect, useMemo } from 'react';
import { motion } from 'motion/react';
import {
  ArrowLeft,
  CheckCircle,
  Clock,
  Layers,
  Plus,
  Star,
  Film,
  Check,
  Calendar,
} from 'lucide-react';
import { CollectionItem, MediaItem, User } from '../types';
import { RequestCollectionModal } from './RequestCollectionModal';
import { HeroDetailSkeleton } from './Skeleton';
import { FollowButton } from './FollowButton';
import { useI18n } from '../i18n';

interface CollectionViewProps {
  collectionId: number;
  onBack: () => void;
  onSelectMedia: (media: MediaItem) => void;
  onRequestSubmitted?: () => void;
  movieFolders: string[];
  users: User[];
  currentUser: User | null;
  triggerNotification: (type: 'success' | 'error', message: string) => void;
}

type SagaFilter = 'all' | 'available' | 'missing';

export const CollectionView: React.FC<CollectionViewProps> = ({
  collectionId,
  onBack,
  onSelectMedia,
  onRequestSubmitted,
  movieFolders,
  users,
  currentUser,
  triggerNotification,
}) => {
  const { t, lang } = useI18n();
  const [collection, setCollection] = useState<CollectionItem | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [isRequestModalOpen, setIsRequestModalOpen] = useState<boolean>(false);
  const [partFilter, setPartFilter] = useState<SagaFilter>('all');

  const fetchCollection = async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/collection/${collectionId}?lang=${lang}`, signal ? { signal } : undefined);
      if (!res.ok) {
        throw new Error('Impossible de charger la saga');
      }
      const data = await res.json();
      if (signal?.aborted) return;
      setCollection(data);
    } catch (err: any) {
      if (err?.name === 'AbortError' || signal?.aborted) return;
      console.error('Failed to fetch collection:', err);
      setError(err.message || 'Erreur de chargement');
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    if (!collectionId) return;
    const controller = new AbortController();
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
    setPartFilter('all');
    fetchCollection(controller.signal);
    return () => controller.abort();
  }, [collectionId, lang]);

  const stats = useMemo(() => {
    const parts = collection?.parts || [];
    const total = parts.length;
    const available = parts.filter((p) => p.status === 'available').length;
    const requested = parts.filter((p) =>
      ['pending', 'requested', 'approved', 'downloading'].includes(p.status)
    ).length;
    const missing = Math.max(0, total - available - requested);
    const ratedParts = parts.filter((p) => p.rating && p.rating > 0);
    const avgRating =
      ratedParts.length > 0
        ? ratedParts.reduce((sum, p) => sum + (p.rating || 0), 0) / ratedParts.length
        : null;
    const years = parts
      .map((p) => (p.releaseDate ? parseInt(p.releaseDate.slice(0, 4), 10) : NaN))
      .filter((y) => !isNaN(y))
      .sort((a, b) => a - b);
    const yearSpan =
      years.length > 1
        ? `${years[0]} – ${years[years.length - 1]}`
        : years.length === 1
        ? String(years[0])
        : null;
    const pct = total > 0 ? Math.round((available / total) * 100) : 0;
    return { total, available, requested, missing, avgRating, yearSpan, pct };
  }, [collection]);

  const filteredParts = useMemo(() => {
    const parts = collection?.parts || [];
    if (partFilter === 'available') return parts.filter((p) => p.status === 'available');
    if (partFilter === 'missing') return parts.filter((p) => p.status !== 'available');
    return parts;
  }, [collection, partFilter]);

  if (loading) {
    return <HeroDetailSkeleton />;
  }

  if (error || !collection) {
    return (
      <div className="w-full min-h-[50vh] flex flex-col items-center justify-center gap-4 text-center p-6">
        <div className="p-4 rounded-2xl bg-[#111113] border border-zinc-800 text-rose-400">
          <Layers size={28} />
        </div>
        <h3 className="text-lg font-bold text-white">Saga introuvable</h3>
        <p className="text-xs text-zinc-400 max-w-md">
          {error || 'Impossible de récupérer les données de TMDB.'}
        </p>
        <div className="flex items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={() => fetchCollection()}
            className="px-4 py-2 bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-bold rounded-xl transition-colors flex items-center gap-2 cursor-pointer"
          >
            {t('common.retry')}
          </button>
          <button
            type="button"
            onClick={onBack}
            className="px-4 py-2 bg-[#111113] hover:bg-zinc-900 border border-zinc-800 text-zinc-200 text-xs font-semibold rounded-xl transition-colors flex items-center gap-2 cursor-pointer"
          >
            <ArrowLeft size={14} /> {t('common.back')}
          </button>
        </div>
      </div>
    );
  }

  const renderStatusBadge = () => {
    switch (collection.status) {
      case 'available':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-[11px] font-bold font-mono uppercase tracking-wider">
            <CheckCircle size={13} /> Saga complète
          </span>
        );
      case 'partially_available':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[11px] font-bold font-mono uppercase tracking-wider">
            <Clock size={13} /> Partiellement disponible
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#111113]/90 border border-zinc-800 text-zinc-400 text-[11px] font-bold font-mono uppercase tracking-wider">
            Non disponible
          </span>
        );
    }
  };

  const hasUnrequested = stats.missing > 0;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      className="w-full min-h-screen text-left pb-16 space-y-8"
    >
      {/* Top Bar Navigation */}
      <div className="flex items-center justify-between gap-4">
        <button
          onClick={onBack}
          className="px-3.5 py-2 rounded-xl bg-[#111113] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-xs font-semibold text-zinc-300 hover:text-white flex items-center gap-2 transition-colors cursor-pointer group"
        >
          <ArrowLeft size={14} className="group-hover:-translate-x-0.5 transition-transform" />
          <span>Retour</span>
        </button>

        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#111113] border border-zinc-800 font-mono text-[11px] text-zinc-400">
          <Layers size={13} className="text-zinc-500" />
          <span>Collection #{collection.id}</span>
        </div>
      </div>

      {/* Hero Header Banner (Obsidian Cinema Style) */}
      <div className="relative rounded-2xl overflow-hidden border border-zinc-800 bg-[#09090b] shadow-2xl">
        {collection.backdropUrl && (
          <div className="absolute inset-0 z-0 pointer-events-none">
            <img
              src={collection.backdropUrl}
              alt={collection.name}
              decoding="async"
              fetchPriority="high"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-[center_20%] opacity-75 contrast-[1.05]"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#09090b] via-[#09090b]/75 via-50% to-transparent" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#09090b] via-[#09090b]/30 to-black/15" />
          </div>
        )}

        <div className="relative z-10 p-6 sm:p-8 flex flex-col md:flex-row gap-6 sm:gap-8 items-start md:items-end">
          {/* Poster */}
          {collection.posterUrl ? (
            <img
              src={collection.posterUrl}
              alt={collection.name}
              decoding="async"
              referrerPolicy="no-referrer"
              className="w-36 sm:w-44 md:w-48 aspect-[2/3] shrink-0 rounded-2xl border border-white/15 shadow-[0_20px_50px_rgba(0,0,0,0.85)] object-cover bg-zinc-900"
            />
          ) : (
            <div className="w-36 sm:w-44 md:w-48 aspect-[2/3] shrink-0 rounded-2xl bg-[#111113] border border-zinc-800 flex items-center justify-center text-zinc-400">
              <Film size={40} />
            </div>
          )}

          {/* Saga details info */}
          <div className="space-y-4 flex-1 text-left min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-1 rounded-lg bg-[#111113]/90 border border-zinc-800 text-zinc-300 font-mono text-[10px] font-bold uppercase tracking-wider">
                Saga Cinématographique
              </span>
              {renderStatusBadge()}
            </div>

            <h1 className="text-3xl sm:text-4xl font-black text-white tracking-tight leading-tight">
              {collection.name}
            </h1>

            {/* Compact Metadata Pills */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#111113]/90 border border-zinc-800 text-zinc-200 font-mono font-semibold">
                <Film size={12} className="text-zinc-400" />
                {stats.total} film{stats.total > 1 ? 's' : ''}
              </span>
              {stats.yearSpan && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#111113]/90 border border-zinc-800 text-zinc-300 font-mono">
                  <Calendar size={12} className="text-zinc-500" />
                  {stats.yearSpan}
                </span>
              )}
              {stats.avgRating !== null && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#111113]/90 border border-zinc-800 text-amber-400 font-mono font-bold">
                  <Star size={12} className="fill-amber-400 text-amber-400" />
                  {stats.avgRating.toFixed(1)}
                </span>
              )}
            </div>

            <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed max-w-2xl">
              {collection.overview || "Aucune description globale n'est disponible pour cette saga."}
            </p>

            {/* Completion Progress Bar + CTA */}
            <div className="pt-1 flex flex-col sm:flex-row sm:items-center gap-4 max-w-2xl">
              <div className="flex-1 bg-[#111113]/90 border border-zinc-800 rounded-xl px-3.5 py-2.5 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-mono">
                  <span className="text-zinc-300">
                    <strong className="text-emerald-400">{stats.available}</strong> / {stats.total} disponibles
                    {stats.requested > 0 && (
                      <span className="text-zinc-500"> · {stats.requested} demandé{stats.requested > 1 ? 's' : ''}</span>
                    )}
                  </span>
                  <span className="text-white font-bold">{stats.pct}%</span>
                </div>
                <div className="w-full h-1.5 bg-[#09090b] rounded-full overflow-hidden border border-zinc-800">
                  <div
                    className="h-full bg-emerald-400 rounded-full transition-all duration-500"
                    style={{ width: `${stats.pct}%` }}
                  />
                </div>
              </div>

              <FollowButton
                followType="collection"
                targetId={collection.id}
                name={collection.name}
                imageUrl={collection.posterUrl}
                userId={currentUser?.id}
                size="md"
                className="shrink-0"
              />

              {hasUnrequested && (
                <button
                  onClick={() => setIsRequestModalOpen(true)}
                  className="px-5 py-3 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors shrink-0"
                >
                  <Plus size={15} strokeWidth={2.5} />
                  <span>Demander la saga ({stats.missing})</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Movie List Section (6 per row, unified obsidian cards) */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h2 className="text-lg font-bold text-white tracking-tight">Films de la saga</h2>
            <span className="px-2 py-0.5 rounded-md bg-[#111113] border border-zinc-800 text-[11px] font-mono text-zinc-400">
              {stats.total}
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {stats.total > 2 && (
              <div className="flex items-center gap-1 bg-[#111113] p-1 rounded-xl border border-zinc-800">
                {(
                  [
                    { id: 'all', label: 'Tous', count: stats.total },
                    { id: 'available', label: 'Disponibles', count: stats.available },
                    { id: 'missing', label: 'Manquants', count: stats.total - stats.available },
                  ] as const
                ).map((f) => {
                  const active = partFilter === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setPartFilter(f.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                        active ? 'bg-white text-zinc-950' : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      {f.label} ({f.count})
                    </button>
                  );
                })}
              </div>
            )}

            {hasUnrequested && (
              <button
                onClick={() => setIsRequestModalOpen(true)}
                className="px-3 py-1.5 rounded-lg bg-[#111113] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-xs font-semibold text-zinc-200 hover:text-white flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Plus size={13} /> Demande groupée
              </button>
            )}
          </div>
        </div>

        {/* Grid of movies (6 per row on desktop) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
          {filteredParts.map((part) => {
            const chronoIndex = collection.parts.findIndex((p) => p.id === part.id) + 1;
            const isAvailable = part.status === 'available';
            const isRequested = ['pending', 'requested', 'approved', 'downloading'].includes(part.status);
            const releaseYear = part.releaseDate ? part.releaseDate.substring(0, 4) : '—';

            return (
              <div
                key={part.id}
                onClick={() => {
                  onSelectMedia({
                    id: part.id,
                    tmdbId: part.tmdbId,
                    title: part.title,
                    type: 'movie',
                    overview: part.overview,
                    releaseDate: part.releaseDate || '2024-01-01',
                    rating: part.rating || 7.0,
                    genres: ['Film'],
                    posterUrl: part.posterUrl,
                    backdropUrl: part.backdropUrl || part.posterUrl,
                    cast: [],
                    creator: '',
                    status: part.status,
                    collection: {
                      id: collection.id,
                      name: collection.name,
                      posterUrl: collection.posterUrl,
                      backdropUrl: collection.backdropUrl,
                    },
                  });
                }}
                className="group cursor-pointer flex flex-col text-left"
              >
                <div className="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-zinc-900 border border-zinc-800 group-hover:border-zinc-500 transition-all">
                  <img
                    src={part.posterUrl}
                    alt={part.title}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />

                  {/* Chronology Badge */}
                  <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-black/80 backdrop-blur-md text-zinc-100 border border-white/10">
                    #{chronoIndex}
                  </span>

                  {/* Unified Round Status Badge */}
                  {isAvailable ? (
                    <div
                      className="absolute top-2 right-2 h-6 w-6 rounded-full bg-emerald-500 text-zinc-950 flex items-center justify-center shadow-lg border border-emerald-300/60"
                      title="Disponible dans la médiathèque"
                    >
                      <Check size={13} strokeWidth={3.5} />
                    </div>
                  ) : isRequested ? (
                    <div
                      className="absolute top-2 right-2 h-6 w-6 rounded-full bg-zinc-900/95 text-white border border-zinc-600 flex items-center justify-center shadow-lg"
                      title="Demandé / En cours"
                    >
                      <Clock size={12} strokeWidth={2.5} />
                    </div>
                  ) : null}
                </div>

                {/* Title & Year/Rating */}
                <div className="mt-2 space-y-0.5 px-0.5">
                  <h3 className="text-xs font-bold text-zinc-100 group-hover:text-white transition-colors truncate">
                    {part.title}
                  </h3>
                  <div className="flex items-center justify-between text-[10px] text-zinc-500 font-mono">
                    <span>{releaseYear}</span>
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

      {/* Recommendations & Titres Similaires Section (6 per row, unified obsidian cards) */}
      {collection.recommendations && collection.recommendations.length > 0 && (
        <div className="space-y-4 pt-6 border-t border-zinc-800">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-white tracking-tight flex items-center gap-2">
              <span>{t('detail.recommendationsTitle')}</span>
            </h2>
            <span className="text-xs text-zinc-500 font-mono hidden sm:inline">
              {collection.recommendations.length} titres
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {collection.recommendations.map((item) => {
              const isAvailable = item.status === 'available';
              const isRequested = ['pending', 'requested', 'approved', 'downloading'].includes(item.status || '');
              const releaseYear = item.releaseDate ? item.releaseDate.substring(0, 4) : '—';

              return (
                <div
                  key={item.id}
                  onClick={() => onSelectMedia(item)}
                  className="group relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-zinc-900 border border-zinc-800 hover:border-zinc-500 shadow-md transition-colors duration-150 cursor-pointer text-left"
                >
                  <img
                    src={item.posterUrl}
                    alt={item.title}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />

                  <span className="absolute top-2 left-2 z-20 px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-black/80 backdrop-blur-md text-zinc-100 border border-zinc-700 uppercase">
                    {item.type === 'tv' ? t('common.seriesUpper') : t('common.movieUpper')}
                  </span>

                  {isAvailable ? (
                    <div
                      className="absolute top-2 right-2 z-20 h-5.5 w-5.5 rounded-full bg-emerald-500 text-zinc-950 flex items-center justify-center shadow-lg border border-emerald-300/60"
                      title={t('status.available')}
                    >
                      <Check size={12} strokeWidth={3.5} />
                    </div>
                  ) : isRequested ? (
                    <div
                      className="absolute top-2 right-2 z-20 h-5.5 w-5.5 rounded-full bg-zinc-900/95 text-white border border-zinc-700 flex items-center justify-center shadow-lg"
                      title={t('status.requested')}
                    >
                      <Clock size={11} strokeWidth={2.5} />
                    </div>
                  ) : null}

                  {/* Hover Overlay */}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent opacity-0 group-hover:opacity-100 transition-opacity p-2.5 flex flex-col justify-end z-10">
                    <p className="text-xs font-bold text-white line-clamp-2 leading-tight">{item.title}</p>
                    <div className="flex items-center justify-between text-[10px] text-zinc-300 font-mono mt-1">
                      <span>{releaseYear}</span>
                      {item.rating && item.rating > 0 && (
                        <span className="text-amber-400 font-bold">★ {item.rating.toFixed(1)}</span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Batch Request Modal */}
      <RequestCollectionModal
        isOpen={isRequestModalOpen}
        collection={collection}
        onClose={() => setIsRequestModalOpen(false)}
        onRequestSubmitted={() => {
          fetchCollection();
          if (onRequestSubmitted) onRequestSubmitted();
        }}
        movieFolders={movieFolders}
        users={users}
        currentUser={currentUser}
        triggerNotification={triggerNotification}
      />
    </motion.div>
  );
};
