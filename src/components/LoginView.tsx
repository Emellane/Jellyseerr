import React from 'react';
import { Hexagon, Loader2, Lock } from 'lucide-react';
import { useI18n } from '../i18n';

interface LoginViewProps {
  loginUrl: string;
  setLoginUrl: (val: string) => void;
  loginUser: string;
  setLoginUser: (val: string) => void;
  loginPass: string;
  setLoginPass: (val: string) => void;
  loginError: string;
  isLoggingIn: boolean;
  onSubmit: (e: React.FormEvent) => void;
}

export const LoginView: React.FC<LoginViewProps> = ({
  loginUrl,
  setLoginUrl,
  loginUser,
  setLoginUser,
  loginPass,
  setLoginPass,
  loginError,
  isLoggingIn,
  onSubmit,
}) => {
  const { t, lang, toggleLang } = useI18n();

  return (
    <div className="min-h-screen w-full bg-[#09090b] text-zinc-100 font-sans selection:bg-white/20 selection:text-white flex flex-col items-center justify-center px-4 relative overflow-hidden">
      <button
        type="button"
        onClick={toggleLang}
        aria-label={lang === 'fr' ? 'Switch to English' : 'Passer en français'}
        className="absolute top-5 right-5 z-20 px-2.5 py-1 rounded-lg bg-[#111113] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-[11px] font-mono font-bold text-zinc-200 transition-colors cursor-pointer"
        title={lang === 'fr' ? 'Switch to English' : 'Passer en français'}
      >
        {lang === 'fr' ? 'FR / EN' : 'EN / FR'}
      </button>
      <div className="w-full max-w-md flex flex-col items-center space-y-6 z-10">
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="flex items-center gap-3">
            <Hexagon className="text-white fill-white" size={28} />
            <h1 className="text-3xl font-extrabold tracking-tight text-white">Jellyseerr</h1>
          </div>
          <p className="text-[11px] font-mono uppercase tracking-[0.2em] text-zinc-400">
            {t('login.subtitle')}
          </p>
        </div>

        <div className="w-full p-7 bg-[#111113] border border-zinc-800 rounded-xl shadow-2xl space-y-5">
          {loginError && (
            <div role="alert" className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs text-left">
              {loginError}
            </div>
          )}

          <form onSubmit={onSubmit} className="space-y-4 text-left">
            <div className="space-y-1.5">
              <label htmlFor="login-server-url" className="text-[10px] uppercase font-bold text-zinc-400 tracking-wider font-mono">
                {t('login.serverLabel')}
              </label>
              <input
                id="login-server-url"
                type="url"
                placeholder="ex: http://192.168.1.10:8096"
                value={loginUrl}
                onChange={(e) => setLoginUrl(e.target.value)}
                className="w-full bg-[#09090b] border border-zinc-800 focus:border-zinc-500 rounded-lg px-3 py-2.5 text-xs text-zinc-100 focus:outline-none transition-all placeholder:text-zinc-400"
              />
              <p className="text-[10px] text-zinc-400">{t('login.serverHint')}</p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="login-username" className="text-[10px] uppercase font-bold text-zinc-400 tracking-wider font-mono">
                {t('login.usernameLabel')}
              </label>
              <input
                id="login-username"
                type="text"
                required
                placeholder={t('login.usernamePlaceholder')}
                value={loginUser}
                onChange={(e) => setLoginUser(e.target.value)}
                className="w-full bg-[#09090b] border border-zinc-800 focus:border-zinc-500 rounded-lg px-3 py-2.5 text-xs text-zinc-100 focus:outline-none transition-all placeholder:text-zinc-400"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="login-password" className="text-[10px] uppercase font-bold text-zinc-400 tracking-wider font-mono">
                {t('login.passwordLabel')}
              </label>
              <input
                id="login-password"
                type="password"
                placeholder={t('login.passwordPlaceholder')}
                value={loginPass}
                onChange={(e) => setLoginPass(e.target.value)}
                className="w-full bg-[#09090b] border border-zinc-800 focus:border-zinc-500 rounded-lg px-3 py-2.5 text-xs text-zinc-100 focus:outline-none transition-all placeholder:text-zinc-400"
              />
            </div>

            <button
              type="submit"
              disabled={isLoggingIn}
              className="w-full py-2.5 bg-white hover:bg-zinc-200 disabled:bg-zinc-700 text-zinc-950 font-bold text-xs rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1.5 mt-2"
            >
              {isLoggingIn ? <Loader2 className="animate-spin" size={14} /> : <Lock size={14} />}
              <span>{isLoggingIn ? t('login.connecting') : t('login.submit')}</span>
            </button>
          </form>

          <div className="text-center text-[10px] text-zinc-400 border-t border-zinc-800/80 pt-4">
            {t('login.footerHint', { defaultValue: 'Use your local Jellyfin credentials to access your media space.' })}
          </div>
        </div>
      </div>
    </div>
  );
};
