import React, { useState, useMemo, lazy, Suspense } from 'react';
import {
  HardDrive,
  Database,
  Server,
  Wifi,
  Loader2,
  RefreshCw,
  RotateCw,
  CheckCircle2,
  AlertCircle,
  Search,
  X,
  Eye,
  EyeOff,
  Save,
  Key,
  Layers,
  Film,
  Tv,
  FolderOpen,
  Download,
  Users,
  Clock,
  Activity,
} from 'lucide-react';
import { AppSettings } from '../types';
import { DiskSpaceStatsCard } from './DiskSpaceStatsCard';
import { PageSuspenseSkeleton } from './Skeleton';
import { useI18n } from '../i18n';
import { getApiErrorMessage } from '../lib/apiError';

const CacheSettingsView = lazy(() =>
  import('./CacheSettingsView').then((m) => ({ default: m.CacheSettingsView }))
);

export interface JellyfinLibraryItem {
  id: string;
  name: string;
  enabled: boolean;
  itemCount?: number;
}

export interface ScanStateInfo {
  status: string;
  progress?: number;
  currentStep?: string;
  lastFullScan?: string | null;
}

interface SettingsViewProps {
  settings: AppSettings;
  setSettings: React.Dispatch<React.SetStateAction<AppSettings>>;
  handleSaveSettings: (e: React.FormEvent) => void;
  testStatus: Record<string, 'idle' | 'testing' | 'success' | 'error'>;
  handleTestConnection: (service: 'Radarr' | 'Sonarr' | 'Jellyfin' | 'qBittorrent') => void;
  jellyfinLibraries: JellyfinLibraryItem[];
  isSyncingLibs: boolean;
  handleSyncLibraries: () => void;
  handleToggleLibrary: (id: string, currentEnabled: boolean) => void;
  scanState: ScanStateInfo;
  isStartingScan: boolean;
  handleStartScan: () => void;
  usersContent?: React.ReactNode;
  jobsContent?: React.ReactNode;
  logsContent?: React.ReactNode;
  usersCount?: number;
  logsCount?: number;
  initialSubTab?: SettingsTab;
}

export type SettingsTab = 'services' | 'libraries' | 'storage' | 'cache' | 'users' | 'jobs' | 'logs';
type LibraryFilter = 'all' | 'enabled' | 'disabled';

