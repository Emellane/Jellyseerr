import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useI18n } from '../i18n';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap';
import { motion, AnimatePresence } from 'motion/react';
import {
  X,
  Check,
  Loader2,
  Folder,
  User as UserIcon,
  HardDrive,
  Sliders,
  CheckCircle2,
} from 'lucide-react';
import { MediaItem, RootFolderInfo } from '../types';

interface RequestModalProps {
  isOpen: boolean;
  media: MediaItem | null;
  onClose: () => void;
  onSubmit: (data: {
    selectedSeasons: number[];
    qualityProfile: string;
    rootFolder: string;
    requestAsUserId?: string;
    autoRequestNewSeasons: boolean;
  }) => Promise<void>;
  movieFolders: (string | RootFolderInfo)[];
  tvFolders: (string | RootFolderInfo)[];
  users: any[];
  currentUser: any;
  isSubmitting: boolean;
  defaultQuality?: string;
}

export default function RequestModal({
  isOpen,
  media,
  onClose,
  onSubmit,
  movieFolders,
  tvFolders,
  users,
  currentUser,
  isSubmitting,
  defaultQuality = 'HD-1080p',
}: RequestModalProps) {
  const { t } = useI18n();
  const isMovie = media?.type !== 'tv';

  const folderList: RootFolderInfo[] = useMemo(() => {
    const rawFolders = isMovie
      ? movieFolders.length > 0
        ? movieFolders
        : ['H:\\JELLYFLiX\\FiLM', '/media/movies']
      : tvFolders.length > 0
      ? tvFolders
      : ['H:\\JELLYFLiX\\SERiES', '/media/tv'];

    return rawFolders.map((item) => {
      if (typeof item === 'string') {
        return { path: item };
      }
      return item;
    });
  }, [isMovie, movieFolders, tvFolders]);

  const [qualityProfile, setQualityProfile] = useState(defaultQuality);
  const [detectedServiceProfiles, setDetectedServiceProfiles] = useState<{ radarr: Array<{ id: number; name: string }>; sonarr: Array<{ id: number; name: string }> }>({ radarr: [], sonarr: [] });
  const [rootFolder, setRootFolder] = useState<string>(folderList[0]?.path || '');
  const [requestAsUserId, setRequestAsUserId] = useState(currentUser?.id || '');
  const [selectedSeasons, setSelectedSeasons] = useState<number[]>([]);
  const [autoRequestNewSeasons, setAutoRequestNewSeasons] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(isOpen, dialogRef);

  const availableQualityProfiles = useMemo(() => {
    const list = isMovie ? detectedServiceProfiles.radarr : detectedServiceProfiles.sonarr;
    if (list.length > 0) return list.map((p) => p.name);
    return ['HD-1080p', 'UltraHD-4K', 'SD-720p'];
  }, [isMovie, detectedServiceProfiles]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    fetch('/api/media/qualityprofiles')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data) {
          setDetectedServiceProfiles({
            radarr: Array.isArray(data.radarr) ? data.radarr : [],
            sonarr: Array.isArray(data.sonarr) ? data.sonarr : [],
          });
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    if (availableQualityProfiles.includes(defaultQuality)) {
      setQualityProfile(defaultQuality);
    } else if (!availableQualityProfiles.includes(qualityProfile) && availableQualityProfiles.length > 0) {
      setQualityProfile(availableQualityProfiles[0]);
    }
  }, [isOpen, defaultQuality, availableQualityProfiles]);

  // Initialize season list on modal open
  useEffect(() => {
    if (!isOpen || !media || isMovie) return;
    if (media.seasons && Array.isArray(media.seasons) && media.seasons.length > 0) {
      const missing = media.seasons
        .filter((s: any) => s.status !== 'available')
        .map((s: any) => s.seasonNumber);
      setSelectedSeasons(missing.length > 0 ? missing : media.seasons.map((s: any) => s.seasonNumber));
    } else {
      setSelectedSeasons([1]);
    }
  }, [isOpen, media, isMovie]);

  useEffect(() => {
    if (folderList.length > 0 && (!rootFolder || !folderList.some((f) => f.path === rootFolder))) {
      setRootFolder(folderList[0].path);
    }
  }, [folderList, rootFolder]);

  useEffect(() => {
    if (currentUser?.id && !requestAsUserId) {
      setRequestAsUserId(currentUser.id);
    }
  }, [currentUser?.id, requestAsUserId]);

  // Escape key closes modal
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen || !media) return null;

  const selectedFolderInfo = folderList.find((f) => f.path === rootFolder) || folderList[0];
  const releaseYear = media.releaseDate ? media.releaseDate.split('-')[0] : null;

  const toggleSeason = (seasonNum: number) => {
    if (selectedSeasons.includes(seasonNum)) {
      setSelectedSeasons(selectedSeasons.filter((s) => s !== seasonNum));
    } else {
      setSelectedSeasons([...selectedSeasons, seasonNum].sort((a, b) => a - b));
    }
  };

  const selectAllMissing = () => {
    if (!media?.seasons) return;
    const missing = media.seasons
      .filter((s: any) => s.status !== 'available')
      .map((s: any) => s.seasonNumber);
    setSelectedSeasons(missing);
  };

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isMovie && selectedSeasons.length === 0) return;

    await onSubmit({
      selectedSeasons,
      qualityProfile,
      rootFolder,
      requestAsUserId,
      autoRequestNewSeasons,
    });
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
        {/* Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 bg-black/80 backdrop-blur-sm z-40"
        />

        {/* Modal Container */}
        <motion.div
          ref={dialogRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label={media.title}
          initial={{ scale: 0.96, opacity: 0, y: 10 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          exit={{ scale: 0.96, opacity: 0, y: 10 }}
          transition={{ duration: 0.18 }}
          className="relative w-full max-w-lg bg-[#111113] border border-zinc-800 rounded-2xl shadow-2xl z-50 text-left overflow-hidden my-auto"
        >
          {/* Header with Mini Poster */}
          <div className="px-5 py-4 bg-[#09090b] border-b border-zinc-800 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3.5 min-w-0">
              {media.posterUrl && (
                <img
                  src={media.posterUrl}
                  alt={media.title}
                  loading="lazy"
                  decoding="async"
                  className="w-10 h-14 rounded-lg object-cover border border-zinc-800 bg-zinc-900 shrink-0"
                />
              )}
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">
                    Demander {isMovie ? 'le film' : 'la série'}
                  </span>
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-emerald-500/10 border border-emerald-500/25 text-[10px] font-mono font-semibold text-emerald-400">
                    <CheckCircle2 size={10} /> Auto-validé
                  </span>
                </div>
                <h2 className="text-sm sm:text-base font-bold text-white truncate">
                  {media.title}{' '}
                  {releaseYear && <span className="text-zinc-500 font-normal">({releaseYear})</span>}
                </h2>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg bg-[#111113] border border-zinc-800 text-zinc-400 hover:text-white hover:border-zinc-600 transition-colors cursor-pointer shrink-0"
              title="Fermer (Échap)"
            >
              <X size={16} />
            </button>
          </div>

          <form onSubmit={handleConfirm} className="p-5 space-y-5">
            {/* TV Series Seasons Selection */}
            {!isMovie && media.seasons && media.seasons.length > 0 && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 font-mono">
                    Saisons ({selectedSeasons.length}/{media.seasons.length})
                  </span>
                  <button
                    type="button"
                    onClick={selectAllMissing}
                    className="text-[11px] text-zinc-400 hover:text-white font-semibold cursor-pointer transition-colors"
                  >
                    Tout sélectionner
                  </button>
                </div>

                <div className="border border-zinc-800 rounded-xl overflow-hidden bg-[#09090b]">
                  <div className="grid grid-cols-12 gap-2 px-3.5 py-2 bg-[#111113] border-b border-zinc-800 text-[10px] font-bold text-zinc-500 uppercase font-mono">
                    <div className="col-span-2 text-center">Inclure</div>
                    <div className="col-span-5">Saison</div>
                    <div className="col-span-2 text-center">Ép.</div>
                    <div className="col-span-3 text-right">Statut</div>
                  </div>

                  <div className="divide-y divide-zinc-800/70 max-h-52 overflow-y-auto">
                    {media.seasons.map((season: any) => {
                      const isAvailable = season.status === 'available';
                      const isPending = season.status === 'pending' || season.status === 'approved';
                      const isDisabled = isAvailable;
                      const isChecked = selectedSeasons.includes(season.seasonNumber);

                      return (
                        <div
                          key={season.seasonNumber}
                          onClick={() => !isDisabled && toggleSeason(season.seasonNumber)}
                          className={`grid grid-cols-12 gap-2 px-3.5 py-2.5 items-center text-xs transition-colors ${
                            isDisabled
                              ? 'opacity-55 cursor-not-allowed'
                              : isChecked
                              ? 'bg-zinc-900/70 cursor-pointer'
                              : 'hover:bg-[#111113] cursor-pointer'
                          }`}
                        >
                          <div className="col-span-2 flex justify-center">
                            <button
                              type="button"
                              disabled={isDisabled}
                              className={`w-8 h-4.5 flex items-center rounded-full p-0.5 transition-colors ${
                                isChecked ? 'bg-emerald-500' : 'bg-zinc-800'
                              }`}
                            >
                              <div
                                className={`bg-white w-3.5 h-3.5 rounded-full transform transition-transform ${
                                  isChecked ? 'translate-x-3.5' : 'translate-x-0'
                                }`}
                              />
                            </button>
                          </div>

                          <div className="col-span-5 font-semibold text-zinc-200 truncate">
                            {season.name || `Saison ${season.seasonNumber}`}
                          </div>

                          <div className="col-span-2 text-center text-zinc-500 font-mono text-[11px]">
                            {season.episodeCount || 10}
                          </div>

                          <div className="col-span-3 text-right">
                            {isAvailable ? (
                              <span className="inline-block px-2 py-0.5 rounded text-[9px] font-bold font-mono bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                                Dispo
                              </span>
                            ) : isPending ? (
                              <span className="inline-block px-2 py-0.5 rounded text-[9px] font-bold font-mono bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                En cours
                              </span>
                            ) : (
                              <span className="inline-block px-2 py-0.5 rounded text-[9px] font-bold font-mono bg-[#111113] text-zinc-500 border border-zinc-800">
                                Manquante
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Auto-request future seasons toggle */}
                <div className="flex items-center justify-between p-3 rounded-xl bg-[#09090b] border border-zinc-800">
                  <div className="space-y-0.5 pr-3">
                    <span className="text-xs font-semibold text-zinc-200 block">
                      Suivre les nouvelles saisons
                    </span>
                    <span className="text-[11px] text-zinc-500 block">
                      Demande automatiquement les futures saisons dès leur sortie.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAutoRequestNewSeasons(!autoRequestNewSeasons)}
                    className={`w-8 h-4.5 flex items-center rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
                      autoRequestNewSeasons ? 'bg-emerald-500' : 'bg-zinc-800'
                    }`}
                  >
                    <div
                      className={`bg-white w-3.5 h-3.5 rounded-full transform transition-transform ${
                        autoRequestNewSeasons ? 'translate-x-3.5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>
            )}

            {/* Options Grid */}
            <div className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {/* Dossier racine */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="req-root-folder" className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 font-mono flex items-center gap-1.5">
                      <Folder size={11} className="text-zinc-400" /> {t('requestModal.rootFolder')}
                    </label>
                    {selectedFolderInfo?.freeSpaceFormatted && (
                      <span className="text-[10px] font-mono font-bold text-emerald-400 inline-flex items-center gap-1 shrink-0">
                        <HardDrive size={10} />
                        {selectedFolderInfo.freeSpaceFormatted}
                      </span>
                    )}
                  </div>
                  <select
                    id="req-root-folder"
                    value={rootFolder}
                    onChange={(e) => setRootFolder(e.target.value)}
                    className="w-full bg-[#09090b] border border-zinc-800 focus:border-zinc-500 rounded-xl px-3 py-2 text-xs text-zinc-200 outline-none cursor-pointer font-mono truncate"
                  >
                    {folderList.map((f) => (
                      <option key={f.path} value={f.path}>
                        {f.path}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Profil de qualité */}
                <div className="space-y-1.5">
                  <label htmlFor="req-quality-profile" className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 font-mono flex items-center gap-1.5">
                    <Sliders size={11} className="text-zinc-400" /> {t('requestModal.qualityProfile')}
                  </label>
                  <select
                    id="req-quality-profile"
                    value={qualityProfile}
                    onChange={(e) => setQualityProfile(e.target.value)}
                    className="w-full bg-[#09090b] border border-zinc-800 focus:border-zinc-500 rounded-xl px-3 py-2 text-xs text-zinc-200 outline-none cursor-pointer"
                  >
                    {availableQualityProfiles.map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Demander en tant que */}
              {users && users.length > 0 && (
                <div className="space-y-1.5">
                  <label htmlFor="req-as-user" className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 font-mono flex items-center gap-1.5">
                    <UserIcon size={11} className="text-zinc-400" /> {t('requestModal.requestAs')}
                  </label>
                  <select
                    id="req-as-user"
                    value={requestAsUserId}
                    onChange={(e) => setRequestAsUserId(e.target.value)}
                    className="w-full bg-[#09090b] border border-zinc-800 focus:border-zinc-500 rounded-xl px-3 py-2 text-xs text-zinc-200 outline-none cursor-pointer"
                  >
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.username} ({u.email || u.role})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="pt-4 border-t border-zinc-800 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-[#09090b] hover:bg-zinc-900 text-zinc-300 hover:text-white font-semibold text-xs border border-zinc-800 transition-colors cursor-pointer"
              >
                Annuler
              </button>

              <button
                type="submit"
                disabled={isSubmitting || (!isMovie && selectedSeasons.length === 0)}
                className="px-5 py-2 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 disabled:bg-zinc-800 disabled:text-zinc-500 font-bold text-xs flex items-center gap-2 transition-colors cursor-pointer"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="animate-spin" size={13} />
                    <span>Transmission...</span>
                  </>
                ) : (
                  <>
                    <Check size={13} strokeWidth={3} />
                    <span>
                      {!isMovie
                        ? `Demander ${selectedSeasons.length} saison${selectedSeasons.length > 1 ? 's' : ''}`
                        : 'Confirmer la demande'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </form>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
