import React, { useState, useEffect, useRef } from 'react';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap';
import { motion, AnimatePresence } from 'motion/react';
import { X, Check, Loader2, Folder, UserCheck, Tag, ShieldCheck, CheckSquare, Square, Layers, Sparkles, HardDrive } from 'lucide-react';
import { CollectionItem, User, RootFolderInfo } from '../types';
import { useI18n } from '../i18n';
import { getApiErrorMessage } from '../lib/apiError';

interface RequestCollectionModalProps {
  isOpen: boolean;
  collection: CollectionItem | null;
  onClose: () => void;
  onRequestSubmitted: () => void;
  movieFolders: (string | RootFolderInfo)[];
  users: User[];
  currentUser: User | null;
  triggerNotification: (type: 'success' | 'error', message: string) => void;
}

export const RequestCollectionModal: React.FC<RequestCollectionModalProps> = ({
  isOpen,
  collection,
  onClose,
  onRequestSubmitted,
  movieFolders,
  users,
  currentUser,
  triggerNotification
}) => {
  const { t } = useI18n();
  const [selectedMovieIds, setSelectedMovieIds] = useState<number[]>([]);

  // Normalize movie folders definition (live Radarr folders only — no fake hardcoded paths or sizes)
  const rawFolders = movieFolders && movieFolders.length > 0 ? movieFolders : [];
  const folderList: RootFolderInfo[] = rawFolders.map((item) => {
    if (typeof item === 'string') {
      return { path: item, freeSpaceFormatted: '' };
    }
    return item;
  });

  const [rootFolder, setRootFolder] = useState<string>(folderList[0]?.path || '');
  const [requestedBy, setRequestedBy] = useState<string>('');
  const [customTags, setCustomTags] = useState<string>('');
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(isOpen, dialogRef);

  useEffect(() => {
    if (folderList.length > 0 && (!rootFolder || !folderList.some(f => f.path === rootFolder))) {
      setRootFolder(folderList[0].path);
    }
  }, [folderList, rootFolder]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const selectedFolderInfo = folderList.find(f => f.path === rootFolder) || folderList[0];

  useEffect(() => {
    if (currentUser) {
      setRequestedBy(currentUser.id);
    }
  }, [currentUser]);

  // When collection changes or modal opens, auto-select missing movies
  useEffect(() => {
    if (collection && collection.parts) {
      const missingIds = collection.parts
        .filter(p => p.status !== 'available' && p.status !== 'pending' && p.status !== 'requested' && p.status !== 'approved' && p.status !== 'downloading')
        .map(p => p.tmdbId);
      setSelectedMovieIds(missingIds);
    } else {
      setSelectedMovieIds([]);
    }
  }, [collection, isOpen]);

  if (!isOpen || !collection) return null;

  // Filter missing parts that can be requested
  const missingParts = collection.parts.filter(
    p => p.status !== 'available' && p.status !== 'pending' && p.status !== 'requested' && p.status !== 'approved' && p.status !== 'downloading'
  );

  const allSelected = missingParts.length > 0 && missingParts.every(p => selectedMovieIds.includes(p.tmdbId));

  const handleToggleSelectAll = () => {
    if (allSelected) {
      setSelectedMovieIds([]);
    } else {
      setSelectedMovieIds(missingParts.map(p => p.tmdbId));
    }
  };

  const handleToggleMovie = (tmdbId: number) => {
    if (selectedMovieIds.includes(tmdbId)) {
      setSelectedMovieIds(selectedMovieIds.filter(id => id !== tmdbId));
    } else {
      setSelectedMovieIds([...selectedMovieIds, tmdbId]);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedMovieIds.length === 0) {
      triggerNotification('error', t('toast.collectionSelectOne'));
      return;
    }

    if (currentUser && currentUser.role !== 'admin' && currentUser.permissions?.canRequest === false) {
      triggerNotification('error', t('toast.permNoRequest'));
      return;
    }

    setIsSubmitting(true);
    let successCount = 0;
    let failCount = 0;
    let abortMessage: string | null = null;

    const selectedParts = collection.parts.filter(p => selectedMovieIds.includes(p.tmdbId));

    // Resolve requested by object or string
    let requestByVal: any = currentUser?.username || 'Utilisateur';
    if (currentUser && currentUser.role === 'admin' && requestedBy) {
      const targetUser = users.find(u => u.id === requestedBy);
      if (targetUser) {
        requestByVal = {
          userId: targetUser.id,
          userName: targetUser.username
        };
      }
    }

    for (let i = 0; i < selectedParts.length; i++) {
      const part = selectedParts[i];
      try {
        const releaseYear = part.releaseDate ? part.releaseDate.substring(0, 4) : '2024';
        const res = await fetch('/api/requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mediaId: part.id,
            tmdbId: String(part.tmdbId),
            title: part.title,
            type: 'movie',
            posterUrl: part.posterUrl,
            posterPath: part.posterUrl,
            releaseDate: part.releaseDate || '2024-01-01',
            releaseYear,
            qualityProfile: 'HD-1080p',
            ...(rootFolder ? { rootFolder } : {}),
            requestedBy: requestByVal,
            tags: customTags ? customTags.split(',').map(t => t.trim()).filter(Boolean) : undefined
          })
        });

        if (res.ok) {
          successCount++;
        } else {
          failCount++;
          if (res.status === 403) {
            // Permission denied: stop hammering the endpoint for every remaining movie.
            const data = await res.json().catch(() => null);
            abortMessage = getApiErrorMessage(data, t('toast.collectionSubmitError'));
            failCount += selectedParts.length - i - 1;
            break;
          }
        }
      } catch (err) {
        console.error(`Erreur lors de la demande pour ${part.title}:`, err);
        failCount++;
      }
    }

    setIsSubmitting(false);

    if (abortMessage && successCount === 0) {
      triggerNotification('error', abortMessage);
      return;
    }

    if (successCount > 0) {
      if (failCount > 0) {
        triggerNotification(
          'error',
          `${successCount} film(s) de la saga "${collection.name}" demandé(s), ${failCount} échec(s).`
        );
      } else {
        triggerNotification(
          'success',
          `${successCount} film(s) de la saga "${collection.name}" ont été demandé(s) avec succès !`
        );
      }
      onRequestSubmitted();
      onClose();
    } else {
      triggerNotification(
        'error',
        failCount > 0
          ? `${t('toast.collectionSubmitError')} (${failCount} échec(s))`
          : t('toast.collectionSubmitError')
      );
    }
  };

  const isAdmin = currentUser?.role === 'admin';

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        {/* Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="absolute inset-0 bg-black/85 backdrop-blur-md"
        />

        {/* Modal Container */}
        <motion.div
          ref={dialogRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label={collection.name}
          initial={{ scale: 0.95, y: 20, opacity: 0 }}
          animate={{ scale: 1, y: 0, opacity: 1 }}
          exit={{ scale: 0.95, y: 20, opacity: 0 }}
          className="relative w-full max-w-2xl bg-[#111113] border border-zinc-800 rounded-2xl p-6 shadow-2xl z-10 text-left flex flex-col max-h-[90vh] overflow-hidden"
        >
          {/* Header */}
          <div className="flex items-start justify-between pb-4 border-b border-zinc-800">
            <div className="space-y-1">
              <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-300 flex items-center gap-1.5">
                <Layers size={13} /> Demande de saga groupée
              </span>
              <h3 className="text-lg font-extrabold text-white tracking-tight flex items-center gap-2">
                Demander la collection : <span className="text-zinc-200">{collection.name}</span>
              </h3>
              <p className="text-xs text-gray-400">
                Sélectionnez les films de la saga à envoyer sur Radarr / votre serveur.
              </p>
            </div>
            <button
              onClick={onClose}
              className="text-gray-500 hover:text-white p-1 rounded-lg hover:bg-zinc-800 transition-all cursor-pointer"
            >
              <X size={20} />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto py-4 space-y-5 pr-1">
            {/* Auto-approve Notice Banner */}
            <div className="p-3.5 rounded-xl bg-zinc-900 border border-zinc-700 flex items-center gap-3 text-xs text-zinc-200">
              <ShieldCheck size={18} className="text-zinc-300 shrink-0" />
              <span>
                <strong>Information :</strong> {isAdmin ? "En tant qu'administrateur, cette demande sera validée et traitée automatiquement." : "Cette demande sera validée automatiquement si l'auto-approbation est active."}
              </span>
            </div>

            {/* Select All Toggle Bar */}
            <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-[#09090b] border border-zinc-800">
              <button
                type="button"
                onClick={handleToggleSelectAll}
                disabled={missingParts.length === 0}
                className="flex items-center gap-2 text-xs font-bold text-gray-200 hover:text-white transition-colors cursor-pointer disabled:opacity-50"
              >
                {allSelected ? (
                  <CheckSquare size={16} className="text-zinc-300" />
                ) : (
                  <Square size={16} className="text-gray-500" />
                )}
                <span>Sélectionner tous les films manquants ({missingParts.length})</span>
              </button>

              <span className="text-[11px] font-mono text-gray-400">
                {selectedMovieIds.length} sur {collection.parts.length} sélectionné(s)
              </span>
            </div>

            {/* List of movies in collection */}
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {collection.parts.map((part) => {
                const isAvailable = part.status === 'available';
                const isRequested = ['pending', 'requested', 'approved', 'downloading'].includes(part.status);
                const isDisabled = isAvailable || isRequested;
                const isChecked = selectedMovieIds.includes(part.tmdbId) || isDisabled;
                const releaseYear = part.releaseDate ? part.releaseDate.substring(0, 4) : 'N/A';

                return (
                  <div
                    key={part.id}
                    onClick={() => !isDisabled && handleToggleMovie(part.tmdbId)}
                    className={`p-3 rounded-xl border flex items-center justify-between gap-3 transition-all ${
                      isDisabled
                        ? 'bg-[#09090b]/50 border-gray-850/50 opacity-60 cursor-not-allowed'
                        : isChecked
                        ? 'bg-zinc-900 border-zinc-700 cursor-pointer shadow-sm'
                        : 'bg-[#09090b] border-zinc-800 hover:border-gray-700 cursor-pointer'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        disabled={isDisabled}
                        onChange={() => !isDisabled && handleToggleMovie(part.tmdbId)}
                        className="rounded border-zinc-700 bg-zinc-900 accent-white h-4 w-4 cursor-pointer disabled:cursor-not-allowed"
                      />

                      {/* Poster thumbnail */}
                      <img
                        src={part.posterUrl}
                        alt={part.title}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="w-9 h-13 object-cover rounded-md border border-zinc-800 shrink-0"
                      />

                      {/* Details */}
                      <div className="truncate text-left">
                        <h4 className="text-xs font-bold text-white truncate leading-snug">{part.title}</h4>
                        <span className="text-[10px] text-gray-500 font-mono block">{releaseYear}</span>
                      </div>
                    </div>

                    {/* Status Pill */}
                    <div className="shrink-0">
                      {isAvailable ? (
                        <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-[10px] font-bold font-mono uppercase tracking-wider flex items-center gap-1">
                          <Check size={12} /> Disponible
                        </span>
                      ) : isRequested ? (
                        <span className="px-2.5 py-1 rounded-lg bg-zinc-800/80 border border-zinc-700 text-zinc-200 text-[10px] font-bold font-mono uppercase tracking-wider flex items-center gap-1">
                          <Check size={12} /> Demandé
                        </span>
                      ) : (
                        <span className="px-2.5 py-1 rounded-lg bg-zinc-800 border border-gray-700 text-gray-400 text-[10px] font-bold font-mono uppercase tracking-wider">
                          Non demandé
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Advanced Options Accordion */}
            <div className="border border-zinc-800 rounded-xl bg-[#09090b] overflow-hidden">
              <button
                type="button"
                onClick={() => setShowAdvanced(!showAdvanced)}
                className="w-full px-4 py-3 flex items-center justify-between text-xs font-bold text-gray-300 hover:text-white transition-colors cursor-pointer select-none"
              >
                <span className="flex items-center gap-2">
                  <Folder size={14} className="text-zinc-300" /> Options avancées
                </span>
                <span className="text-[10px] text-zinc-300 font-mono uppercase">
                  {showAdvanced ? 'Masquer -' : 'Afficher +'}
                </span>
              </button>

              {showAdvanced && (
                <div className="p-4 border-t border-zinc-800 space-y-4 bg-[#09090b]">
                  {/* Root Folder */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label htmlFor="rcm-root-folder" className="text-[10px] uppercase font-bold text-gray-400 font-mono flex items-center gap-1.5">
                        <Folder size={12} className="text-zinc-300" /> Dossier racine de destination
                      </label>
                      {selectedFolderInfo?.freeSpaceFormatted && (
                        <span className="text-[10px] font-mono font-bold text-emerald-400 bg-emerald-500/10 border border-emerald-500/25 px-1.5 py-0.5 rounded flex items-center gap-1">
                          <HardDrive size={10} className="text-emerald-400" />
                          {selectedFolderInfo.freeSpaceFormatted}
                        </span>
                      )}
                    </div>
                    <select
                      id="rcm-root-folder"
                      value={rootFolder}
                      disabled={folderList.length === 0}
                      onChange={(e) => setRootFolder(e.target.value)}
                      className="w-full bg-[#09090b] border border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono text-gray-300 focus:outline-none focus:border-zinc-400 cursor-pointer disabled:opacity-60"
                    >
                      {folderList.length === 0 ? (
                        <option value="">{t('common.loading')}</option>
                      ) : (
                        folderList.map((f) => (
                          <option key={f.path} value={f.path}>
                            {f.path} {f.freeSpaceFormatted ? `(${f.freeSpaceFormatted})` : ''}
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  {/* Destination Drive Space Card */}
                  {selectedFolderInfo && (
                    <div className="p-2.5 rounded-lg bg-[#09090b] border border-zinc-800 flex items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2 overflow-hidden">
                        <div className="p-1.5 rounded bg-zinc-800/80 border border-zinc-700 text-zinc-300 shrink-0">
                          <HardDrive size={14} />
                        </div>
                        <div className="min-w-0 text-left">
                          <p className="text-[9px] text-gray-400 uppercase font-mono font-semibold">Lecteur cible</p>
                          <p className="text-xs font-mono text-gray-200 truncate">{selectedFolderInfo.path}</p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-[9px] text-gray-400 font-mono">Espace libre</p>
                        <span className="text-xs font-bold font-mono text-emerald-400">
                          {selectedFolderInfo.freeSpaceFormatted || 'Disponible'}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Tags */}
                  <div className="space-y-1.5">
                    <label htmlFor="rcm-tags" className="text-[10px] uppercase font-bold text-gray-400 font-mono flex items-center gap-1.5">
                      <Tag size={12} /> Tags à appliquer (séparés par des virgules)
                    </label>
                    <input
                      id="rcm-tags"
                      type="text"
                      placeholder="ex: marvel, saga, 4k"
                      value={customTags}
                      onChange={(e) => setCustomTags(e.target.value)}
                      className="w-full bg-[#09090b] border border-zinc-800 rounded-lg px-3 py-2 text-xs text-gray-300 focus:outline-none focus:border-zinc-400 font-mono"
                    />
                  </div>

                  {/* Requester User (Admin only) */}
                  {currentUser?.role === 'admin' && users && users.length > 0 && (
                    <div className="space-y-1.5">
                      <label htmlFor="rcm-user" className="text-[10px] uppercase font-bold text-gray-400 font-mono flex items-center gap-1.5">
                        <UserCheck size={12} /> Utilisateur demandeur
                      </label>
                      <select
                        id="rcm-user"
                        value={requestedBy}
                        onChange={(e) => setRequestedBy(e.target.value)}
                        className="w-full bg-[#09090b] border border-zinc-800 rounded-lg px-3 py-2 text-xs text-gray-300 focus:outline-none focus:border-zinc-400 cursor-pointer"
                      >
                        {users.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.username} ({u.role})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-end gap-3 pt-3 border-t border-zinc-800">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl bg-[#111113] border border-zinc-800 text-xs font-semibold text-gray-300 hover:bg-zinc-800 transition-all cursor-pointer"
              >
                Annuler
              </button>

              <button
                type="submit"
                disabled={isSubmitting || selectedMovieIds.length === 0}
                className="px-5 py-2.5 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 text-zinc-950 text-xs font-bold tracking-wide transition-all shadow-lg cursor-pointer flex items-center gap-2"
              >
                {isSubmitting ? (
                  <Loader2 className="animate-spin" size={14} />
                ) : (
                  <Sparkles size={14} />
                )}
                <span>
                  {isSubmitting
                    ? 'Envoi des demandes...'
                    : selectedMovieIds.length === 1
                    ? 'Demander le film (1)'
                    : `Demander les films (${selectedMovieIds.length})`}
                </span>
              </button>
            </div>
          </form>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
