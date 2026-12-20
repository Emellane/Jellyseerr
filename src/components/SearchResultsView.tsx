import React, { useState } from 'react';
import { motion } from 'motion/react';
import { PosterGridSkeleton } from './Skeleton';
import { 
  ArrowLeft, 
  Search, 
  X, 
  Sparkles, 
  Loader2, 
  Film, 
  Tv, 
  Check, 
  Download, 
  Clock, 
  Ban, 
  Plus, 
  Star,
  Filter,
  Layers,
  ShieldAlert,
  Smile,
  Orbit,
  AlertTriangle,
  Flame,
  Compass,
  BookOpen,
  Clapperboard,
  Users,
  Wand2,
  Ghost,
  Heart,
  Zap
} from 'lucide-react';
import { MediaItem, MediaRequest } from '../types';

interface SearchResultsViewProps {
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  searchResults: MediaItem[];
  isSearching: boolean;
  onClearSearch: () => void;
  onSelectMedia: (item: MediaItem) => void;
  requests: MediaRequest[];
  handleSearch: (e?: React.FormEvent) => void;
}

export const SearchResultsView: React.FC<SearchResultsViewProps> = ({
  searchQuery,
  setSearchQuery,
  searchResults,
  isSearching,
  onClearSearch,
  onSelectMedia,
  requests,
  handleSearch
}) => {
  const [selectedGenre, setSelectedGenre] = useState<string | null>(null);

  // Helper to cross-reference item status with live user requests
  const getEffectiveStatus = (item: MediaItem) => {
    const matchingReq = requests.find(r => 
      (item.tmdbId && Number(r.tmdbId) === Number(item.tmdbId)) ||
      (r.mediaId && r.mediaId === item.id) ||
      (r.title && r.title.toLowerCase() === item.title.toLowerCase())
    );

    if (item.status === 'available' || (matchingReq && matchingReq.status === 'available')) {
      return 'available';
    }
    if (matchingReq) {
      return matchingReq.status;
    }
    return item.status || 'none';
  };

  const matchesGenre = (item: MediaItem, genre: string | null) => {
    if (!genre) return true;
    if (!item.genres || item.genres.length === 0) return false;
    const filterLower = genre.toLowerCase();
    return item.genres.some(g => {
      const gLower = g.toLowerCase();
      switch (filterLower) {
        case 'action': return gLower.includes('action');
        case 'aventure': return gLower.includes('aventure') || gLower.includes('adventure');
        case 'animation': return gLower.includes('animation');
        case 'comédie': return gLower.includes('comédie') || gLower.includes('comedie') || gLower.includes('comedy');
        case 'crime': return gLower.includes('crime') || gLower.includes('policier');
        case 'documentaire': return gLower.includes('documentaire') || gLower.includes('documentary');
        case 'drame': return gLower.includes('drame') || gLower.includes('drama');
        case 'famille': return gLower.includes('famille') || gLower.includes('family') || gLower.includes('familial');
        case 'fantastique': return gLower.includes('fantastique') || gLower.includes('fantasy');
        case 'horreur': return gLower.includes('horreur') || gLower.includes('horror') || gLower.includes('épouvante');
        case 'mystère': return gLower.includes('mystère') || gLower.includes('mystere') || gLower.includes('mystery');
        case 'romance': return gLower.includes('romance');
        case 'sci-fi': return gLower.includes('sci-fi') || gLower.includes('science-fiction') || gLower.includes('science fiction');
        case 'thriller': return gLower.includes('thriller');
        default: return gLower.includes(filterLower);
      }
    });
  };

  const filteredResults = searchResults.filter(item => matchesGenre(item, selectedGenre));

  return (
    <div className="space-y-6 pb-16 text-zinc-100 font-sans text-left">
      {/* Top Header Navigation & Inline Filter Pills */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-zinc-800/80 pb-4">
        <div className="flex items-center gap-3.5">
          <button
            onClick={onClearSearch}
            className="px-3 py-2 rounded-xl bg-[#111113] border border-zinc-800 hover:border-zinc-600 hover:bg-zinc-900 text-zinc-300 hover:text-white transition-all flex items-center gap-2 text-xs font-semibold cursor-pointer shrink-0"
          >
            <ArrowLeft size={14} />
            <span>Retour</span>
          </button>
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-bold text-white tracking-tight flex items-center flex-wrap gap-2">
              <span>Résultats pour</span>
              <span className="text-zinc-300">« {searchQuery} »</span>
              {!isSearching && (
                <span className="text-[11px] font-mono font-semibold bg-[#111113] border border-zinc-800 text-zinc-400 px-2.5 py-0.5 rounded-full">
                  {filteredResults.length} {filteredResults.length > 1 ? 'résultats' : 'résultat'}
                </span>
              )}
            </h1>
          </div>
        </div>

        {/* Compact Genre Filter Pills */}
        {!isSearching && searchResults.length > 0 && (
          <div className="flex items-center flex-wrap gap-1.5">
            {[
              { label: 'Tous', value: null, icon: Layers },
              { label: 'Action', value: 'Action', icon: Flame },
              { label: 'Aventure', value: 'Aventure', icon: Compass },
              { label: 'Animation', value: 'Animation', icon: Sparkles },
              { label: 'Comédie', value: 'Comédie', icon: Smile },
              { label: 'Crime', value: 'Crime', icon: ShieldAlert },
              { label: 'Documentaire', value: 'Documentaire', icon: BookOpen },
              { label: 'Drame', value: 'Drame', icon: Clapperboard },
              { label: 'Famille', value: 'Famille', icon: Users },
              { label: 'Fantastique', value: 'Fantastique', icon: Wand2 },
              { label: 'Horreur', value: 'Horreur', icon: Ghost },
              { label: 'Mystère', value: 'Mystère', icon: Search },
              { label: 'Romance', value: 'Romance', icon: Heart },
              { label: 'Sci-Fi', value: 'Sci-Fi', icon: Orbit },
              { label: 'Thriller', value: 'Thriller', icon: Zap }
            ].map((genre) => {
              const Icon = genre.icon;
              const isActive = selectedGenre === genre.value;
              return (
                <button
                  key={genre.label}
                  onClick={() => setSelectedGenre(genre.value)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer border ${
                    isActive
                      ? 'bg-white text-zinc-950 border-white'
                      : 'bg-[#111113] text-zinc-400 border-zinc-800 hover:text-white hover:border-zinc-700'
                  }`}
                >
                  <Icon size={12} />
                  <span>{genre.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Main Results Content View */}
      {isSearching ? (
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-xs text-zinc-200 font-mono">
            <Sparkles size={14} className="animate-pulse text-zinc-300" />
            <span>Recherche intelligente avec Gemini et indexation TMDB en cours...</span>
          </div>
          <PosterGridSkeleton count={12} />
        </div>
      ) : searchResults.length === 0 ? (
        <div className="py-20 bg-[#111113]/60 border border-zinc-800 rounded-2xl text-center text-gray-400 flex flex-col items-center justify-center gap-3">
          <div className="w-16 h-16 rounded-2xl bg-zinc-900 border border-zinc-700 flex items-center justify-center text-zinc-300 shadow-inner">
            <Film size={32} />
          </div>
          <div>
            <h3 className="text-base font-bold text-white">Aucun résultat trouvé</h3>
            <p className="text-xs text-gray-400 mt-1">
              Aucun film ou série ne correspond à la recherche <span className="text-zinc-200 font-semibold">"{searchQuery}"</span>.
            </p>
          </div>
          <button
            onClick={onClearSearch}
            className="mt-2 px-4 py-2 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 font-bold text-xs transition-all shadow-md cursor-pointer"
          >
            Réinitialiser la recherche
          </button>
        </div>
      ) : filteredResults.length === 0 ? (
        <div className="py-14 bg-[#111113]/40 border border-zinc-800/80 rounded-2xl text-center text-gray-400 flex flex-col items-center gap-2">
          <Filter size={24} className="text-zinc-300 animate-pulse" />
          <p className="text-xs font-semibold">Aucun résultat ne correspond au filtre "{selectedGenre}".</p>
          <button onClick={() => setSelectedGenre(null)} className="text-xs text-zinc-300 hover:underline">
            Effacer le filtre de genre
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-5">
          {filteredResults.map((item) => {
            const effectiveStatus = getEffectiveStatus(item);
            const isAvailable = effectiveStatus === 'available';
            const isPartiallyAvailable = effectiveStatus === 'partially_available';
            const isError = effectiveStatus === 'error';
            const isDownloading = effectiveStatus === 'downloading';
            const isPendingOrApproved = ['pending', 'requested', 'approved'].includes(effectiveStatus);
            const isDeclined = effectiveStatus === 'declined';

            return (
              <motion.div
                key={item.id}
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                onClick={() => onSelectMedia(item)}
                className="group relative bg-[#111113] border border-zinc-800 hover:border-zinc-500 rounded-2xl overflow-hidden shadow-lg hover:shadow-black/40 transition-all cursor-pointer flex flex-col justify-between"
              >
                {/* Poster Container */}
                <div className="relative aspect-[2/3] overflow-hidden bg-[#111113]">
                  <img
                    src={item.posterUrl || 'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=400&auto=format&fit=crop&q=80'}
                    alt={item.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover group-hover:scale-105 transition-all duration-300"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />

                  {/* Media Type Badge */}
                  <div className="absolute top-2 left-2 z-10">
                    <span className="px-1.5 py-0.5 rounded bg-black/80 backdrop-blur-md text-[9px] font-black text-white font-mono border border-white/20 uppercase flex items-center gap-1">
                      {item.type === 'movie' ? <Film size={9} className="text-zinc-300" /> : <Tv size={9} className="text-zinc-300" />}
                      <span>{item.type === 'movie' ? 'Film' : 'Série'}</span>
                    </span>
                  </div>

                  {/* Status Badge */}
                  <div className="absolute top-2 right-2 z-10">
                    {isAvailable ? (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-950/90 backdrop-blur-md text-[9px] font-bold text-emerald-300 font-mono border border-emerald-500/50 flex items-center gap-1 shadow-md" title="Disponible">
                        <Check size={10} className="text-emerald-400" />
                        <span className="hidden sm:inline">Dispo</span>
                      </span>
                    ) : isPartiallyAvailable ? (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-950/90 backdrop-blur-md text-[9px] font-bold text-emerald-300 font-mono border border-emerald-500/40 flex items-center gap-1 shadow-md" title="Partiellement disponible">
                        <Check size={10} className="text-emerald-400" />
                        <span className="hidden sm:inline">Partiel</span>
                      </span>
                    ) : isError ? (
                      <span className="px-1.5 py-0.5 rounded bg-amber-950/90 backdrop-blur-md text-[9px] font-bold text-amber-300 font-mono border border-amber-500/50 flex items-center gap-1 shadow-md" title="Erreur / Téléchargement bloqué">
                        <AlertTriangle size={10} className="text-amber-400" />
                        <span className="hidden sm:inline">Erreur</span>
                      </span>
                    ) : isDownloading ? (
                      <span className="px-1.5 py-0.5 rounded bg-blue-950/90 backdrop-blur-md text-[9px] font-bold text-blue-300 font-mono border border-blue-500/50 flex items-center gap-1 shadow-md" title="Téléchargement en cours">
                        <Download size={10} className="text-blue-400 animate-bounce" />
                        <span className="hidden sm:inline">En cours</span>
                      </span>
                    ) : isPendingOrApproved ? (
                      <span className="px-1.5 py-0.5 rounded bg-zinc-900 backdrop-blur-md text-[9px] font-bold text-zinc-200 font-mono border border-zinc-700 flex items-center gap-1 shadow-md" title="Demande enregistrée">
                        <Clock size={10} className="text-zinc-300" />
                        <span className="hidden sm:inline">Demandé</span>
                      </span>
                    ) : isDeclined ? (
                      <span className="px-1.5 py-0.5 rounded bg-rose-950/90 backdrop-blur-md text-[9px] font-bold text-rose-300 font-mono border border-rose-500/50 flex items-center gap-1 shadow-md" title="Refusé">
                        <Ban size={10} className="text-rose-400" />
                        <span className="hidden sm:inline">Refusé</span>
                      </span>
                    ) : (
                      <span className="px-1.5 py-0.5 rounded bg-black/80 backdrop-blur-md text-[9px] font-medium text-gray-300 font-mono border border-gray-700/60 flex items-center gap-1 shadow-md" title="Non demandé">
                        <Plus size={10} className="text-zinc-300" />
                        <span className="hidden sm:inline">À demander</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Info Text */}
                <div className="p-3 space-y-1">
                  <h4 className="text-xs font-bold text-white group-hover:text-white transition-colors line-clamp-1 leading-tight">
                    {item.title}
                  </h4>
                  <div className="flex items-center justify-between text-[11px] text-gray-400">
                    <span>{item.releaseDate ? item.releaseDate.substring(0, 4) : ''}</span>
                    {item.rating > 0 && (
                      <span className="text-yellow-400 font-bold flex items-center gap-0.5">
                        <Star size={10} className="fill-yellow-400" />
                        {item.rating.toFixed(1)}
                      </span>
                    )}
                  </div>

                  {/* Text Status line */}
                  <div className="pt-1.5 border-t border-zinc-800/80 flex items-center justify-between text-[10px]">
                    {isAvailable ? (
                      <span className="text-emerald-400 font-semibold flex items-center gap-1 truncate">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"></span>
                        Disponible
                      </span>
                    ) : isPartiallyAvailable ? (
                      <span className="text-emerald-300 font-semibold flex items-center gap-1 truncate">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"></span>
                        Partiel
                      </span>
                    ) : isError ? (
                      <span className="text-amber-400 font-semibold flex items-center gap-1 truncate">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"></span>
                        Erreur / Bloqué
                      </span>
                    ) : isDownloading ? (
                      <span className="text-blue-400 font-semibold flex items-center gap-1 truncate">
                        <span className="w-1.5 h-1.5 rounded-full bg-blue-400 animate-pulse shrink-0"></span>
                        En cours
                      </span>
                    ) : isPendingOrApproved ? (
                      <span className="text-zinc-200 font-semibold flex items-center gap-1 truncate">
                        <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 shrink-0"></span>
                        Demandé
                      </span>
                    ) : isDeclined ? (
                      <span className="text-rose-400 font-semibold flex items-center gap-1 truncate">
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-400 shrink-0"></span>
                        Refusé
                      </span>
                    ) : (
                      <span className="text-gray-400 font-normal flex items-center gap-1 truncate">
                        <span className="w-1.5 h-1.5 rounded-full bg-gray-600 shrink-0"></span>
                        Non demandé
                      </span>
                    )}
                  </div>
                </div>
              </motion.div>
            );
          })}
        </div>
      )}
    </div>
  );
};