export function SettingsView({
  settings,
  setSettings,
  handleSaveSettings,
  testStatus,
  handleTestConnection,
  jellyfinLibraries,
  isSyncingLibs,
  handleSyncLibraries,
  handleToggleLibrary,
  scanState,
  isStartingScan,
  handleStartScan,
  usersContent,
  jobsContent,
  logsContent,
  usersCount,
  logsCount,
  initialSubTab = 'services',
}: SettingsViewProps) {
  const { t, locale } = useI18n();
  const [subTab, setSubTab] = useState<SettingsTab>(initialSubTab);
  const [libSearch, setLibSearch] = useState('');
  const [libFilter, setLibFilter] = useState<LibraryFilter>('all');
  const [showKeys, setShowKeys] = useState<Record<string, boolean>>({});
  const [qbitAuthMode, setQbitAuthMode] = useState<'apikey' | 'credentials'>(() =>
    /^qbt_/i.test(String(settings.qbittorrentPassword || '').trim()) || !settings.qbittorrentUsername
      ? 'apikey'
      : 'credentials'
  );
  const [isSyncingAvail, setIsSyncingAvail] = useState(false);
  const [availResult, setAvailResult] = useState<{ updatedCount: number; availableCount: number; totalRequests: number } | null>(null);
  const [availError, setAvailError] = useState<string | null>(null);

  const handleSyncAvailabilityNow = async () => {
    setIsSyncingAvail(true);
    setAvailError(null);
    try {
      const res = await fetch('/api/requests/sync', { method: 'POST' });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setAvailResult({
          updatedCount: data.updatedCount ?? 0,
          availableCount: data.availableCount ?? 0,
          totalRequests: data.totalRequests ?? 0,
        });
      } else {
        setAvailError(getApiErrorMessage(data, 'La synchronisation de la disponibilité a échoué.'));
      }
    } catch {
      setAvailError('Impossible de joindre le serveur pour synchroniser la disponibilité.');
    } finally {
      setIsSyncingAvail(false);
    }
  };

  const handleTestAllServices = () => {
    if (settings.radarrEnabled) handleTestConnection('Radarr');
    if (settings.sonarrEnabled) handleTestConnection('Sonarr');
    if (settings.jellyfinEnabled) handleTestConnection('Jellyfin');
    if (settings.qbittorrentEnabled) handleTestConnection('qBittorrent');
  };

  const toggleKeyVisibility = (field: string) => {
    setShowKeys((prev) => ({ ...prev, [field]: !prev[field] }));
  };

  const enabledLibsCount = useMemo(
    () => jellyfinLibraries.filter((l) => l.enabled).length,
    [jellyfinLibraries]
  );

  const filteredLibraries = useMemo(() => {
    const q = libSearch.trim().toLowerCase();
    return jellyfinLibraries.filter((lib) => {
      if (libFilter === 'enabled' && !lib.enabled) return false;
      if (libFilter === 'disabled' && lib.enabled) return false;
      if (q && !lib.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [jellyfinLibraries, libSearch, libFilter]);

  const isScanning = scanState.status === 'Running' || isStartingScan;

  const renderTestBadge = (service: 'Radarr' | 'Sonarr' | 'Jellyfin' | 'qBittorrent') => {
    const st = testStatus[service];
    if (st === 'success') {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold text-emerald-400">
          <CheckCircle2 size={11} /> OK
        </span>
      );
    }
    if (st === 'error') {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold text-rose-400">
          <AlertCircle size={11} /> {t('common.failed')}
        </span>
      );
    }
    return null;
  };

  return (
    <div className="space-y-5 text-left">
      {/* Unified Header + 4 KPIs + Sub-Tabs */}
      <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl font-bold text-white tracking-tight">{t('settings.title')}</h1>
              <span className="px-2 py-0.5 rounded-md bg-[#09090b] border border-zinc-800 text-[10px] font-mono font-bold text-zinc-400 uppercase tracking-wider">
                {t('settings.badge')}
              </span>
            </div>
            <p className="text-xs text-zinc-400 max-w-2xl">
              {t('settings.subtitle')}
            </p>
          </div>

          {subTab === 'services' && (
            <div className="flex items-center gap-2 self-start md:self-auto shrink-0">
              <button
                type="button"
                onClick={handleTestAllServices}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-200 font-semibold text-xs transition-colors cursor-pointer"
              >
                <Wifi size={13} />
                <span>{t('settings.testAll')}</span>
              </button>
              <button
                type="submit"
                form="settings-main-form"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 font-bold text-xs transition-colors cursor-pointer"
              >
                <Save size={13} />
                <span>{t('common.save')}</span>
              </button>
            </div>
          )}
        </div>

        {/* 5-Column Status KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <div className="bg-[#09090b] border border-zinc-800/90 rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">Jellyfin</p>
              <div className="flex items-center gap-2 mt-1">
                <span className={`w-2 h-2 rounded-full ${settings.jellyfinEnabled ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
                <span className="text-sm font-bold text-white">
                  {settings.jellyfinEnabled ? t('common.enabled') : t('common.disabled')}
                </span>
              </div>
            </div>
            <div className="w-9 h-9 rounded-lg bg-[#111113] border border-zinc-800 flex items-center justify-center text-zinc-400">
              <Server size={16} />
            </div>
          </div>

          <div className="bg-[#09090b] border border-zinc-800/90 rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">{t('settings.kpiRadarr')}</p>
              <div className="flex items-center gap-2 mt-1">
                <span className={`w-2 h-2 rounded-full ${settings.radarrEnabled ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
                <span className="text-sm font-bold text-white">
                  {settings.radarrEnabled ? t('common.enabled') : t('common.disabled')}
                </span>
              </div>
            </div>
            <div className="w-9 h-9 rounded-lg bg-[#111113] border border-zinc-800 flex items-center justify-center text-zinc-400">
              <Film size={16} />
            </div>
          </div>

          <div className="bg-[#09090b] border border-zinc-800/90 rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">{t('settings.kpiSonarr')}</p>
              <div className="flex items-center gap-2 mt-1">
                <span className={`w-2 h-2 rounded-full ${settings.sonarrEnabled ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
                <span className="text-sm font-bold text-white">
                  {settings.sonarrEnabled ? t('common.enabled') : t('common.disabled')}
                </span>
              </div>
            </div>
            <div className="w-9 h-9 rounded-lg bg-[#111113] border border-zinc-800 flex items-center justify-center text-zinc-400">
              <Tv size={16} />
            </div>
          </div>

          <div className="bg-[#09090b] border border-zinc-800/90 rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">qBittorrent</p>
              <div className="flex items-center gap-2 mt-1">
                <span className={`w-2 h-2 rounded-full ${settings.qbittorrentEnabled ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
                <span className="text-sm font-bold text-white">
                  {settings.qbittorrentEnabled ? t('common.enabled') : t('common.disabled')}
                </span>
              </div>
            </div>
            <div className="w-9 h-9 rounded-lg bg-[#111113] border border-zinc-800 flex items-center justify-center text-zinc-400">
              <Download size={16} />
            </div>
          </div>

          <div className="bg-[#09090b] border border-zinc-800/90 rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">{t('settings.kpiLibraries')}</p>
              <p className="text-sm font-bold text-white font-mono mt-1">
                {enabledLibsCount} <span className="text-zinc-500 font-normal">/ {jellyfinLibraries.length}</span>
              </p>
            </div>
            <div className="w-9 h-9 rounded-lg bg-[#111113] border border-zinc-800 flex items-center justify-center text-zinc-400">
              <FolderOpen size={16} />
            </div>
          </div>
        </div>

        {/* Sub-navigation Tabs */}
        <div className="flex items-center gap-1.5 flex-wrap pt-3 border-t border-zinc-800/80">
          {(
            [
              { id: 'services', label: t('settings.tabServices'), icon: Server },
              {
                id: 'libraries',
                label: t('settings.tabLibraries'),
                icon: Layers,
                badge: jellyfinLibraries.length > 0 ? jellyfinLibraries.length : undefined,
              },
              { id: 'storage', label: t('settings.tabStorage'), icon: HardDrive },
              { id: 'cache', label: t('settings.tabCache'), icon: Database },
              ...(usersContent
                ? [{ id: 'users' as const, label: t('nav.users'), icon: Users, badge: usersCount && usersCount > 0 ? usersCount : undefined }]
                : []),
              ...(jobsContent
                ? [{ id: 'jobs' as const, label: t('nav.jobs'), icon: Clock }]
                : []),
              ...(logsContent
                ? [{ id: 'logs' as const, label: t('nav.logs'), icon: Activity, badge: logsCount && logsCount > 0 ? logsCount : undefined }]
                : []),
            ] as Array<{ id: SettingsTab; label: string; icon: React.ComponentType<{ size?: number }>; badge?: number }>
          ).map((tab, idx) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <React.Fragment key={tab.id}>
                {idx === 4 && <div className="hidden sm:block h-5 w-px bg-zinc-800 mx-1" />}
                <button
                  type="button"
                  onClick={() => setSubTab(tab.id)}
                  className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer border ${
                    active
                      ? 'bg-white text-zinc-950 border-white'
                      : 'bg-[#09090b] text-zinc-400 border-zinc-800 hover:text-white hover:border-zinc-700'
                  }`}
                >
                  <Icon size={13} />
                  <span>{tab.label}</span>
                  {tab.badge !== undefined && (
                    <span
                      className={`px-1.5 rounded text-[10px] font-mono font-bold ${
                        active ? 'bg-zinc-950/15 text-zinc-950' : 'bg-zinc-900 text-zinc-400'
                      }`}
                    >
                      {tab.badge}
                    </span>
                  )}
                </button>
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* TAB 1: SERVICES & API */}
      {subTab === 'services' && (
        <form id="settings-main-form" onSubmit={handleSaveSettings} className="space-y-5">
          {/* Auto-Approve Rules */}
          <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 space-y-4">
            <div className="space-y-0.5">
              <h2 className="text-sm font-bold text-white">{t('settings.autoApproveTitle')}</h2>
              <p className="text-xs text-zinc-400">
                {t('settings.autoApproveDesc')}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="bg-[#09090b] border border-zinc-800 rounded-xl p-4 flex items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <p className="text-xs font-bold text-white">{t('settings.autoApproveMovies')}</p>
                  <p className="text-[11px] text-zinc-500">{t('settings.autoApproveMoviesDesc')}</p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={settings.autoApproveMovies}
                    onChange={(e) => setSettings({ ...settings, autoApproveMovies: e.target.checked })}
                    className="sr-only peer"
                  />
                  <div className="w-9 h-5 bg-zinc-800 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-zinc-400 after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-500 peer-checked:after:bg-white" />
                </label>
              </div>

              <div className="bg-[#09090b] border border-zinc-800 rounded-xl p-4 flex items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <p className="text-xs font-bold text-white">{t('settings.autoApproveSeries')}</p>
                  <p className="text-[11px] text-zinc-500">{t('settings.autoApproveSeriesDesc')}</p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={settings.autoApproveTV}
                    onChange={(e) => setSettings({ ...settings, autoApproveTV: e.target.checked })}
                    className="sr-only peer"
                  />
                  <div className="w-9 h-5 bg-zinc-800 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-zinc-400 after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-500 peer-checked:after:bg-white" />
                </label>
              </div>
            </div>
          </div>

          {/* 3-Column Integration Clients */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Radarr */}
            <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 flex flex-col justify-between gap-4">
              <div className="space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-[#09090b] border border-zinc-800 flex items-center justify-center text-zinc-300">
                      <Film size={15} />
                    </div>
                    <div>
                      <h3 className="text-xs font-bold text-white uppercase tracking-wider font-mono flex items-center gap-2">
                        Radarr {renderTestBadge('Radarr')}
                      </h3>
                      <p className="text-[10px] text-zinc-500">{t('settings.radarrDesc')}</p>
                    </div>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.radarrEnabled}
                      onChange={(e) => setSettings({ ...settings, radarrEnabled: e.target.checked })}
                      className="sr-only peer"
                    />
                    <div className="w-8 h-4 bg-zinc-800 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-zinc-400 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-emerald-500 peer-checked:after:bg-white" />
                  </label>
                </div>

                <div className="space-y-3">
                  <div className="space-y-1">
                    <label htmlFor="settings-radarr-url" className="text-[10px] uppercase font-bold text-zinc-400 font-mono">{t('settings.serverUrl')}</label>
                    <input
                      id="settings-radarr-url"
                      type="text"
                      value={settings.radarrUrl}
                      onChange={(e) => setSettings({ ...settings, radarrUrl: e.target.value })}
                      disabled={!settings.radarrEnabled}
                      placeholder="http://localhost:7878"
                      className="w-full bg-[#09090b] border border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-zinc-500 disabled:opacity-40"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="settings-radarr-key" className="text-[10px] uppercase font-bold text-zinc-400 font-mono">{t('settings.apiKey')}</label>
                    <div className="relative">
                      <input
                        id="settings-radarr-key"
                        type={showKeys.radarr ? 'text' : 'password'}
                        value={settings.radarrApiKey}
                        onChange={(e) => setSettings({ ...settings, radarrApiKey: e.target.value })}
                        disabled={!settings.radarrEnabled}
                        placeholder="Ex: 8a7f9b0c..."
                        className="w-full bg-[#09090b] border border-zinc-800 rounded-lg pl-3 pr-9 py-2 text-xs font-mono text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-zinc-500 disabled:opacity-40"
                      />
                      <button
                        type="button"
                        onClick={() => toggleKeyVisibility('radarr')}
                        aria-label={showKeys.radarr ? 'Masquer la clé API Radarr' : 'Afficher la clé API Radarr'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-200 cursor-pointer"
                      >
                        {showKeys.radarr ? <EyeOff size={13} /> : <Eye size={13} />}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <button
                type="button"
                id="test-radarr-btn"
                onClick={() => handleTestConnection('Radarr')}
                disabled={!settings.radarrEnabled || testStatus.Radarr === 'testing'}
                className="w-full py-2 text-xs font-semibold rounded-lg bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-200 transition-colors cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-40"
              >
                {testStatus.Radarr === 'testing' ? <Loader2 className="animate-spin" size={13} /> : <Wifi size={13} />}
                <span>{testStatus.Radarr === 'testing' ? t('settings.testing') : t('settings.testConnection')}</span>
              </button>
            </div>

            {/* Sonarr */}
            <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 flex flex-col justify-between gap-4">
              <div className="space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-[#09090b] border border-zinc-800 flex items-center justify-center text-zinc-300">
                      <Tv size={15} />
                    </div>
                    <div>
                      <h3 className="text-xs font-bold text-white uppercase tracking-wider font-mono flex items-center gap-2">
                        Sonarr {renderTestBadge('Sonarr')}
                      </h3>
                      <p className="text-[10px] text-zinc-500">{t('settings.sonarrDesc')}</p>
                    </div>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.sonarrEnabled}
                      onChange={(e) => setSettings({ ...settings, sonarrEnabled: e.target.checked })}
                      className="sr-only peer"
                    />
                    <div className="w-8 h-4 bg-zinc-800 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-zinc-400 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-emerald-500 peer-checked:after:bg-white" />
                  </label>
                </div>

                <div className="space-y-3">
                  <div className="space-y-1">
                    <label htmlFor="settings-sonarr-url" className="text-[10px] uppercase font-bold text-zinc-400 font-mono">{t('settings.serverUrl')}</label>
                    <input
                      id="settings-sonarr-url"
                      type="text"
                      value={settings.sonarrUrl}
                      onChange={(e) => setSettings({ ...settings, sonarrUrl: e.target.value })}
                      disabled={!settings.sonarrEnabled}
                      placeholder="http://localhost:8989"
                      className="w-full bg-[#09090b] border border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-zinc-500 disabled:opacity-40"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="settings-sonarr-key" className="text-[10px] uppercase font-bold text-zinc-400 font-mono">{t('settings.apiKey')}</label>
                    <div className="relative">
                      <input
                        id="settings-sonarr-key"
                        type={showKeys.sonarr ? 'text' : 'password'}
                        value={settings.sonarrApiKey}
                        onChange={(e) => setSettings({ ...settings, sonarrApiKey: e.target.value })}
                        disabled={!settings.sonarrEnabled}
                        placeholder="Ex: 8a7f9b0c..."
                        className="w-full bg-[#09090b] border border-zinc-800 rounded-lg pl-3 pr-9 py-2 text-xs font-mono text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-zinc-500 disabled:opacity-40"
                      />
                      <button
                        type="button"
                        onClick={() => toggleKeyVisibility('sonarr')}
                        aria-label={showKeys.sonarr ? 'Masquer la clé API Sonarr' : 'Afficher la clé API Sonarr'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-200 cursor-pointer"
                      >
                        {showKeys.sonarr ? <EyeOff size={13} /> : <Eye size={13} />}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <button
                type="button"
                id="test-sonarr-btn"
                onClick={() => handleTestConnection('Sonarr')}
                disabled={!settings.sonarrEnabled || testStatus.Sonarr === 'testing'}
                className="w-full py-2 text-xs font-semibold rounded-lg bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-200 transition-colors cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-40"
              >
                {testStatus.Sonarr === 'testing' ? <Loader2 className="animate-spin" size={13} /> : <Wifi size={13} />}
                <span>{testStatus.Sonarr === 'testing' ? t('settings.testing') : t('settings.testConnection')}</span>
              </button>
            </div>

            {/* Jellyfin */}
            <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 flex flex-col justify-between gap-4">
              <div className="space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-[#09090b] border border-zinc-800 flex items-center justify-center text-zinc-300">
                      <Server size={15} />
                    </div>
                    <div>
                      <h3 className="text-xs font-bold text-white uppercase tracking-wider font-mono flex items-center gap-2">
                        Jellyfin {renderTestBadge('Jellyfin')}
                      </h3>
                      <p className="text-[10px] text-zinc-500">{t('settings.jellyfinDesc')}</p>
                    </div>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.jellyfinEnabled}
                      onChange={(e) => setSettings({ ...settings, jellyfinEnabled: e.target.checked })}
                      className="sr-only peer"
                    />
                    <div className="w-8 h-4 bg-zinc-800 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-zinc-400 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-emerald-500 peer-checked:after:bg-white" />
                  </label>
                </div>

                <div className="space-y-3">
                  <div className="space-y-1">
                    <label htmlFor="settings-jellyfin-url" className="text-[10px] uppercase font-bold text-zinc-400 font-mono">{t('settings.serverAddress')}</label>
                    <input
                      id="settings-jellyfin-url"
                      type="text"
                      value={settings.jellyfinUrl}
                      onChange={(e) => setSettings({ ...settings, jellyfinUrl: e.target.value })}
                      disabled={!settings.jellyfinEnabled}
                      placeholder="http://localhost:8096"
                      className="w-full bg-[#09090b] border border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-zinc-500 disabled:opacity-40"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="settings-jellyfin-key" className="text-[10px] uppercase font-bold text-zinc-400 font-mono">{t('settings.apiKeyToken')}</label>
                    <div className="relative">
                      <input
                        id="settings-jellyfin-key"
                        type={showKeys.jellyfin ? 'text' : 'password'}
                        value={settings.jellyfinApiKey}
                        onChange={(e) => setSettings({ ...settings, jellyfinApiKey: e.target.value })}
                        disabled={!settings.jellyfinEnabled}
                        placeholder="Ex: 8a7f9b0c..."
                        className="w-full bg-[#09090b] border border-zinc-800 rounded-lg pl-3 pr-9 py-2 text-xs font-mono text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-zinc-500 disabled:opacity-40"
                      />
                      <button
                        type="button"
                        onClick={() => toggleKeyVisibility('jellyfin')}
                        aria-label={showKeys.jellyfin ? 'Masquer la clé API Jellyfin' : 'Afficher la clé API Jellyfin'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-200 cursor-pointer"
                      >
                        {showKeys.jellyfin ? <EyeOff size={13} /> : <Eye size={13} />}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <button
                type="button"
                id="test-jellyfin-btn"
                onClick={() => handleTestConnection('Jellyfin')}
                disabled={!settings.jellyfinEnabled || testStatus.Jellyfin === 'testing'}
                className="w-full py-2 text-xs font-semibold rounded-lg bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-200 transition-colors cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-40"
              >
                {testStatus.Jellyfin === 'testing' ? <Loader2 className="animate-spin" size={13} /> : <Wifi size={13} />}
                <span>{testStatus.Jellyfin === 'testing' ? t('settings.testing') : t('settings.testConnection')}</span>
              </button>
            </div>
          </div>

          {/* qBittorrent WebUI Client Setup */}
          <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-zinc-800/80">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[#09090b] border border-zinc-800 flex items-center justify-center text-zinc-300 shrink-0">
                  <Download size={15} />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider font-mono flex items-center gap-2 flex-wrap">
                    <span>qBittorrent</span>
                    {/^qbt_/i.test(String(settings.qbittorrentPassword || '').trim()) && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 text-[9px] font-mono">
                        Bearer API
                      </span>
                    )}
                    {renderTestBadge('qBittorrent')}
                  </h3>
                  <p className="text-[10px] text-zinc-500">
                    {t('settings.qbitDesc')}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 self-end sm:self-auto">
                {/* Auth Mode Switcher: API Key (v5.2+) vs Username/Password */}
                <div className="flex items-center bg-[#09090b] p-0.5 rounded-lg border border-zinc-800">
                  <button
                    type="button"
                    disabled={!settings.qbittorrentEnabled}
                    onClick={() => {
                      setQbitAuthMode('apikey');
                      if (settings.qbittorrentUsername) {
                        setSettings({ ...settings, qbittorrentUsername: '' });
                      }
                    }}
                    className={`px-2.5 py-1 rounded-md text-[10px] font-mono font-bold transition-colors cursor-pointer disabled:opacity-40 flex items-center gap-1 ${
                      qbitAuthMode === 'apikey'
                        ? 'bg-white text-zinc-950'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    <Key size={10} />
                    <span>{t('settings.qbitAuthApiKey')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!settings.qbittorrentEnabled}
                    onClick={() => setQbitAuthMode('credentials')}
                    className={`px-2.5 py-1 rounded-md text-[10px] font-mono font-bold transition-colors cursor-pointer disabled:opacity-40 ${
                      qbitAuthMode === 'credentials'
                        ? 'bg-white text-zinc-950'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {t('settings.qbitAuthCredentials')}
                  </button>
                </div>

                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(settings.qbittorrentEnabled)}
                    onChange={(e) => setSettings({ ...settings, qbittorrentEnabled: e.target.checked })}
                    className="sr-only peer"
                  />
                  <div className="w-8 h-4 bg-zinc-800 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-zinc-400 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-emerald-500 peer-checked:after:bg-white" />
                </label>
              </div>
            </div>

            {qbitAuthMode === 'apikey' ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="settings-qbit-url" className="text-[10px] uppercase font-bold text-zinc-400 font-mono">{t('settings.webUiUrl')}</label>
                  <input
                    id="settings-qbit-url"
                    type="text"
                    value={settings.qbittorrentUrl || ''}
                    onChange={(e) => setSettings({ ...settings, qbittorrentUrl: e.target.value })}
                    disabled={!settings.qbittorrentEnabled}
                    placeholder="http://localhost:8080"
                    className="w-full bg-[#09090b] border border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-zinc-500 disabled:opacity-40"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="settings-qbit-key" className="text-[10px] uppercase font-bold text-zinc-400 font-mono">{t('settings.qbitApiKeyLabel')}</label>
                  <div className="relative">
                    <input
                      id="settings-qbit-key"
                      type={showKeys.qbit ? 'text' : 'password'}
                      value={settings.qbittorrentPassword || ''}
                      onChange={(e) => setSettings({ ...settings, qbittorrentUsername: '', qbittorrentPassword: e.target.value })}
                      disabled={!settings.qbittorrentEnabled}
                      placeholder={t('settings.qbitApiKeyPlaceholder')}
                      className="w-full bg-[#09090b] border border-zinc-800 rounded-lg pl-3 pr-9 py-2 text-xs font-mono text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-zinc-500 disabled:opacity-40"
                    />
                    <button
                      type="button"
                      onClick={() => toggleKeyVisibility('qbit')}
                      aria-label={showKeys.qbit ? 'Masquer la clé API qBittorrent' : 'Afficher la clé API qBittorrent'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-200 cursor-pointer"
                    >
                      {showKeys.qbit ? <EyeOff size={13} /> : <Eye size={13} />}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label htmlFor="settings-qbit-url-cred" className="text-[10px] uppercase font-bold text-zinc-400 font-mono">{t('settings.webUiUrl')}</label>
                  <input
                    id="settings-qbit-url-cred"
                    type="text"
                    value={settings.qbittorrentUrl || ''}
                    onChange={(e) => setSettings({ ...settings, qbittorrentUrl: e.target.value })}
                    disabled={!settings.qbittorrentEnabled}
                    placeholder="http://localhost:8080"
                    className="w-full bg-[#09090b] border border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-zinc-500 disabled:opacity-40"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="settings-qbit-user" className="text-[10px] uppercase font-bold text-zinc-400 font-mono">{t('login.usernameLabel')}</label>
                  <input
                    id="settings-qbit-user"
                    type="text"
                    value={settings.qbittorrentUsername || ''}
                    onChange={(e) => setSettings({ ...settings, qbittorrentUsername: e.target.value })}
                    disabled={!settings.qbittorrentEnabled}
                    placeholder={t('settings.qbitUserPlaceholder')}
                    className="w-full bg-[#09090b] border border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-zinc-500 disabled:opacity-40"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="settings-qbit-pass" className="text-[10px] uppercase font-bold text-zinc-400 font-mono">{t('login.passwordLabel')}</label>
                  <div className="relative">
                    <input
                      id="settings-qbit-pass"
                      type={showKeys.qbit ? 'text' : 'password'}
                      value={settings.qbittorrentPassword || ''}
                      onChange={(e) => setSettings({ ...settings, qbittorrentPassword: e.target.value })}
                      disabled={!settings.qbittorrentEnabled}
                      placeholder={t('settings.qbitPassPlaceholder')}
                      className="w-full bg-[#09090b] border border-zinc-800 rounded-lg pl-3 pr-9 py-2 text-xs font-mono text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-zinc-500 disabled:opacity-40"
                    />
                    <button
                      type="button"
                      onClick={() => toggleKeyVisibility('qbit')}
                      aria-label={showKeys.qbit ? 'Masquer le mot de passe qBittorrent' : 'Afficher le mot de passe qBittorrent'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-200 cursor-pointer"
                    >
                      {showKeys.qbit ? <EyeOff size={13} /> : <Eye size={13} />}
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-3 flex-wrap">
              <p className="text-[11px] text-zinc-500">
                {qbitAuthMode === 'apikey' ? t('settings.qbitApiKeyHint') : t('settings.qbitHint')}
              </p>
              <button
                type="button"
                id="test-qbit-btn"
                onClick={() => handleTestConnection('qBittorrent')}
                disabled={!settings.qbittorrentEnabled || testStatus.qBittorrent === 'testing'}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-200 transition-colors cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-40"
              >
                {testStatus.qBittorrent === 'testing' ? <Loader2 className="animate-spin" size={13} /> : <Wifi size={13} />}
                <span>{testStatus.qBittorrent === 'testing' ? t('settings.testing') : t('settings.testQbit')}</span>
              </button>
            </div>
          </div>

          {/* TMDB API Setup */}
          <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 space-y-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-[#09090b] border border-zinc-800 flex items-center justify-center text-zinc-300">
                <Key size={15} />
              </div>
              <div>
                <h3 className="text-xs font-bold text-white uppercase tracking-wider font-mono">
                  TMDB (The Movie Database)
                </h3>
                <p className="text-[11px] text-zinc-400">
                  {t('settings.tmdbDesc')}
                </p>
              </div>
            </div>

            <div className="max-w-md space-y-1 pt-1">
              <label htmlFor="settings-tmdb-key" className="text-[10px] uppercase font-bold text-zinc-400 font-mono">{t('settings.tmdbKeyLabel')}</label>
              <div className="relative">
                <input
                  id="settings-tmdb-key"
                  type={showKeys.tmdb ? 'text' : 'password'}
                  value={settings.tmdbApiKey || ''}
                  onChange={(e) => setSettings({ ...settings, tmdbApiKey: e.target.value })}
                  placeholder={t('settings.tmdbKeyPlaceholder')}
                  className="w-full bg-[#09090b] border border-zinc-800 rounded-lg pl-3 pr-9 py-2 text-xs font-mono text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-zinc-500"
                />
                <button
                  type="button"
                  onClick={() => toggleKeyVisibility('tmdb')}
                  aria-label={showKeys.tmdb ? 'Masquer la clé API TMDB' : 'Afficher la clé API TMDB'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-200 cursor-pointer"
                >
                  {showKeys.tmdb ? <EyeOff size={13} /> : <Eye size={13} />}
                </button>
              </div>
            </div>
          </div>

          {/* Bottom Save Action */}
          <div className="flex justify-end">
            <button
              type="submit"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 font-bold text-xs transition-colors cursor-pointer"
            >
              <Save size={14} />
              <span>{t('settings.saveButton')}</span>
            </button>
          </div>
        </form>
      )}

      {/* TAB 2: BIBLIOTHÈQUES & SCAN */}
      {subTab === 'libraries' && (
        <div className="space-y-5">
          {/* 2-Column Actions Row: Full Scan + Instant Availability Sync */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Manual Full Scan Card */}
            <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 flex flex-col justify-between gap-4">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="text-sm font-bold text-white flex items-center gap-2">
                    <RotateCw size={15} className="text-zinc-300" />
                    {t('settings.scanFullTitle')}
                  </h2>
                  <p className="text-xs text-zinc-400">
                    {t('settings.scanFullDesc')}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleStartScan}
                  disabled={isScanning}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 font-bold text-xs transition-colors cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {isScanning ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}
                  <span>{isScanning ? t('settings.scanningBtn') : t('settings.scanBtn')}</span>
                </button>
              </div>

              {isScanning ? (
                <div className="bg-[#09090b] border border-zinc-700 rounded-xl p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="flex items-center gap-2 text-zinc-200 font-semibold truncate pr-2">
                      {scanState.progress === 100 ? (
                        <CheckCircle2 size={14} className="text-emerald-400 shrink-0" />
                      ) : (
                        <Loader2 size={13} className="animate-spin text-zinc-300 shrink-0" />
                      )}
                      <span className="truncate">{scanState.currentStep || t('settings.scanningBtn')}</span>
                    </span>
                    <span className="font-bold text-white shrink-0">{scanState.progress || 5}%</span>
                  </div>
                  <div className="w-full h-1.5 bg-zinc-900 rounded-full overflow-hidden border border-zinc-800">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        scanState.progress === 100 ? 'bg-emerald-400' : 'bg-white'
                      }`}
                      style={{ width: `${Math.max(4, scanState.progress || 5)}%` }}
                    />
                  </div>
                </div>
              ) : (
                <div className="bg-[#09090b] border border-zinc-800 rounded-xl py-2.5 px-3.5 flex items-center justify-between gap-2 text-[11px] font-mono">
                  <span className="flex items-center gap-2 text-zinc-400">
                    <span className="w-2 h-2 rounded-full bg-zinc-600" />
                    {t('settings.idle')}
                  </span>
                  {scanState.lastFullScan && (
                    <span className="text-zinc-500 truncate">
                      {t('settings.lastRun')}{' '}
                      <span className="text-zinc-300">
                        {new Date(scanState.lastFullScan).toLocaleString(locale)}
                      </span>
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Instant Availability Sync Card */}
            <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 flex flex-col justify-between gap-4">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="text-sm font-bold text-white flex items-center gap-2">
                    <CheckCircle2 size={15} className="text-emerald-400" />
                    {t('settings.syncAvailTitle')}
                  </h2>
                  <p className="text-xs text-zinc-400">
                    {t('settings.syncAvailDesc')}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleSyncAvailabilityNow}
                  disabled={isSyncingAvail}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-200 font-semibold text-xs transition-colors cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {isSyncingAvail ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                  <span>{isSyncingAvail ? 'Sync...' : t('settings.syncBtn')}</span>
                </button>
              </div>

              <div className="bg-[#09090b] border border-zinc-800 rounded-xl py-2.5 px-3.5 flex items-center justify-between gap-2 text-[11px] font-mono">
                {availError ? (
                  <span role="alert" className="text-rose-400 font-semibold">
                    {availError}
                  </span>
                ) : availResult ? (
                  <>
                    <span className="text-emerald-400 font-semibold">
                      {availResult.availableCount} / {availResult.totalRequests} {t('status.available').toLowerCase()}
                    </span>
                    <span className="text-zinc-400">
                      {availResult.updatedCount} updated
                    </span>
                  </>
                ) : (
                  <span className="text-zinc-500">
                    {t('settings.syncAutoHint')}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Jellyfin Libraries Manager */}
          <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-0.5">
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                  <Database size={15} className="text-zinc-300" />
                  {t('settings.librariesTitle')}
                  <span className="px-2 py-0.5 rounded bg-[#09090b] border border-zinc-800 text-[10px] font-mono text-zinc-400">
                    {enabledLibsCount} {t('settings.librariesActive')} / {jellyfinLibraries.length}
                  </span>
                </h2>
                <p className="text-xs text-zinc-400">
                  {t('settings.librariesSubtitle')}
                </p>
              </div>

              <button
                type="button"
                onClick={handleSyncLibraries}
                disabled={isSyncingLibs || !settings.jellyfinEnabled}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-200 font-semibold text-xs transition-colors cursor-pointer disabled:opacity-40 self-start md:self-auto shrink-0"
              >
                <RefreshCw size={13} className={isSyncingLibs ? 'animate-spin' : ''} />
                <span>{isSyncingLibs ? t('settings.syncingLibraries') : t('settings.syncLibraries')}</span>
              </button>
            </div>

            {jellyfinLibraries.length > 0 && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-zinc-800/80">
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      { id: 'all', label: t('settings.libFilterAll'), count: jellyfinLibraries.length },
                      { id: 'enabled', label: t('settings.libFilterEnabled'), count: enabledLibsCount },
                      { id: 'disabled', label: t('settings.libFilterDisabled'), count: jellyfinLibraries.length - enabledLibsCount },
                    ] as const
                  ).map((f) => {
                    const active = libFilter === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setLibFilter(f.id)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                          active
                            ? 'bg-white text-zinc-950 border-white'
                            : 'bg-[#09090b] text-zinc-400 border-zinc-800 hover:text-white'
                        }`}
                      >
                        <span>{f.label}</span>
                        <span
                          className={`px-1 rounded text-[10px] font-mono font-bold ${
                            active ? 'bg-zinc-950/15 text-zinc-950' : 'bg-zinc-900 text-zinc-500'
                          }`}
                        >
                          {f.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="relative w-full sm:w-64">
                  <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
                  <input
                    type="text"
                    value={libSearch}
                    onChange={(e) => setLibSearch(e.target.value)}
                    placeholder={t('settings.libSearchPlaceholder')}
                    className="w-full bg-[#09090b] border border-zinc-800 rounded-lg pl-8 pr-8 py-1.5 text-xs text-zinc-200 placeholder-zinc-500 focus:outline-none focus:border-zinc-500"
                  />
                  {libSearch && (
                    <button
                      type="button"
                      onClick={() => setLibSearch('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white cursor-pointer"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              </div>
            )}

            {jellyfinLibraries.length === 0 ? (
              <div className="p-8 bg-[#09090b] border border-dashed border-zinc-800 rounded-xl text-center text-xs text-zinc-500 font-mono">
                {t('settings.libEmptyNone')}
              </div>
            ) : filteredLibraries.length === 0 ? (
              <div className="p-8 bg-[#09090b] border border-zinc-800 rounded-xl text-center text-xs text-zinc-500">
                {t('settings.libEmptyFiltered')}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                {filteredLibraries.map((lib) => (
                  <div
                    key={lib.id}
                    className={`p-3 bg-[#09090b] border rounded-xl flex items-center justify-between gap-2 transition-colors ${
                      lib.enabled ? 'border-zinc-800 hover:border-zinc-600' : 'border-zinc-900 opacity-70 hover:opacity-100'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-zinc-100 font-mono truncate" title={lib.name}>
                        {lib.name}
                      </p>
                      <p className="text-[10px] text-zinc-500 font-mono mt-0.5">
                        {lib.itemCount ? `${lib.itemCount} ${t('settings.libItems')}` : lib.enabled ? t('settings.libIndexed') : t('settings.libDisabled')}
                      </p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        checked={lib.enabled}
                        onChange={() => handleToggleLibrary(lib.id, lib.enabled)}
                        className="sr-only peer"
                      />
                      <div className="w-7 h-4 bg-zinc-800 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-zinc-400 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-emerald-500 peer-checked:after:bg-white" />
                    </label>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: STOCKAGE */}
      {subTab === 'storage' && (
        <div className="space-y-4">
          <DiskSpaceStatsCard />
        </div>
      )}

      {/* TAB 4: CACHE */}
      {subTab === 'cache' && (
        <Suspense fallback={<PageSuspenseSkeleton />}>
          <CacheSettingsView />
        </Suspense>
      )}

      {/* TAB 5: USERS */}
      {subTab === 'users' && usersContent && (
        <div className="space-y-4">
          {usersContent}
        </div>
      )}

      {/* TAB 6: JOBS */}
      {subTab === 'jobs' && jobsContent && (
        <Suspense fallback={<PageSuspenseSkeleton />}>
          {jobsContent}
        </Suspense>
      )}

      {/* TAB 7: LOGS */}
      {subTab === 'logs' && logsContent && (
        <Suspense fallback={<PageSuspenseSkeleton />}>
          {logsContent}
        </Suspense>
      )}
    </div>
  );
}
