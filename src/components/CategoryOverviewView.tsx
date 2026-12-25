import React, { useState } from 'react';
import { motion } from 'motion/react';
import { ChevronLeft, Film, Tv, Video, Tv2, Search } from 'lucide-react';

export const MOVIE_GENRES = [
  { id: 28, name: 'Action', overlay: 'bg-red-800/80', backdrop: 'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=600' },
  { id: 16, name: 'Animation', overlay: 'bg-cyan-600/80', backdrop: 'https://images.unsplash.com/photo-1563089145-599997674d42?w=600' },
  { id: 12, name: 'Aventure', overlay: 'bg-purple-700/80', backdrop: 'https://images.unsplash.com/photo-1464822759023-fed622ff2c3b?w=600' },
  { id: 35, name: 'Comédie', overlay: 'bg-amber-600/80', backdrop: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600' },
  { id: 80, name: 'Crime', overlay: 'bg-blue-800/80', backdrop: 'https://images.unsplash.com/photo-1478760329108-5c3ed9d495a0?w=600' },
  { id: 99, name: 'Documentaire', overlay: 'bg-stone-700/80', backdrop: 'https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?w=600' },
  { id: 18, name: 'Drame', overlay: 'bg-lime-900/85', backdrop: 'https://images.unsplash.com/photo-1485846234645-a62644f84728?w=600' },
  { id: 10751, name: 'Familial', overlay: 'bg-emerald-600/80', backdrop: 'https://images.unsplash.com/photo-1476703993599-0035a21b17a9?w=600' },
  { id: 14, name: 'Fantastique', overlay: 'bg-sky-600/80', backdrop: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=600' },
  { id: 10752, name: 'Guerre', overlay: 'bg-orange-700/85', backdrop: 'https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=600' },
  { id: 36, name: 'Histoire', overlay: 'bg-amber-900/85', backdrop: 'https://images.unsplash.com/photo-1461360370896-922624d12aa1?w=600' },
  { id: 27, name: 'Horreur', overlay: 'bg-zinc-950/90', backdrop: 'https://images.unsplash.com/photo-1509248961158-e54f6934749c?w=600' },
  { id: 10402, name: 'Musique', overlay: 'bg-indigo-700/80', backdrop: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=600' },
  { id: 9648, name: 'Mystère', overlay: 'bg-violet-900/85', backdrop: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=600' },
  { id: 10749, name: 'Romance', overlay: 'bg-pink-700/80', backdrop: 'https://images.unsplash.com/photo-1518199266791-5375a83190b7?w=600' },
  { id: 878, name: 'Science-Fiction', overlay: 'bg-teal-600/80', backdrop: 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=600' },
  { id: 53, name: 'Thriller', overlay: 'bg-zinc-800/85', backdrop: 'https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=600' },
  { id: 10770, name: 'Téléfilm', overlay: 'bg-rose-900/85', backdrop: 'https://images.unsplash.com/photo-1522869635100-9f4c5e86aa37?w=600' },
  { id: 37, name: 'Western', overlay: 'bg-yellow-800/85', backdrop: 'https://images.unsplash.com/photo-1506744038136-46273834b3fb?w=600' },
];

export const TV_GENRES = [
  { id: 10759, name: 'Action & Adventure', overlay: 'bg-purple-800/85', backdrop: 'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=600' },
  { id: 16, name: 'Animation', overlay: 'bg-cyan-600/85', backdrop: 'https://images.unsplash.com/photo-1563089145-599997674d42?w=600' },
  { id: 35, name: 'Comédie', overlay: 'bg-amber-600/85', backdrop: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600' },
  { id: 80, name: 'Crime', overlay: 'bg-blue-800/85', backdrop: 'https://images.unsplash.com/photo-1478760329108-5c3ed9d495a0?w=600' },
  { id: 99, name: 'Documentaire', overlay: 'bg-emerald-700/85', backdrop: 'https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?w=600' },
  { id: 18, name: 'Drame', overlay: 'bg-lime-900/85', backdrop: 'https://images.unsplash.com/photo-1485846234645-a62644f84728?w=600' },
  { id: 10751, name: 'Familial', overlay: 'bg-emerald-600/85', backdrop: 'https://images.unsplash.com/photo-1476703993599-0035a21b17a9?w=600' },
  { id: 10762, name: 'Kids', overlay: 'bg-pink-600/85', backdrop: 'https://images.unsplash.com/photo-1563089145-599997674d42?w=600' },
  { id: 9648, name: 'Mystère', overlay: 'bg-violet-900/85', backdrop: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=600' },
  { id: 10763, name: 'News', overlay: 'bg-sky-800/85', backdrop: 'https://images.unsplash.com/photo-1504711434969-e33886168f5c?w=600' },
  { id: 10764, name: 'Reality', overlay: 'bg-fuchsia-700/85', backdrop: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=600' },
  { id: 10765, name: 'Science-Fiction & Fantastique', overlay: 'bg-teal-600/85', backdrop: 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=600' },
  { id: 10766, name: 'Soap', overlay: 'bg-amber-900/85', backdrop: 'https://images.unsplash.com/photo-1518199266791-5375a83190b7?w=600' },
  { id: 10767, name: 'Talk', overlay: 'bg-zinc-900', backdrop: 'https://images.unsplash.com/photo-1522869635100-9f4c5e86aa37?w=600' },
  { id: 10768, name: 'War & Politics', overlay: 'bg-orange-800/85', backdrop: 'https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=600' },
  { id: 37, name: 'Western', overlay: 'bg-yellow-800/85', backdrop: 'https://images.unsplash.com/photo-1506744038136-46273834b3fb?w=600' },
];

export const STUDIOS = [
  { id: 2, name: 'Walt Disney Pictures' },
  { id: 25, name: '20th Century Studios' },
  { id: 5, name: 'Sony Pictures' },
  { id: 174, name: 'Warner Bros.' },
  { id: 33, name: 'Universal Pictures' },
  { id: 4, name: 'Paramount Pictures' },
  { id: 3, name: 'Pixar' },
  { id: 521, name: 'DreamWorks Animation' },
  { id: 420, name: 'Marvel Studios' },
  { id: 9993, name: 'DC Studios' },
  { id: 41077, name: 'A24' },
];

export const NETWORKS = [
  { id: 213, name: 'Netflix' },
  { id: 2739, name: 'Disney+' },
  { id: 1024, name: 'Prime Video' },
  { id: 2552, name: 'Apple TV+' },
  { id: 453, name: 'Hulu' },
  { id: 49, name: 'HBO / Max' },
  { id: 4330, name: 'Paramount+' },
  { id: 3353, name: 'Peacock' },
];

const STUDIO_LOGOS: Record<string, string> = {
  'Walt Disney Pictures': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/wdrCwmRnLFJhEoH8GSfymY85KHT.png',
  '20th Century Studios': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/nM2MfoMqzJQRiSynsDabOtFKetD.png',
  'Sony Pictures': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/xAb1o9HrSvKBo9mnXC8fJKDNu00.png',
  'Warner Bros.': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/zhD3hhtKB5qyv7ZeL4uLpNxgMVU.png',
  'Universal Pictures': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/8lvHyhjr8oUKOOy2dKXoALWKdp0.png',
  'Paramount Pictures': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/jay6WcMgagAklUt7i9Euwj1pzTF.png',
  'Pixar': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/1TjvGVDMYsj6JBxOAkUHpPEwLf7.png',
  'DreamWorks Animation': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/3BPX5VGBov8SDqTV7wC1L1xShAS.png',
  'Marvel Studios': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/mIkZDuulwMPzESbzF9lg3rD8CcO.png',
  'DC Studios': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/2Tc1P3Ac8M479naPp1kYT3izLS5.png',
  'A24': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/1ZXsGaFPgrgS6ZZGS37AqD5uU12.png',
};

const NETWORK_LOGOS: Record<string, string> = {
  'Netflix': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/wwemzKWzjKYJFfCeiB57q3r4Bcm.png',
  'Disney+': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/1edZOYAfoyZyZ3rklNSiUpXX30Q.png',
  'Prime Video': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/w7HfLNm9CWwRmAMU58udl2L7We7.png',
  'Apple TV+': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/bngHRFi794mnMq34gfVcm9nDxN1.png',
  'Hulu': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/pqUTCleNUiTLAVlelGxUgWn1ELh.png',
  'HBO / Max': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/tuomPhY2UtuPTqqFnKMVHvSb724.png',
  'HBO': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/tuomPhY2UtuPTqqFnKMVHvSb724.png',
  'Paramount+': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/fi83B1oztoS47xxcemFdPMhIzK.png',
  'Peacock': 'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/gIAcGTjKKr0KOHL5s4O36roJ8p7.png',
};

export const StudioLogo = ({ name }: { name: string }) => {
  const logoUrl = STUDIO_LOGOS[name];
  if (logoUrl) {
    return (
      <img
        src={logoUrl}
        alt={name}
        loading="lazy"
        decoding="async"
        className="max-h-12 sm:max-h-14 max-w-[140px] sm:max-w-[160px] object-contain"
      />
    );
  }
  return <span className="text-white font-bold text-base">{name}</span>;
};

export const NetworkLogo = ({ name }: { name: string }) => {
  const logoUrl = NETWORK_LOGOS[name];
  if (logoUrl) {
    return (
      <img
        src={logoUrl}
        alt={name}
        loading="lazy"
        decoding="async"
        className="max-h-11 sm:max-h-12 max-w-[135px] sm:max-w-[155px] object-contain"
      />
    );
  }
  return <span className="text-white font-bold text-base">{name}</span>;
};

interface CategoryOverviewViewProps {
  initialTab?: 'studios' | 'networks' | 'tv_genres' | 'movie_genres';
  onBack?: () => void;
  onSelectGenre: (filterType: 'genre' | 'studio' | 'network', filterId: number, filterName: string, mediaType?: 'movie' | 'tv') => void;
}

export const CategoryOverviewView: React.FC<CategoryOverviewViewProps> = ({
  initialTab = 'studios',
  onBack,
  onSelectGenre
}) => {
  const [activeTab, setActiveTab] = useState<'studios' | 'networks' | 'tv_genres' | 'movie_genres'>(initialTab);
  const [search, setSearch] = useState('');

  React.useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
  }, [activeTab]);

  const titles = {
    studios: { title: 'Studios', subtitle: 'Explorez le catalogue par studio de production cinématographique' },
    networks: { title: 'Diffuseurs & Plateformes', subtitle: 'Explorez les séries télévisées par chaînes et services de streaming' },
    tv_genres: { title: 'Séries par genres', subtitle: 'Explorez toutes les séries télévisées classées par genre' },
    movie_genres: { title: 'Films par genres', subtitle: 'Explorez tous les films classés par genre' }
  };

  const filteredStudios = STUDIOS.filter(s => s.name.toLowerCase().includes(search.toLowerCase()));
  const filteredNetworks = NETWORKS.filter(n => n.name.toLowerCase().includes(search.toLowerCase()));
  const filteredTvGenres = TV_GENRES.filter(g => g.name.toLowerCase().includes(search.toLowerCase()));
  const filteredMovieGenres = MOVIE_GENRES.filter(g => g.name.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="space-y-6 pb-16 text-gray-100 font-sans">
      {/* Header Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-zinc-800 pb-5">
        <div className="flex items-center gap-3">
          {onBack && (
            <button
              onClick={onBack}
              className="p-2.5 rounded-xl bg-[#111113] hover:bg-zinc-800 text-gray-300 hover:text-white border border-zinc-800 transition-all cursor-pointer shadow-md group"
              title="Retour"
            >
              <ChevronLeft size={20} className="group-hover:-translate-x-0.5 transition-transform" />
            </button>
          )}
          <div>
            <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
              {titles[activeTab].title}
            </h1>
            <p className="text-xs text-gray-400 mt-0.5 font-medium">
              {titles[activeTab].subtitle}
            </p>
          </div>
        </div>

        {/* Tab Selection Switcher */}
        <div className="flex flex-wrap items-center gap-1.5 bg-[#111113] p-1.5 rounded-2xl border border-zinc-800 shadow-inner">
          <button
            onClick={() => setActiveTab('studios')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'studios' ? 'bg-white text-zinc-950 shadow-sm' : 'text-gray-400 hover:text-white'
            }`}
          >
            <Video size={13} />
            <span>Studios</span>
          </button>
          <button
            onClick={() => setActiveTab('networks')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'networks' ? 'bg-white text-zinc-950 shadow-sm' : 'text-gray-400 hover:text-white'
            }`}
          >
            <Tv2 size={13} />
            <span>Diffuseurs</span>
          </button>
          <button
            onClick={() => setActiveTab('tv_genres')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'tv_genres' ? 'bg-white text-zinc-950 shadow-sm' : 'text-gray-400 hover:text-white'
            }`}
          >
            <Tv size={13} />
            <span>Séries Genres</span>
          </button>
          <button
            onClick={() => setActiveTab('movie_genres')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'movie_genres' ? 'bg-white text-zinc-950 shadow-sm' : 'text-gray-400 hover:text-white'
            }`}
          >
            <Film size={13} />
            <span>Films Genres</span>
          </button>
        </div>
      </div>

      {/* Filter / Search Bar */}
      <div className="relative max-w-md">
        <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500" />
        <input
          type="text"
          placeholder="Filtrer la liste..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full bg-[#111113] border border-zinc-800 rounded-xl py-2.5 pl-10 pr-4 text-xs text-zinc-200 outline-none focus:border-zinc-400 transition-colors"
        />
      </div>

      {/* Content Grid */}
      {activeTab === 'studios' && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
          {filteredStudios.map((st) => (
            <motion.button
              key={st.id}
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => onSelectGenre('studio', st.id, st.name, 'movie')}
              className="h-[120px] rounded-2xl bg-[#131722] hover:bg-[#181e2c] border border-[#242b3d] hover:border-zinc-500 shadow-lg transition-all flex items-center justify-center p-6 cursor-pointer group relative overflow-hidden"
            >
              <div className="absolute inset-0 bg-gradient-to-tr from-white/5 to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
              <div className="relative z-10 opacity-90 group-hover:opacity-100 group-hover:scale-105 transition-all">
                <StudioLogo name={st.name} />
              </div>
            </motion.button>
          ))}
        </div>
      )}

      {activeTab === 'networks' && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
          {filteredNetworks.map((net) => (
            <motion.button
              key={net.id}
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => onSelectGenre('network', net.id, net.name, 'tv')}
              className="h-[120px] rounded-2xl bg-[#131722] hover:bg-[#181e2c] border border-[#242b3d] hover:border-cyan-500/50 shadow-lg transition-all flex items-center justify-center p-6 cursor-pointer group relative overflow-hidden"
            >
              <div className="absolute inset-0 bg-gradient-to-tr from-cyan-900/10 to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
              <div className="relative z-10 opacity-90 group-hover:opacity-100 group-hover:scale-105 transition-all">
                <NetworkLogo name={net.name} />
              </div>
            </motion.button>
          ))}
        </div>
      )}

      {activeTab === 'tv_genres' && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
          {filteredTvGenres.map((g) => (
            <motion.button
              key={g.id}
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => onSelectGenre('genre', g.id, g.name, 'tv')}
              className="relative h-[115px] rounded-2xl overflow-hidden shadow-lg border border-white/10 group cursor-pointer"
            >
              <img
                src={g.backdrop}
                alt={g.name}
                loading="lazy"
                decoding="async"
                className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
              />
              <div className={`absolute inset-0 ${g.overlay} opacity-85 group-hover:opacity-95 transition-opacity`} />
              <div className="relative z-10 w-full h-full flex items-center justify-center p-4">
                <span className="text-xl font-black text-white tracking-wide text-center drop-shadow-md">
                  {g.name}
                </span>
              </div>
            </motion.button>
          ))}
        </div>
      )}

      {activeTab === 'movie_genres' && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
          {filteredMovieGenres.map((g) => (
            <motion.button
              key={g.id}
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => onSelectGenre('genre', g.id, g.name, 'movie')}
              className="relative h-[115px] rounded-2xl overflow-hidden shadow-lg border border-white/10 group cursor-pointer"
            >
              <img
                src={g.backdrop}
                alt={g.name}
                loading="lazy"
                decoding="async"
                className="absolute inset-0 w-full h-full object-cover group-hover:scale-110 transition-transform duration-500"
              />
              <div className={`absolute inset-0 ${g.overlay} opacity-85 group-hover:opacity-95 transition-opacity`} />
              <div className="relative z-10 w-full h-full flex items-center justify-center p-4">
                <span className="text-xl font-black text-white tracking-wide text-center drop-shadow-md">
                  {g.name}
                </span>
              </div>
            </motion.button>
          ))}
        </div>
      )}
    </div>
  );
};
