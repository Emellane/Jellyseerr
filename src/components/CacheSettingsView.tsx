import React, { useState, useEffect } from 'react';
import { getApiErrorMessage } from '../lib/apiError';
import {
  Database,
  Trash2,
  RefreshCw,
  HardDrive,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Server,
  Key,
  Activity,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n';

export interface CacheStatItem {
  id: string;
  name: string;
  hits: number;
  misses: number;
  totalKeys: number;
  keySizeFormatted: string;
  valueSizeFormatted: string;
  rawKeySize?: number;
  rawValueSize?: number;
}

interface ToastState {
  type: 'success' | 'error';
  message: string;
}

export function CacheSettingsView() {
  const { t, locale, lang } = useI18n();
  const [caches, setCaches] = useState<CacheStatItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [clearingId, setClearingId] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState<boolean>(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  useEffect(() => {
    if (!confirmClearAll) return;
    const timer = setTimeout(() => setConfirmClearAll(false), 4000);
    return () => clearTimeout(timer);
  }, [confirmClearAll]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const fetchCacheStats = async (silent = false) => {
    if (!silent) setIsLoading(true);
    else setIsRefreshing(true);
    try {
      const res = await fetch('/api/cache/stats');
      if (res.ok) {
        const data = await res.json();
        if (data.caches) {
          setCaches(data.caches);
        }
      }
    } catch (err) {
      console.error('Error fetching cache stats:', err);
    } finally {
      if (!silent) setIsLoading(false);
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    fetchCacheStats();
    const interval = setInterval(() => {
      if (!document.hidden) {
        fetchCacheStats(true);
      }
    }, 5000);
    return () => clearInterval(interval);
  }, []);

  const handleClearCache = async (cacheId: string, name: string) => {
    setClearingId(cacheId);
    try {
      const res = await fetch(`/api/cache/clear/${cacheId}`, { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.success) {
        setToast({
          type: 'success',
          message:
            cacheId === 'all'
              ? 'Tous les caches ont été vidés avec succès.'
              : `Le cache « ${name} » a été vidé.`,
        });
        fetchCacheStats(true);
      } else {
        setToast({
          type: 'error',
          message: getApiErrorMessage(data, 'Erreur lors du vidage du cache.'),
        });
      }
    } catch {
      setToast({
        type: 'error',
        message: 'Erreur réseau lors du vidage du cache.',
      });
    } finally {
      setClearingId(null);
    }
  };

  const totalHits = caches.reduce((acc, c) => acc + c.hits, 0);
  const totalMisses = caches.reduce((acc, c) => acc + c.misses, 0);
  const totalKeys = caches.reduce((acc, c) => acc + c.totalKeys, 0);
  const hitRate =
    totalHits + totalMisses > 0 ? Math.round((totalHits / (totalHits + totalMisses)) * 100) : 0;

  return (
    <div className="space-y-5 text-left">
      {toast && (
        <div
          className={`fixed bottom-6 right-6 z-50 px-4 py-3 rounded-xl shadow-2xl border flex items-center gap-3 backdrop-blur-md ${
            toast.type === 'success'
              ? 'bg-[#111113]/95 border-emerald-500/40 text-emerald-300'
              : 'bg-[#111113]/95 border-rose-500/40 text-rose-300'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />
          ) : (
            <AlertCircle size={16} className="text-rose-400 shrink-0" />
          )}
          <span className="text-xs font-medium text-zinc-100">{toast.message}</span>
          <button
            onClick={() => setToast(null)}
            className="ml-1 text-zinc-500 hover:text-white transition-colors cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* 4-Column Cache KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[#111113] border border-zinc-800 rounded-xl px-4 py-3 flex items-center justify-between">
          <div>
            <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">Sources</p>
            <p className="text-xl font-bold text-white font-mono mt-0.5">{caches.length}</p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-[#09090b] border border-zinc-800 flex items-center justify-center text-zinc-400">
            <Database size={16} />
          </div>
        </div>

        <div className="bg-[#111113] border border-zinc-800 rounded-xl px-4 py-3 flex items-center justify-between">
          <div>
            <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">Hits</p>
            <p className="text-xl font-bold text-emerald-400 font-mono mt-0.5">
              {totalHits.toLocaleString(locale)}
            </p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-[#09090b] border border-zinc-800 flex items-center justify-center text-emerald-400">
            <CheckCircle2 size={16} />
          </div>
        </div>

        <div className="bg-[#111113] border border-zinc-800 rounded-xl px-4 py-3 flex items-center justify-between">
          <div>
            <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">{t('settings.cacheHitRate')}</p>
            <p className="text-xl font-bold text-white font-mono mt-0.5">{hitRate}%</p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-[#09090b] border border-zinc-800 flex items-center justify-center text-zinc-400">
            <Activity size={16} />
          </div>
        </div>

        <div className="bg-[#111113] border border-zinc-800 rounded-xl px-4 py-3 flex items-center justify-between">
          <div>
            <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">{t('settings.cacheKeysStored')}</p>
            <p className="text-xl font-bold text-white font-mono mt-0.5">
              {totalKeys.toLocaleString(locale)}
            </p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-[#09090b] border border-zinc-800 flex items-center justify-center text-zinc-400">
            <Key size={16} />
          </div>
        </div>
      </div>

      {/* Main Cache Panel */}
      <div className="bg-[#111113] border border-zinc-800 rounded-2xl overflow-hidden">
        <div className="p-5 border-b border-zinc-800 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-0.5">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <HardDrive size={15} className="text-zinc-300" />
              {t('settings.cacheTitle')}
            </h3>
            <p className="text-xs text-zinc-400">
              {t('settings.cacheSubtitle')}
            </p>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto">
            <button
              onClick={() => fetchCacheStats(true)}
              disabled={isRefreshing}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#09090b] hover:bg-zinc-900 text-zinc-200 border border-zinc-800 hover:border-zinc-600 transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={12} className={isRefreshing ? 'animate-spin' : ''} />
              <span>{t('common.refresh')}</span>
            </button>

            <button
              onClick={() => {
                if (!confirmClearAll) {
                  setConfirmClearAll(true);
                  return;
                }
                setConfirmClearAll(false);
                handleClearCache('all', t('settings.cacheClearAll'));
              }}
              disabled={clearingId === 'all'}
              className={`px-3.5 py-1.5 text-xs font-bold rounded-lg border transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                confirmClearAll
                  ? 'bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 border-rose-500/60'
                  : 'bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border-rose-500/30'
              }`}
            >
              {clearingId === 'all' ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
              <span>{confirmClearAll ? t('requests.confirmDelete') : t('settings.cacheClearAll')}</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-zinc-800 bg-[#09090b] text-[10px] uppercase tracking-wider font-bold text-zinc-500 font-mono">
                <th className="py-3 px-5">Source</th>
                <th className="py-3 px-4 text-center">Hits</th>
                <th className="py-3 px-4 text-center">Misses</th>
                <th className="py-3 px-4 text-center">{t('settings.cacheColKeys')}</th>
                <th className="py-3 px-4 text-right">{t('settings.cacheColKeySize')}</th>
                <th className="py-3 px-4 text-right">{t('settings.cacheColValSize')}</th>
                <th className="py-3 px-5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70 text-xs">
              {isLoading && caches.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-zinc-500 font-mono">
                    <div className="flex items-center justify-center gap-2">
                      <Loader2 size={15} className="animate-spin text-zinc-400" />
                      <span>{t('settings.cacheLoading')}</span>
                    </div>
                  </td>
                </tr>
              ) : caches.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-zinc-500 font-mono">
                    {t('settings.cacheEmpty')}
                  </td>
                </tr>
              ) : (
                caches.map((cache) => (
                  <tr key={cache.id} className="hover:bg-[#09090b]/70 transition-colors group">
                    <td className="py-3.5 px-5">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-lg bg-[#09090b] border border-zinc-800 flex items-center justify-center text-zinc-400 group-hover:border-zinc-600 transition-colors">
                          <Server size={14} />
                        </div>
                        <div>
                          <p className="font-bold text-white leading-tight">
                            {lang === 'en' ? cache.name.replace('Intégrations', 'Integrations') : cache.name}
                          </p>
                          <p className="text-[10px] text-zinc-500 font-mono">{cache.id}</p>
                        </div>
                      </div>
                    </td>

                    <td className="py-3.5 px-4 text-center font-mono font-bold text-emerald-400">
                      {cache.hits.toLocaleString(locale)}
                    </td>

                    <td className="py-3.5 px-4 text-center font-mono text-zinc-400">
                      {cache.misses.toLocaleString(locale)}
                    </td>

                    <td className="py-3.5 px-4 text-center font-mono font-semibold text-zinc-200">
                      {cache.totalKeys.toLocaleString(locale)}
                    </td>

                    <td className="py-3.5 px-4 text-right font-mono text-zinc-400">
                      {cache.keySizeFormatted}
                    </td>

                    <td className="py-3.5 px-4 text-right font-mono font-semibold text-zinc-200">
                      {cache.valueSizeFormatted}
                    </td>

                    <td className="py-3.5 px-5 text-right">
                      <button
                        onClick={() => handleClearCache(cache.id, cache.name)}
                        disabled={clearingId === cache.id}
                        className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#09090b] hover:bg-rose-500/15 text-zinc-300 hover:text-rose-300 border border-zinc-800 hover:border-rose-500/30 transition-colors cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-50"
                        title={t('settings.cacheClearTitle', { name: cache.name })}
                      >
                        {clearingId === cache.id ? (
                          <Loader2 size={12} className="animate-spin text-rose-300" />
                        ) : (
                          <Trash2 size={12} />
                        )}
                        <span>{t('settings.cacheClear')}</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
