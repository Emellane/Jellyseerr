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
} from 'lucide-react';
import { AppSettings } from '../types';
import { DiskSpaceStatsCard } from './DiskSpaceStatsCard';
import { PageSuspenseSkeleton } from './Skeleton';
import { useI18n } from '../i18n';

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
}

type SettingsTab = 'services' | 'libraries' | 'storage' | 'cache';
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
}: SettingsViewProps) {
  const { t, lang } = useI18n();
  const isEn = lang === 'en';
  const [subTab, setSubTab] = useState<SettingsTab>('services');
  const [libSearch, setLibSearch] = useState('');
  const [libFilter, setLibFilter] = useState<LibraryFilter>('all');
  const [showKeys, setShowKeys] = useState<Record<string, boolean>>({});
  const [isSyncingAvail, setIsSyncingAvail] = useState(false);
  const [availResult, setAvailResult] = useState<{ updatedCount: number; availableCount: number; totalRequests: number } | null>(null);

  const handleSyncAvailabilityNow = async () => {
    setIsSyncingAvail(true);
    try {
      const res = await fetch('/api/requests/sync', { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.success) {
        setAvailResult({
          updatedCount: data.updatedCount ?? 0,
          availableCount: data.availableCount ?? 0,
          totalRequests: data.totalRequests ?? 0,
        });
      }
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
          <AlertCircle size={11} /> {isEn ? 'Failed' : 'Échec'}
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
                {isEn ? 'SYSTEM · CONFIGURATION' : 'SYSTÈME · CONFIGURATION'}
              </span>
            </div>
            <p className="text-xs text-zinc-400 max-w-2xl">
              {isEn
                ? 'Configure Jellyfin, Radarr, Sonarr, qBittorrent, and TMDB servers, manage indexed libraries, storage, and application cache.'
                : 'Configurez vos serveurs Jellyfin, Radarr, Sonarr, qBittorrent et TMDB, gérez vos bibliothèques indexées, votre stockage et le cache applicatif.'}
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
                <span>{isEn ? 'Test All' : 'Tout tester'}</span>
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

        {/* 4-Column Status KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-[#09090b] border border-zinc-800/90 rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">Jellyfin</p>
              <div className="flex items-center gap-2 mt-1">
                <span className={`w-2 h-2 rounded-full ${settings.jellyfinEnabled ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
                <span className="text-sm font-bold text-white">
                  {settings.jellyfinEnabled ? (isEn ? 'Enabled' : 'Activé') : (isEn ? 'Disabled' : 'Désactivé')}
                </span>
              </div>
            </div>
            <div className="w-9 h-9 rounded-lg bg-[#111113] border border-zinc-800 flex items-center justify-center text-zinc-400">
              <Server size={16} />
            </div>
          </div>

          <div className="bg-[#09090b] border border-zinc-800/90 rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">{isEn ? 'Radarr (Movies)' : 'Radarr (Films)'}</p>
              <div className="flex items-center gap-2 mt-1">
                <span className={`w-2 h-2 rounded-full ${settings.radarrEnabled ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
                <span className="text-sm font-bold text-white">
                  {settings.radarrEnabled ? (isEn ? 'Enabled' : 'Activé') : (isEn ? 'Disabled' : 'Désactivé')}
                </span>
              </div>
            </div>
            <div className="w-9 h-9 rounded-lg bg-[#111113] border border-zinc-800 flex items-center justify-center text-zinc-400">
              <Film size={16} />
            </div>
          </div>

          <div className="bg-[#09090b] border border-zinc-800/90 rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">{isEn ? 'Sonarr (Series)' : 'Sonarr (Séries)'}</p>
              <div className="flex items-center gap-2 mt-1">
                <span className={`w-2 h-2 rounded-full ${settings.sonarrEnabled ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
                <span className="text-sm font-bold text-white">
                  {settings.sonarrEnabled ? (isEn ? 'Enabled' : 'Activé') : (isEn ? 'Disabled' : 'Désactivé')}
                </span>
              </div>
            </div>
            <div className="w-9 h-9 rounded-lg bg-[#111113] border border-zinc-800 flex items-center justify-center text-zinc-400">
              <Tv size={16} />
            </div>
          </div>

          <div className="bg-[#09090b] border border-zinc-800/90 rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">{isEn ? 'Libraries' : 'Bibliothèques'}</p>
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
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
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
                {'badge' in tab && tab.badge !== undefined && (
                  <span
                    className={`px-1.5 rounded text-[10px] font-mono font-bold ${
                      active ? 'bg-zinc-950/15 text-zinc-950' : 'bg-zinc-900 text-zinc-400'
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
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
              <h2 className="text-sm font-bold text-white">{isEn ? 'Auto-Approval Rules' : "Règles d'auto-approbation"}</h2>
              <p className="text-xs text-zinc-400">
                {isEn
                  ? 'Automatically send new requests to Radarr and Sonarr without manual approval.'
                  : 'Envoyez automatiquement les nouvelles demandes vers Radarr et Sonarr sans validation manuelle.'}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="bg-[#09090b] border border-zinc-800 rounded-xl p-4 flex items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <p className="text-xs font-bold text-white">{isEn ? 'Auto-Approve Movies (Radarr)' : 'Auto-approbation Films (Radarr)'}</p>
                  <p className="text-[11px] text-zinc-500">{isEn ? 'Directly approve movie requests' : 'Approuver directement les demandes de films'}</p>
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
                  <p className="text-xs font-bold text-white">{isEn ? 'Auto-Approve Series (Sonarr)' : 'Auto-approbation Séries (Sonarr)'}</p>
                  <p className="text-[11px] text-zinc-500">{isEn ? 'Directly approve TV series requests' : 'Approuver directement les demandes de séries TV'}</p>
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
                      <p className="text-[10px] text-zinc-500">{isEn ? 'Movie manager' : 'Gestionnaire de films'}</p>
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
                    <label className="text-[10px] uppercase font-bold text-zinc-500 font-mono">{isEn ? 'Server URL' : 'URL du serveur'}</label>
                    <input
                      type="text"
                      value={settings.radarrUrl}
                      onChange={(e) => setSettings({ ...settings, radarrUrl: e.target.value })}
                      disabled={!settings.radarrEnabled}
                      placeholder="http://localhost:7878"
                      className="w-full bg-[#09090b] border border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-zinc-500 disabled:opacity-40"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] uppercase font-bold text-zinc-500 font-mono">{isEn ? 'API Key' : "Clé d'API"}</label>
                    <div className="relative">
                      <input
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
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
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
                      <p className="text-[10px] text-zinc-500">{isEn ? 'TV series manager' : 'Gestionnaire de séries TV'}</p>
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
                    <label className="text-[10px] uppercase font-bold text-zinc-500 font-mono">{isEn ? 'Server URL' : 'URL du serveur'}</label>
                    <input
                      type="text"
                      value={settings.sonarrUrl}
                      onChange={(e) => setSettings({ ...settings, sonarrUrl: e.target.value })}
                      disabled={!settings.sonarrEnabled}
                      placeholder="http://localhost:8989"
                      className="w-full bg-[#09090b] border border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-zinc-500 disabled:opacity-40"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] uppercase font-bold text-zinc-500 font-mono">{isEn ? 'API Key' : "Clé d'API"}</label>
                    <div className="relative">
                      <input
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
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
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
                      <p className="text-[10px] text-zinc-500">{isEn ? 'Media server & users' : 'Serveur média & utilisateurs'}</p>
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
                    <label className="text-[10px] uppercase font-bold text-zinc-500 font-mono">{isEn ? 'Server Address' : 'Adresse serveur'}</label>
                    <input
                      type="text"
                      value={settings.jellyfinUrl}
                      onChange={(e) => setSettings({ ...settings, jellyfinUrl: e.target.value })}
                      disabled={!settings.jellyfinEnabled}
                      placeholder="http://localhost:8096"
                      className="w-full bg-[#09090b] border border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-zinc-500 disabled:opacity-40"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] uppercase font-bold text-zinc-500 font-mono">{isEn ? 'API Key / Token' : "Clé d'API / Jeton"}</label>
                    <div className="relative">
                      <input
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
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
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
            <div className="flex items-center justify-between pb-3 border-b border-zinc-800/80">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[#09090b] border border-zinc-800 flex items-center justify-center text-zinc-300">
                  <Download size={15} />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider font-mono flex items-center gap-2">
                    qBittorrent {renderTestBadge('qBittorrent')}
                  </h3>
                  <p className="text-[10px] text-zinc-500">
                    {isEn
                      ? 'Real-time tracking (speeds, seeds/peers, pause/resume, stalled detection)'
                      : 'Suivi temps réel (vitesses, sources, pause/reprise, détection stagnant)'}
                  </p>
                </div>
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

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="text-[10px] uppercase font-bold text-zinc-500 font-mono">{isEn ? 'WebUI URL' : 'URL WebUI'}</label>
                <input
                  type="text"
                  value={settings.qbittorrentUrl || ''}
                  onChange={(e) => setSettings({ ...settings, qbittorrentUrl: e.target.value })}
                  disabled={!settings.qbittorrentEnabled}
                  placeholder="http://localhost:8080"
                  className="w-full bg-[#09090b] border border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-zinc-500 disabled:opacity-40"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] uppercase font-bold text-zinc-500 font-mono">{t('login.usernameLabel')}</label>
                <input
                  type="text"
                  value={settings.qbittorrentUsername || ''}
                  onChange={(e) => setSettings({ ...settings, qbittorrentUsername: e.target.value })}
                  disabled={!settings.qbittorrentEnabled}
                  placeholder={isEn ? 'admin (optional if local bypass)' : 'admin (optionnel si bypass local)'}
                  className="w-full bg-[#09090b] border border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-zinc-500 disabled:opacity-40"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] uppercase font-bold text-zinc-500 font-mono">{t('login.passwordLabel')}</label>
                <div className="relative">
                  <input
                    type={showKeys.qbit ? 'text' : 'password'}
                    value={settings.qbittorrentPassword || ''}
                    onChange={(e) => setSettings({ ...settings, qbittorrentPassword: e.target.value })}
                    disabled={!settings.qbittorrentEnabled}
                    placeholder={isEn ? 'WebUI Password or API Key' : 'Mot de passe WebUI ou Clé API'}
                    className="w-full bg-[#09090b] border border-zinc-800 rounded-lg pl-3 pr-9 py-2 text-xs font-mono text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-zinc-500 disabled:opacity-40"
                  />
                  <button
                    type="button"
                    onClick={() => toggleKeyVisibility('qbit')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
                  >
                    {showKeys.qbit ? <EyeOff size={13} /> : <Eye size={13} />}
                  </button>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 flex-wrap">
              <p className="text-[11px] text-zinc-500">
                {isEn
                  ? 'Enable Web UI in qBittorrent (Tools → Options → Web UI). Remember to save before testing.'
                  : "Activez l'interface Web dans qBittorrent (Outils → Options → Interface Web). Pensez à enregistrer avant de tester."}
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
                  {isEn
                    ? 'Optional personal v3 API key to bypass rate limits of the built-in key.'
                    : "Clé d'API v3 personnelle optionnelle pour contourner les limites de requêtes de la clé intégrée."}
                </p>
              </div>
            </div>

            <div className="max-w-md space-y-1 pt-1">
              <label className="text-[10px] uppercase font-bold text-zinc-500 font-mono">{isEn ? 'TMDB v3 API Key' : "Clé d'API TMDB v3"}</label>
              <div className="relative">
                <input
                  type={showKeys.tmdb ? 'text' : 'password'}
                  value={settings.tmdbApiKey || ''}
                  onChange={(e) => setSettings({ ...settings, tmdbApiKey: e.target.value })}
                  placeholder={isEn ? 'Built-in default key active' : 'Clé par défaut active'}
                  className="w-full bg-[#09090b] border border-zinc-800 rounded-lg pl-3 pr-9 py-2 text-xs font-mono text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-zinc-500"
                />
                <button
                  type="button"
                  onClick={() => toggleKeyVisibility('tmdb')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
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
                    Analyse complète Jellyfin
                  </h2>
                  <p className="text-xs text-zinc-400">
                    Indexe tout le catalogue Jellyfin dans SQLite pour actualiser les films et séries disponibles.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleStartScan}
                  disabled={isScanning}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 font-bold text-xs transition-colors cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {isScanning ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}
                  <span>{isScanning ? 'En cours...' : 'Analyser'}</span>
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
                      <span className="truncate">{scanState.currentStep || 'Analyse en cours...'}</span>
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
                    En veille
                  </span>
                  {scanState.lastFullScan && (
                    <span className="text-zinc-500 truncate">
                      Dernière :{' '}
                      <span className="text-zinc-300">
                        {new Date(scanState.lastFullScan).toLocaleString('fr-FR')}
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
                    Synchronisation des disponibilités
                  </h2>
                  <p className="text-xs text-zinc-400">
                    Croise immédiatement vos demandes avec Jellyfin, Radarr et Sonarr pour actualiser les badges Disponible.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleSyncAvailabilityNow}
                  disabled={isSyncingAvail}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-200 font-semibold text-xs transition-colors cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {isSyncingAvail ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                  <span>{isSyncingAvail ? 'Sync...' : 'Synchroniser'}</span>
                </button>
              </div>

              <div className="bg-[#09090b] border border-zinc-800 rounded-xl py-2.5 px-3.5 flex items-center justify-between gap-2 text-[11px] font-mono">
                {availResult ? (
                  <>
                    <span className="text-emerald-400 font-semibold">
                      {availResult.availableCount} / {availResult.totalRequests} disponibles
                    </span>
                    <span className="text-zinc-400">
                      {availResult.updatedCount} mise{availResult.updatedCount > 1 ? 's' : ''} à jour
                    </span>
                  </>
                ) : (
                  <span className="text-zinc-500">
                    Synchronisation auto active à chaque ouverture de Demandes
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
                  Bibliothèques Jellyfin
                  <span className="px-2 py-0.5 rounded bg-[#09090b] border border-zinc-800 text-[10px] font-mono text-zinc-400">
                    {enabledLibsCount} actives / {jellyfinLibraries.length}
                  </span>
                </h2>
                <p className="text-xs text-zinc-400">
                  Sélectionnez les bibliothèques Jellyfin à inclure lors de la détection des médias disponibles.
                </p>
              </div>

              <button
                type="button"
                onClick={handleSyncLibraries}
                disabled={isSyncingLibs || !settings.jellyfinEnabled}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-200 font-semibold text-xs transition-colors cursor-pointer disabled:opacity-40 self-start md:self-auto shrink-0"
              >
                <RefreshCw size={13} className={isSyncingLibs ? 'animate-spin' : ''} />
                <span>{isSyncingLibs ? 'Synchronisation...' : 'Synchroniser les bibliothèques'}</span>
              </button>
            </div>

            {jellyfinLibraries.length > 0 && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-zinc-800/80">
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      { id: 'all', label: 'Toutes', count: jellyfinLibraries.length },
                      { id: 'enabled', label: 'Actives', count: enabledLibsCount },
                      { id: 'disabled', label: 'Désactivées', count: jellyfinLibraries.length - enabledLibsCount },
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
                    placeholder="Filtrer une bibliothèque..."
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
                Aucune bibliothèque synchronisée. Cliquez sur « Synchroniser les bibliothèques » ci-dessus.
              </div>
            ) : filteredLibraries.length === 0 ? (
              <div className="p-8 bg-[#09090b] border border-zinc-800 rounded-xl text-center text-xs text-zinc-500">
                Aucune bibliothèque ne correspond à votre filtre.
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
                        {lib.itemCount ? `${lib.itemCount} éléments` : lib.enabled ? 'Indexée' : 'Désactivée'}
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
    </div>
  );
}
