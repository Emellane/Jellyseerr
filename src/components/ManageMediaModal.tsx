import React, { useState, useEffect, useRef } from 'react';
import { useI18n } from '../i18n';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap';
import { getApiErrorMessage } from '../lib/apiError';
import { motion, AnimatePresence } from 'motion/react';
import {
  X,
  HardDrive,
  Trash2,
  RotateCcw,
  Loader2,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  AlertTriangle,
  Server,
} from 'lucide-react';
import { MediaItem, AppSettings } from '../types';

interface ManageMediaModalProps {
  isOpen: boolean;
  onClose: () => void;
  media: MediaItem | null;
  settings: AppSettings;
  onMediaUpdated?: () => void;
}

export default function ManageMediaModal({
  isOpen,
  onClose,
  media,
  settings,
  onMediaUpdated,
}: ManageMediaModalProps) {
  const { t } = useI18n();
  const [loadingAction, setLoadingAction] = useState<'deleteAgent' | 'resetRequest' | null>(null);
  const [confirmAction, setConfirmAction] = useState<'deleteAgent' | 'resetRequest' | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useDialogFocusTrap(isOpen, dialogRef);

  const clearFeedbackTimer = () => {
    if (feedbackTimerRef.current !== null) {
      clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (isOpen) {
      clearFeedbackTimer();
      setConfirmAction(null);
      setFeedback(null);
    }
    return clearFeedbackTimer;
  }, [isOpen, media?.id]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !media) return null;

  const isMovie = media.type === 'movie';
  const serviceName = isMovie ? 'Radarr' : 'Sonarr';
  const agentUrl = isMovie ? settings.radarrUrl : settings.sonarrUrl;
  const releaseYear = media.releaseDate ? media.releaseDate.split('-')[0] : null;

  const openExternal = (rawUrl: string | undefined, label: string) => {
    if (rawUrl && rawUrl.trim().length > 0) {
      let url = rawUrl.trim();
      if (!url.startsWith('http://') && !url.startsWith('https://')) {
        url = 'http://' + url;
      }
      window.open(url, '_blank', 'noopener,noreferrer');
    } else {
      setFeedback({
        type: 'error',
        message: `L'URL de ${label} n'est pas configurée dans les paramètres.`,
      });
      clearFeedbackTimer();
      feedbackTimerRef.current = setTimeout(() => {
        feedbackTimerRef.current = null;
        setFeedback(null);
      }, 4000);
    }
  };

  const openInAgent = async () => {
    if (!agentUrl || !agentUrl.trim()) {
      openExternal(undefined, serviceName);
      return;
    }
    const cleanBase = agentUrl.trim().replace(/\/+$/, '');
    const withProto = /^https?:\/\//i.test(cleanBase) ? cleanBase : `http://${cleanBase}`;
    const rawTmdb = String(media.tmdbId || media.id || '').replace(/^(movie_|tv_|jellyfin_|radarr_|sonarr_)/, '').trim();
    const numericTmdb = /^\d+$/.test(rawTmdb) ? rawTmdb : '';

    // Open popup synchronously inside user click so popup blockers don't block it
    // (do not pass 'noopener' here because it forces window.open to return null)
    const popup = window.open('about:blank', '_blank');
    if (popup) {
      popup.opener = null;
    }
    try {
      const params = new URLSearchParams({
        type: media.type,
        tmdbId: numericTmdb,
        tvdbId: media.tvdbId ? String(media.tvdbId) : '',
        title: media.title || '',
      });
      const res = await fetch(`/api/media/manage/external-url?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        if (data?.url) {
          if (popup) popup.location.href = data.url;
          else window.open(data.url, '_blank', 'noopener,noreferrer');
          return;
        }
      }
    } catch {
      // Fallback below
    }
    const fallbackUrl =
      isMovie && numericTmdb
        ? `${withProto}/movie/${numericTmdb}`
        : !isMovie && media.tvdbId
        ? `${withProto}/add/new?term=${encodeURIComponent(`tvdb:${media.tvdbId}`)}`
        : media.title
        ? `${withProto}/add/new?term=${encodeURIComponent(media.title)}`
        : withProto;
    if (popup) popup.location.href = fallbackUrl;
    else window.open(fallbackUrl, '_blank', 'noopener,noreferrer');
  };

  const openInJellyfin = async () => {
    if (!settings.jellyfinUrl || !settings.jellyfinUrl.trim()) {
      openExternal(undefined, 'Jellyfin');
      return;
    }
    const base = settings.jellyfinUrl.trim().replace(/\/+$/, '');
    const withProto = /^https?:\/\//i.test(base) ? base : `http://${base}`;
    if (media.jellyfinId) {
      openExternal(`${withProto}/web/index.html#!/details?id=${encodeURIComponent(media.jellyfinId)}`, 'Jellyfin');
      return;
    }
    const rawTmdb = String(media.tmdbId || media.id || '').replace(/^(movie_|tv_|jellyfin_|radarr_|sonarr_)/, '').trim();
    const numericTmdb = /^\d+$/.test(rawTmdb) ? rawTmdb : '';

    // Open popup synchronously inside user click so popup blockers don't block it
    const popup = window.open('about:blank', '_blank');
    if (popup) {
      popup.opener = null;
    }
    try {
      const params = new URLSearchParams({
        service: 'jellyfin',
        type: media.type,
        tmdbId: numericTmdb,
        tvdbId: media.tvdbId ? String(media.tvdbId) : '',
        jellyfinId: media.jellyfinId ? String(media.jellyfinId) : '',
        title: media.title || '',
      });
      const res = await fetch(`/api/media/manage/external-url?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        if (data?.url) {
          if (popup) popup.location.href = data.url;
          else window.open(data.url, '_blank', 'noopener,noreferrer');
          return;
        }
      }
    } catch {
      // Fallback below
    }
    const fallbackUrl = media.title
      ? `${withProto}/web/index.html#!/search.html?query=${encodeURIComponent(media.title)}`
      : withProto;
    if (popup) popup.location.href = fallbackUrl;
    else window.open(fallbackUrl, '_blank', 'noopener,noreferrer');
  };

  const handleDeleteFromAgent = async () => {
    if (confirmAction !== 'deleteAgent') {
      setConfirmAction('deleteAgent');
      return;
    }

    setLoadingAction('deleteAgent');
    setFeedback(null);

    try {
      const res = await fetch('/api/media/manage/delete-agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mediaId: media.id,
          title: media.title,
          type: media.type,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setFeedback({
          type: 'success',
          message: data.message || `Contenu supprimé de ${serviceName} avec succès.`,
        });
        setConfirmAction(null);
        if (onMediaUpdated) onMediaUpdated();
        clearFeedbackTimer();
        feedbackTimerRef.current = setTimeout(() => {
          feedbackTimerRef.current = null;
          setFeedback(null);
          onClose();
        }, 1400);
      } else {
        setFeedback({
          type: 'error',
          message: getApiErrorMessage(data, `Échec de la suppression dans ${serviceName}.`),
        });
      }
    } catch {
      setFeedback({
        type: 'error',
        message: 'Erreur lors de la communication avec le serveur.',
      });
    } finally {
      setLoadingAction(null);
    }
  };

  const handleResetRequest = async () => {
    if (confirmAction !== 'resetRequest') {
      setConfirmAction('resetRequest');
      return;
    }

    setLoadingAction('resetRequest');
    setFeedback(null);

    try {
      const res = await fetch('/api/media/manage/reset-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mediaId: media.id,
          title: media.title,
          type: media.type,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setFeedback({
          type: 'success',
          message: data.message || 'Demande réinitialisée avec succès.',
        });
        setConfirmAction(null);
        if (onMediaUpdated) onMediaUpdated();
        clearFeedbackTimer();
        feedbackTimerRef.current = setTimeout(() => {
          feedbackTimerRef.current = null;
          setFeedback(null);
          onClose();
        }, 1400);
      } else {
        setFeedback({
          type: 'error',
          message: getApiErrorMessage(data, 'Échec de la réinitialisation de la demande.'),
        });
      }
    } catch {
      setFeedback({
        type: 'error',
        message: 'Erreur lors de la réinitialisation.',
      });
    } finally {
      setLoadingAction(null);
    }
  };

  return (
    <AnimatePresence>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <motion.div
          ref={dialogRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label={`${t('manageModal.title')} - ${media.title}`}
          initial={{ opacity: 0, scale: 0.96, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 8 }}
          transition={{ duration: 0.18 }}
          className="relative w-full max-w-md bg-[#111113] border border-zinc-800 rounded-2xl shadow-2xl shadow-black/90 text-left overflow-hidden"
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
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">
                    Gérer {isMovie ? 'le film' : 'la série'}
                  </span>
                  {releaseYear && (
                    <span className="px-1.5 py-0.2 rounded bg-[#111113] border border-zinc-800 text-[10px] font-mono text-zinc-400">
                      {releaseYear}
                    </span>
                  )}
                </div>
                <h3 className="text-sm font-bold text-white truncate mt-0.5">{media.title}</h3>
              </div>
            </div>

            <button
              onClick={onClose}
              className="p-1.5 rounded-lg bg-[#111113] border border-zinc-800 text-zinc-400 hover:text-white hover:border-zinc-600 transition-colors cursor-pointer shrink-0"
              title="Fermer"
            >
              <X size={16} />
            </button>
          </div>

          <div className="p-5 space-y-5">
            {/* Feedback Banner */}
            {feedback && (
              <motion.div
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                className={`p-3 rounded-xl border text-xs font-medium flex items-center gap-2.5 ${
                  feedback.type === 'success'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                }`}
              >
                {feedback.type === 'success' ? (
                  <CheckCircle2 size={15} className="shrink-0 text-emerald-400" />
                ) : (
                  <AlertCircle size={15} className="shrink-0 text-rose-400" />
                )}
                <span>{feedback.message}</span>
              </motion.div>
            )}

            {/* Section 1: Services externes */}
            <div className="space-y-2.5">
              <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">
                Accès rapide
              </p>

              <div className="grid grid-cols-1 gap-2">
                <button
                  type="button"
                  onClick={openInAgent}
                  className="w-full py-2.5 px-3.5 rounded-xl bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-200 hover:text-white font-semibold text-xs flex items-center justify-between transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    <HardDrive size={15} className="text-zinc-400" />
                    <span>Ouvrir dans {serviceName}</span>
                  </span>
                  <ExternalLink size={13} className="text-zinc-500" />
                </button>

                {settings.jellyfinEnabled && settings.jellyfinUrl && (
                  <button
                    type="button"
                    onClick={openInJellyfin}
                    className="w-full py-2.5 px-3.5 rounded-xl bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-200 hover:text-white font-semibold text-xs flex items-center justify-between transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <Server size={15} className="text-zinc-400" />
                      <span>Ouvrir dans Jellyfin</span>
                    </span>
                    <ExternalLink size={13} className="text-zinc-500" />
                  </button>
                )}
              </div>
            </div>

            {/* Section 2: Actions destructives */}
            <div className="space-y-3 pt-4 border-t border-zinc-800/80">
              <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                <AlertTriangle size={11} className="text-rose-400" />
                Zone avancée
              </p>

              {/* Supprimer de Radarr / Sonarr */}
              <div className="bg-[#09090b] border border-zinc-800 rounded-xl p-3.5 space-y-2.5">
                <div className="space-y-0.5">
                  <p className="text-xs font-bold text-white">Supprimer de {serviceName}</p>
                  <p className="text-[11px] text-zinc-500 leading-relaxed">
                    Supprime définitivement ce contenu et ses fichiers associés dans {serviceName}.
                  </p>
                </div>

                {confirmAction === 'deleteAgent' ? (
                  <div className="flex items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={handleDeleteFromAgent}
                      disabled={loadingAction !== null}
                      className="flex-1 py-2 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {loadingAction === 'deleteAgent' ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <Trash2 size={13} />
                      )}
                      <span>Confirmer la suppression</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmAction(null)}
                      className="px-3 py-2 rounded-lg bg-[#111113] hover:bg-zinc-900 border border-zinc-800 text-zinc-300 text-xs font-semibold cursor-pointer"
                    >
                      Annuler
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={handleDeleteFromAgent}
                    disabled={loadingAction !== null}
                    className="w-full py-2 px-3 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-300 font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 size={13} />
                    <span>Supprimer de {serviceName}</span>
                  </button>
                )}
              </div>

              {/* Réinitialiser la demande */}
              <div className="bg-[#09090b] border border-zinc-800 rounded-xl p-3.5 space-y-2.5">
                <div className="space-y-0.5">
                  <p className="text-xs font-bold text-white">Réinitialiser la demande</p>
                  <p className="text-[11px] text-zinc-500 leading-relaxed">
                    Efface l'historique et les demandes liées à ce titre. Les données Jellyfin seront recréées au prochain scan.
                  </p>
                </div>

                {confirmAction === 'resetRequest' ? (
                  <div className="flex items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={handleResetRequest}
                      disabled={loadingAction !== null}
                      className="flex-1 py-2 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {loadingAction === 'resetRequest' ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <RotateCcw size={13} />
                      )}
                      <span>Confirmer la réinitialisation</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmAction(null)}
                      className="px-3 py-2 rounded-lg bg-[#111113] hover:bg-zinc-900 border border-zinc-800 text-zinc-300 text-xs font-semibold cursor-pointer"
                    >
                      Annuler
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={handleResetRequest}
                    disabled={loadingAction !== null}
                    className="w-full py-2 px-3 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-300 font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <RotateCcw size={13} />
                    <span>Réinitialiser la demande</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
