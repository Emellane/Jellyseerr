import React from 'react';
import {
  Check,
  CheckCircle,
  Clock,
  Download,
  AlertTriangle,
  X,
  PieChart,
} from 'lucide-react';
import { useI18n } from '../i18n';

export type UnifiedMediaStatus =
  | 'available'
  | 'partially_available'
  | 'downloading'
  | 'error'
  | 'pending'
  | 'requested'
  | 'approved'
  | 'declined'
  | 'none';

interface StatusMeta {
  labelKey: string;
  fallbackLabel: string;
  pillClass: string;
  dotClass: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>;
}

const STATUS_META: Record<Exclude<UnifiedMediaStatus, 'none'>, StatusMeta> = {
  available: {
    labelKey: 'status.available',
    fallbackLabel: 'Disponible',
    pillClass: 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300',
    dotClass: 'bg-emerald-500 border-emerald-300/50 text-white shadow-emerald-950/80',
    icon: CheckCircle,
  },
  partially_available: {
    labelKey: 'status.partial',
    fallbackLabel: 'Partiellement disponible',
    pillClass: 'bg-amber-500/15 border-amber-500/35 text-amber-300',
    dotClass: 'bg-amber-500 border-amber-300/60 text-zinc-950',
    icon: PieChart,
  },
  downloading: {
    labelKey: 'status.downloading',
    fallbackLabel: 'Téléchargement',
    pillClass: 'bg-blue-500/15 border-blue-500/35 text-blue-300',
    dotClass: 'bg-blue-500 border-blue-300/50 text-white',
    icon: Download,
  },
  error: {
    labelKey: 'status.error',
    fallbackLabel: 'Erreur / Bloqué',
    pillClass: 'bg-rose-500/15 border-rose-500/35 text-rose-300',
    dotClass: 'bg-rose-500 border-rose-300/50 text-white',
    icon: AlertTriangle,
  },
  pending: {
    labelKey: 'status.pending',
    fallbackLabel: 'En attente',
    pillClass: 'bg-amber-500/10 border-amber-500/30 text-amber-200',
    dotClass: 'bg-zinc-900/95 border-zinc-600 text-amber-300',
    icon: Clock,
  },
  requested: {
    labelKey: 'status.requested',
    fallbackLabel: 'Demandé',
    pillClass: 'bg-zinc-800/90 border-zinc-700 text-zinc-200',
    dotClass: 'bg-zinc-900/95 border-zinc-600 text-zinc-200',
    icon: Clock,
  },
  approved: {
    labelKey: 'status.approved',
    fallbackLabel: 'Approuvée',
    pillClass: 'bg-zinc-800/90 border-zinc-700 text-zinc-200',
    dotClass: 'bg-zinc-900/95 border-zinc-600 text-zinc-100',
    icon: Check,
  },
  declined: {
    labelKey: 'status.declined',
    fallbackLabel: 'Refusée',
    pillClass: 'bg-rose-500/10 border-rose-500/30 text-rose-300',
    dotClass: 'bg-rose-600 border-rose-400/50 text-white',
    icon: X,
  },
};

export function formatStorageGo(bytes?: number | null): string | null {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return null;
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1024) return `${(gb / 1024).toFixed(1)} To`;
  if (gb >= 10) return `${Math.round(gb)} Go`;
  if (gb >= 1) return `${gb.toFixed(1)} Go`;
  const mb = bytes / (1024 * 1024);
  return `${Math.round(mb)} Mo`;
}

export const StatusPill: React.FC<{
  status?: string;
  progress?: number;
  className?: string;
}> = ({ status, progress, className = '' }) => {
  const { t } = useI18n();
  if (!status || status === 'none') return null;
  const meta = STATUS_META[status as Exclude<UnifiedMediaStatus, 'none'>] || STATUS_META.approved;
  const Icon = meta.icon;
  const label = t(meta.labelKey) || meta.fallbackLabel;

  return (
    <span
      className={`px-2 py-0.5 rounded-md border font-mono font-bold text-[10px] inline-flex items-center gap-1 whitespace-nowrap ${meta.pillClass} ${className}`}
    >
      <Icon size={11} className="shrink-0" />
      <span>
        {label}
        {status === 'downloading' && progress !== undefined && progress > 0 ? ` ${progress}%` : ''}
      </span>
    </span>
  );
};

export const StatusDot: React.FC<{
  status?: string;
  className?: string;
}> = ({ status, className = '' }) => {
  const { t } = useI18n();
  if (!status || status === 'none') return null;
  const meta = STATUS_META[status as Exclude<UnifiedMediaStatus, 'none'>];
  if (!meta) return null;
  const Icon = meta.icon;
  const label = t(meta.labelKey) || meta.fallbackLabel;

  return (
    <span
      title={label}
      aria-label={label}
      className={`w-6 h-6 rounded-full border shadow-lg flex items-center justify-center shrink-0 ${meta.dotClass} ${className}`}
    >
      <Icon size={12} strokeWidth={2.5} />
    </span>
  );
};
