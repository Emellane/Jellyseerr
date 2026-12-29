import React, { useState, useEffect, useRef } from 'react';
import { getApiErrorMessage } from '../lib/apiError';
import { Search, Download, Loader2, RefreshCw, Check, AlertCircle, ShieldAlert } from 'lucide-react';
import { DownloadItem } from './DownloadsView';

function formatBytes(bytes: number, decimals = 1): string {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

interface InteractiveReleaseSearchProps {
  item: DownloadItem;
  onReleaseGrabbed?: () => void;
}

export const InteractiveReleaseSearch: React.FC<InteractiveReleaseSearchProps> = ({
  item,
  onReleaseGrabbed
}) => {
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [releases, setReleases] = useState<any[]>([]);
  const [hasSearched, setHasSearched] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [grabbingGuid, setGrabbingGuid] = useState<string | null>(null);
  const [grabSuccessGuid, setGrabSuccessGuid] = useState<string | null>(null);
  const requestIdRef = useRef(0);
  const grabTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const service = item.type === 'movie' ? 'radarr' : 'sonarr';
  const currentScore = item.customFormatScore || 0;

  const performSearch = async () => {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    setError(null);
    try {
      let url = `/api/releases/search?service=${service}&title=${encodeURIComponent(item.title || '')}`;
      if (item.tmdbId) {
        url += `&tmdbId=${item.tmdbId}`;
      }
      if (item.type === 'movie' && item.movieId && item.movieId < 2147483647) {
        url += `&movieId=${item.movieId}`;
      } else if (item.type === 'tv' && item.episodeId && item.episodeId < 2147483647) {
        url += `&episodeId=${item.episodeId}`;
      } else if (item.movieId && item.movieId < 2147483647) {
        url += `&movieId=${item.movieId}`;
      } else if (item.episodeId && item.episodeId < 2147483647) {
        url += `&episodeId=${item.episodeId}`;
      } else if (!String(item.id).startsWith('req_')) {
        const numericId = parseInt(String(item.id).replace(/[^0-9]/g, ''));
        if (!isNaN(numericId) && numericId > 0 && numericId < 2147483647) {
          url += item.type === 'movie' ? `&movieId=${numericId}` : `&episodeId=${numericId}`;
        }
      }

      const res = await fetch(url);
      const data = await res.json();
      // Drop responses that belong to a previous item or an older search.
      if (requestId !== requestIdRef.current) return;

      if (res.ok && data.success) {
        setReleases(data.releases || []);
      } else {
        setError(getApiErrorMessage(data, 'Impossible d\'interroger les indexeurs.'));
      }
    } catch (err: any) {
      if (requestId !== requestIdRef.current) return;
      setError('Erreur de connexion lors de la recherche interactive.');
    } finally {
      if (requestId === requestIdRef.current) {
        setIsLoading(false);
        setHasSearched(true);
      }
    }
  };

  useEffect(() => {
    // Auto-trigger search once upon mount for blocked items
    setReleases([]);
    setHasSearched(false);
    setGrabSuccessGuid(null);
    setError(null);
    performSearch();
    return () => {
      // Invalidate the in-flight search and pending grab refresh when the item changes/unmounts.
      requestIdRef.current += 1;
      if (grabTimerRef.current !== null) {
        clearTimeout(grabTimerRef.current);
        grabTimerRef.current = null;
      }
    };
  }, [item.id]);

  const handleGrabRelease = async (release: any) => {
    const guid = release.guid || release.indexerId || release.title;
    setGrabbingGuid(guid);
    try {
      const res = await fetch('/api/releases/grab', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          service,
          release
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setGrabSuccessGuid(guid);
        if (onReleaseGrabbed) {
          if (grabTimerRef.current !== null) clearTimeout(grabTimerRef.current);
          grabTimerRef.current = setTimeout(() => {
            grabTimerRef.current = null;
            onReleaseGrabbed();
          }, 1500);
        }
      } else {
        setError(getApiErrorMessage(data, 'Erreur lors de l\'envoi de la release.'));
      }
    } catch {
      setError('Erreur réseau lors de l\'envoi de la release.');
    } finally {
      setGrabbingGuid(null);
    }
  };

  // Filter and sort releases
  // Keep releases with higher custom format score than current file, or all if score is not strictly positive
  const betterReleases = releases
    .filter((r) => {
      const score = r.customFormatScore ?? 0;
      // If currentScore > 0, filter score > currentScore; otherwise return releases with positive/equal score or no rejection
      if (currentScore > 0) {
        return score > currentScore;
      }
      return true;
    })
    .sort((a, b) => {
      const scoreA = a.customFormatScore ?? 0;
      const scoreB = b.customFormatScore ?? 0;
      if (scoreB !== scoreA) return scoreB - scoreA;
      return (b.seeders || 0) - (a.seeders || 0);
    });

  return (
    <div className="bg-[#09090b] border border-zinc-800 rounded-xl p-4 space-y-3 text-left">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 border-b border-zinc-800 pb-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Search size={14} className="text-zinc-300" />
            <h5 className="text-xs font-extrabold text-white uppercase tracking-wider font-mono">
              Recherche interactive de releases ({service === 'radarr' ? 'Radarr' : 'Sonarr'})
            </h5>
          </div>
          <p className="text-[11px] text-zinc-400">
            Score du fichier actuel :{' '}
            <span className="font-mono font-bold text-zinc-200 bg-zinc-900 px-2 py-0.5 rounded border border-zinc-800">
              {currentScore} pts
            </span>
          </p>
        </div>

        <button
          type="button"
          onClick={performSearch}
          disabled={isLoading}
          className="px-3 py-1.5 rounded-lg bg-[#111113] hover:bg-zinc-800 text-zinc-200 border border-zinc-700 text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 shrink-0"
        >
          <RefreshCw size={13} className={isLoading ? 'animate-spin' : ''} />
          <span>Relancer la recherche</span>
        </button>
      </div>

      {/* Loading state */}
      {isLoading && (
        <div className="py-6 text-center text-xs text-zinc-300 flex items-center justify-center gap-2 font-mono">
          <Loader2 size={16} className="animate-spin text-white" />
          <span>Interrogation des indexeurs {service === 'radarr' ? 'Radarr' : 'Sonarr'} en cours...</span>
        </div>
      )}

      {/* Error state */}
      {!isLoading && error && (
        <div className="p-3 rounded-lg bg-rose-950/40 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2 font-mono">
          <AlertCircle size={15} className="text-rose-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Empty / No better release state */}
      {!isLoading && hasSearched && !error && betterReleases.length === 0 && (
        <div className="p-4 rounded-lg bg-[#09090b]/60 border border-zinc-800 text-center space-y-1">
          <p className="text-xs font-bold text-gray-300 flex items-center justify-center gap-1.5">
            <ShieldAlert size={15} className="text-amber-400" />
            <span>Aucune version supérieure trouvée pour le moment</span>
          </p>
          <p className="text-[11px] text-gray-500 leading-relaxed max-w-lg mx-auto">
            Toutes les releases disponibles chez vos indexeurs ont un score Custom Format inférieur ou égal à votre fichier actuel ({currentScore} pts). 
            Réessayez ultérieurement avec le bouton "Relancer la recherche".
          </p>
        </div>
      )}

      {/* List of better releases */}
      {!isLoading && betterReleases.length > 0 && (
        <div className="space-y-2">
          <p className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider font-mono">
            {betterReleases.length} version{betterReleases.length > 1 ? 's' : ''} supérieure{betterReleases.length > 1 ? 's' : ''} disponible{betterReleases.length > 1 ? 's' : ''} :
          </p>

          <div className="max-h-64 overflow-y-auto space-y-2 pr-1 custom-scrollbar">
            {betterReleases.map((rel, idx) => {
              const relScore = rel.customFormatScore ?? 0;
              const scoreDiff = relScore - currentScore;
              const guid = rel.guid || rel.indexerId || rel.title || String(idx);
              const isGrabbing = grabbingGuid === guid;
              const isGrabbed = grabSuccessGuid === guid;
              const hasRejections = Array.isArray(rel.rejections) && rel.rejections.length > 0;

              return (
                <div
                  key={guid || idx}
                  className="bg-[#111113] border border-zinc-800 hover:border-zinc-500 rounded-lg p-3 transition-all flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-md"
                >
                  <div className="space-y-1 flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-white truncate max-w-md" title={rel.title}>
                        {rel.title}
                      </span>
                      {relScore > 0 && (
                        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 shrink-0">
                          Score: +{relScore} {scoreDiff > 0 ? `(+${scoreDiff})` : ''}
                        </span>
                      )}
                      {rel.quality?.quality?.name && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-zinc-800/80 text-zinc-200 border border-zinc-700 shrink-0">
                          {rel.quality.quality.name}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3 text-[10px] text-gray-400 font-mono flex-wrap">
                      <span>
                        <strong className="text-gray-300">Taille:</strong> {formatBytes(rel.size)}
                      </span>
                      <span>•</span>
                      <span>
                        <strong className="text-emerald-400">{rel.seeders ?? 0}</strong> seeders / {rel.leechers ?? 0} leechers
                      </span>
                      {rel.indexer && (
                        <>
                          <span>•</span>
                          <span className="text-zinc-200 font-semibold">{rel.indexer}</span>
                        </>
                      )}
                    </div>

                    {hasRejections && (
                      <div className="text-[10px] text-amber-400 font-mono bg-amber-950/30 border border-amber-500/20 px-2 py-1 rounded mt-1">
                        ⚠️ Note indexeur: {rel.rejections.join(' | ')}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => handleGrabRelease(rel)}
                    disabled={isGrabbing || isGrabbed}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shrink-0 ${
                      isGrabbed
                        ? 'bg-emerald-600 text-white border border-emerald-500 shadow-md'
                        : 'bg-white hover:bg-zinc-200 text-zinc-950 border border-zinc-700 shadow-md shadow-black/40 disabled:opacity-50'
                    }`}
                  >
                    {isGrabbing ? (
                      <>
                        <Loader2 size={13} className="animate-spin text-white" />
                        <span>Téléchargement...</span>
                      </>
                    ) : isGrabbed ? (
                      <>
                        <Check size={13} className="text-white" />
                        <span>Envoyé !</span>
                      </>
                    ) : (
                      <>
                        <Download size={13} />
                        <span>Télécharger cette version</span>
                      </>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
