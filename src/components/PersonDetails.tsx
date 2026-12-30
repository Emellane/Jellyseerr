import React, { useState, useEffect, useRef } from 'react';
import { HeroDetailSkeleton } from './Skeleton';
import { 
  User, 
  Film, 
  ChevronLeft, 
  ExternalLink, 
  Calendar, 
  MapPin, 
  Star, 
  Clock, 
  Loader2, 
  X, 
  Check,
  AlertTriangle
} from 'lucide-react';
import { PersonDetails as PersonDetailsType, PersonAppearanceMedia, MediaItem } from '../types';
import { useI18n } from '../i18n';
import { FollowButton } from './FollowButton';

interface PersonDetailsProps {
  personId: number;
  onBack: () => void;
  onSelectMedia: (media: MediaItem) => void;
  currentUserId?: string;
}

export const PersonDetails: React.FC<PersonDetailsProps> = ({
  personId,
  onBack,
  onSelectMedia,
  currentUserId
}) => {
  const { t, lang } = useI18n();
  const [person, setPerson] = useState<PersonDetailsType | null>(null);
  const [appearances, setAppearances] = useState<PersonAppearanceMedia[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingCredits, setLoadingCredits] = useState(true);
  const [bioExpanded, setBioExpanded] = useState(false);
  const [selectedFilter, setSelectedFilter] = useState<'all' | 'movie' | 'tv'>('all');
  const [sortBy, setSortBy] = useState<'popularity' | 'date'>('popularity');
  const [imageLoaded, setImageLoaded] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  // Pagination / Lazy loading state for long filmography lists
  const [visibleCount, setVisibleCount] = useState(24);
  const observerTarget = useRef<HTMLDivElement>(null);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
    let isMounted = true;
    const controller = new AbortController();
    const fetchPerson = async () => {
      // Drop the previously displayed person so a failed fetch for another
      // personId never keeps showing the old actor's details and filmography.
      setPerson(null);
      setAppearances([]);
      setLoading(true);
      setLoadingCredits(true);
      try {
        const [resDetails, resCredits] = await Promise.all([
          fetch(`/api/person/${personId}?lang=${lang}`, { signal: controller.signal }),
          fetch(`/api/person/${personId}/combined_credits?lang=${lang}`, { signal: controller.signal })
        ]);

        if (resDetails.ok) {
          const detailsData = await resDetails.json();
          if (isMounted && !controller.signal.aborted) setPerson(detailsData);
        }

        if (resCredits.ok) {
          const creditsData = await resCredits.json();
          if (isMounted && !controller.signal.aborted) setAppearances(creditsData.cast || []);
        }
      } catch (err: any) {
        if (err?.name === "AbortError" || controller.signal.aborted) return;
        console.error("Erreur de chargement de l'acteur:", err);
      } finally {
        if (isMounted && !controller.signal.aborted) {
          setLoading(false);
          setLoadingCredits(false);
        }
      }
    };

    fetchPerson();
    return () => {
      isMounted = false;
      controller.abort();
    };
  }, [personId, lang, reloadKey]);

  // IntersectionObserver for continuous infinite loading of filmography items (matching Movies page)
  useEffect(() => {
    if (!observerTarget.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          setVisibleCount((prev) => prev + 18);
        }
      },
      { rootMargin: '900px 0px' }
    );

    observer.observe(observerTarget.current);

    return () => {
      observer.disconnect();
    };
  }, [appearances, selectedFilter, sortBy, visibleCount]);

  if (loading) {
    return <HeroDetailSkeleton />;
  }

  if (!person) {
    return (
      <div className="p-8 text-center space-y-4 bg-[#111113] rounded-2xl border border-zinc-800 my-8">
        <p className="text-gray-300">Acteur introuvable.</p>
        <div className="flex items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="px-4 py-2 bg-white hover:bg-zinc-200 text-zinc-950 font-bold rounded-xl text-xs transition-colors cursor-pointer"
          >
            Réessayer
          </button>
          <button
            type="button"
            onClick={onBack}
            className="px-4 py-2 bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 text-zinc-200 font-semibold rounded-xl text-xs transition-colors cursor-pointer"
          >
            Retourner au catalogue
          </button>
        </div>
      </div>
    );
  }

  // Filter & Sort filmography
  const filteredAppearances = appearances
    .filter((item) => {
      if (selectedFilter === 'movie') return item.type === 'movie';
      if (selectedFilter === 'tv') return item.type === 'tv';
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'date') {
        const dateA = new Date(a.releaseDate || '1970-01-01').getTime();
        const dateB = new Date(b.releaseDate || '1970-01-01').getTime();
        return dateB - dateA;
      }
      return (b.popularity || 0) - (a.popularity || 0);
    });

  const hasMoreAppearances = visibleCount < filteredAppearances.length;
  const displayedAppearances = hasMoreAppearances && filteredAppearances.length >= 6
    ? filteredAppearances.slice(0, Math.floor(Math.min(visibleCount, filteredAppearances.length) / 6) * 6)
    : filteredAppearances.slice(0, visibleCount);

  // Status Indicator pill
  const renderStatusPill = (status?: string) => {
    if (status === 'available') {
      return (
        <span className="w-6 h-6 rounded-full bg-emerald-500 text-white flex items-center justify-center shadow-lg shadow-emerald-950/80 border border-emerald-300/40" title="Disponible">
          <Check size={14} strokeWidth={3} />
        </span>
      );
    }
    if (status === 'partially_available') {
      return (
        <span className="w-6 h-6 rounded-full bg-amber-500 text-zinc-950 flex items-center justify-center shadow-lg border border-amber-300/60 text-[10px] font-bold" title="Partiellement disponible">
          ½
        </span>
      );
    }
    if (status === 'error') {
      return (
        <span className="w-6 h-6 rounded-full bg-amber-500 text-zinc-950 flex items-center justify-center shadow-lg border border-amber-300/60" title="Erreur / Téléchargement bloqué">
          <AlertTriangle size={12} strokeWidth={3} />
        </span>
      );
    }
    if (status === 'downloading') {
      return (
        <span className="w-6 h-6 rounded-full bg-blue-500 text-white flex items-center justify-center shadow-lg border border-blue-300/50" title="Téléchargement en cours">
          <Loader2 size={12} strokeWidth={3} className="animate-spin" />
        </span>
      );
    }
    if (status === 'requested' || status === 'approved' || status === 'pending') {
      return (
        <span className="w-6 h-6 rounded-full bg-zinc-800 text-white flex items-center justify-center shadow-lg border border-zinc-600" title="Demande en cours">
          <Clock size={13} />
        </span>
      );
    }
    if (status === 'declined') {
      return (
        <span className="w-6 h-6 rounded-full bg-rose-500 text-white flex items-center justify-center shadow-lg border border-rose-400/40" title="Demande refusée">
          <X size={12} strokeWidth={3} />
        </span>
      );
    }
    return null;
  };

  return (
    <div className="space-y-8 pb-16 text-zinc-100 font-sans">
      {/* Navigation Top Bar */}
      <div className="flex items-center justify-between">
        <button
          onClick={onBack}
          className="flex items-center gap-2 px-4 py-2 rounded-xl bg-[#111113] hover:bg-zinc-900 text-zinc-300 hover:text-white border border-zinc-800 transition-all text-xs font-bold cursor-pointer shadow-md"
        >
          <ChevronLeft size={16} />
          <span>Retour</span>
        </button>

        {/* Filter Selector (Tout / Films / Séries) */}
        <div className="flex items-center gap-1.5 bg-[#111113] p-1 rounded-xl border border-zinc-800 shadow-md">
          <button
            onClick={() => setSelectedFilter('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              selectedFilter === 'all'
                ? 'bg-white text-zinc-950 shadow-sm'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            Tout
          </button>
          <button
            onClick={() => setSelectedFilter('movie')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              selectedFilter === 'movie'
                ? 'bg-white text-zinc-950 shadow-sm'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            Films
          </button>
          <button
            onClick={() => setSelectedFilter('tv')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              selectedFilter === 'tv'
                ? 'bg-white text-zinc-950 shadow-sm'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            Séries
          </button>
        </div>
      </div>

      {/* Header Banner / Profile Card */}
      <div className="relative rounded-2xl overflow-hidden bg-[#111113] border border-zinc-800 p-6 sm:p-8 shadow-2xl">
        <div className="flex flex-col md:flex-row gap-6 md:gap-8 items-start">
          {/* Actor Profile Picture with Skeleton & Lazy Load */}
          <div className="relative shrink-0 w-32 h-32 sm:w-44 sm:h-44 md:w-52 md:h-52 rounded-full overflow-hidden border-4 border-zinc-700 shadow-2xl bg-[#111113] mx-auto md:mx-0">
            {!imageLoaded && (
              <div className="absolute inset-0 bg-zinc-800 animate-pulse flex items-center justify-center">
                <User size={48} className="text-gray-600" />
              </div>
            )}
            {person.profileUrl ? (
              <img
                src={person.profileUrl}
                alt={person.name}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onLoad={() => setImageLoaded(true)}
                className={`w-full h-full object-cover transition-opacity duration-300 ${
                  imageLoaded ? 'opacity-100' : 'opacity-0'
                }`}
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center bg-[#111113] text-gray-600">
                <User size={64} strokeWidth={1.5} />
                <span className="text-xs text-gray-500 mt-2 font-mono">Silhouette</span>
              </div>
            )}
          </div>

          {/* Actor Details Header */}
          <div className="flex-1 space-y-4 text-left w-full">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="text-3xl sm:text-4xl md:text-5xl font-black text-white tracking-tight">
                  {person.name}
                </h1>

                {/* Follow + Badges TMDB / IMDb */}
                <div className="flex items-center gap-2 flex-wrap">
                  <FollowButton
                    followType="person"
                    targetId={person.id}
                    name={person.name}
                    imageUrl={person.profileUrl}
                    userId={currentUserId}
                  />
                  {person.tmdbId && (
                    <a
                      href={`https://www.themoviedb.org/person/${person.tmdbId}`}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2.5 py-1 rounded-lg bg-teal-950/80 hover:bg-teal-900 text-teal-300 border border-teal-500/40 text-[11px] font-extrabold font-mono flex items-center gap-1.5 transition-all shadow-sm"
                    >
                      <span>TMDB</span>
                      <ExternalLink size={12} />
                    </a>
                  )}
                  {person.imdbId && (
                    <a
                      href={`https://www.imdb.com/name/${person.imdbId}`}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2.5 py-1 rounded-lg bg-amber-950/80 hover:bg-amber-900 text-amber-300 border border-amber-500/40 text-[11px] font-extrabold font-mono flex items-center gap-1.5 transition-all shadow-sm"
                    >
                      <span>IMDb</span>
                      <ExternalLink size={12} />
                    </a>
                  )}
                </div>
              </div>

              {/* Birth & Place info */}
              <div className="flex flex-wrap items-center gap-4 text-xs sm:text-sm text-gray-300 font-medium">
                {person.birthday && (
                  <div className="flex items-center gap-1.5 text-gray-300">
                    <Calendar size={14} className="text-zinc-300" />
                    <span>Né(e) le {person.birthday}</span>
                  </div>
                )}
                {person.placeOfBirth && (
                  <div className="flex items-center gap-1.5 text-gray-300">
                    <MapPin size={14} className="text-zinc-300" />
                    <span>{person.placeOfBirth}</span>
                  </div>
                )}
              </div>

              {/* Aliases / Also Known As */}
              {person.alsoKnownAs && person.alsoKnownAs.length > 0 && (
                <p className="text-xs text-gray-400 leading-relaxed font-mono">
                  <span className="text-zinc-300 font-bold">Aussi connu sous le(s) nom(s) :</span>{' '}
                  {person.alsoKnownAs.join(', ')}
                </p>
              )}
            </div>

            {/* Truncated Biography */}
            <div className="bg-[#09090b] p-4 rounded-xl border border-zinc-800 space-y-2">
              <p className="text-xs sm:text-sm text-gray-300 leading-relaxed">
                {bioExpanded
                  ? person.biography
                  : person.biography.length > 320
                  ? `${person.biography.slice(0, 320)}...`
                  : person.biography}
              </p>
              {person.biography.length > 320 && (
                <button
                  onClick={() => setBioExpanded(!bioExpanded)}
                  className="text-xs font-bold text-zinc-300 hover:text-white transition-colors flex items-center gap-1 cursor-pointer pt-1"
                >
                  <span>{bioExpanded ? 'Réduire' : 'En savoir plus (...)'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Apparitions / Filmography Section */}
      <div className="space-y-4">
        <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
          <h2 className="text-xl sm:text-2xl font-black text-white tracking-tight flex items-center gap-2">
            <Film size={22} className="text-zinc-300" />
            Apparitions ({filteredAppearances.length})
          </h2>

          <div className="flex items-center gap-3">
            <span className="text-xs text-gray-400 hidden sm:inline font-mono">Trier par :</span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'popularity' | 'date')}
              className="bg-[#111113] text-zinc-200 text-xs font-bold px-3 py-1.5 rounded-xl border border-zinc-800 outline-none cursor-pointer focus:border-zinc-500"
            >
              <option value="popularity">Popularité</option>
              <option value="date">Date de sortie décroissante</option>
            </select>
          </div>
        </div>

        {loadingCredits ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {Array.from({ length: 18 }).map((_, idx) => (
              <div key={idx} className="aspect-[2/3] rounded-xl bg-zinc-900 animate-pulse border border-zinc-800" />
            ))}
          </div>
        ) : displayedAppearances.length > 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {displayedAppearances.map((item) => (
              <div
                key={item.id}
                onClick={() => onSelectMedia(item)}
                className="group cursor-pointer flex flex-col"
              >
                <div className="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-zinc-900 border border-zinc-800 shadow-md group-hover:shadow-black/40 group-hover:border-zinc-500 transition-all">
                  <img
                    src={item.posterUrl}
                    alt={item.title}
                    loading="lazy"
                    decoding="async"
                    width={200}
                    height={300}
                    onError={(e) => {
                      const img = e.currentTarget;
                      // Never loop when even the fallback fails to load.
                      if (img.dataset.fallbackApplied === 'true') {
                        img.onerror = null;
                        return;
                      }
                      img.dataset.fallbackApplied = 'true';
                      img.src = 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=600';
                    }}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />

                  {/* Top-left TYPE BADGE */}
                  <div className="absolute top-2 left-2 z-20">
                    <span className="text-[9px] font-mono font-bold uppercase tracking-wider px-2 py-0.5 rounded shadow-md backdrop-blur-md bg-black/80 text-zinc-100 border border-zinc-700">
                      {item.type === 'movie' ? t('common.movieUpper') : t('common.seriesUpper')}
                    </span>
                  </div>

                  {/* Top-right Status Pill */}
                  <div className="absolute top-2 right-2 z-20">
                    {renderStatusPill(item.status)}
                  </div>

                  {/* Hover Overlay */}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent opacity-0 group-hover:opacity-100 transition-opacity p-3 flex flex-col justify-end z-10">
                    <p className="text-white font-bold text-xs line-clamp-2">{item.title}</p>
                    {item.rating > 0 && (
                      <div className="flex items-center gap-1 text-[10px] text-amber-400 font-mono mt-1">
                        <Star size={10} className="fill-amber-400" />
                        <span>{item.rating.toFixed(1)}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Role and Title dưới cart */}
                <div className="mt-2 space-y-0.5 px-0.5 text-left">
                  <h3 className="text-xs font-bold text-gray-100 group-hover:text-white transition-colors line-clamp-1">
                    {item.title}
                  </h3>
                  {item.character && (
                    <p className="text-[11px] text-gray-400 line-clamp-1 italic font-sans">
                      Rôle : {item.character}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="p-12 text-center text-gray-400 text-sm bg-[#111113]/40 rounded-xl border border-zinc-800">
            Aucune apparition disponible pour ce filtre.
          </div>
        )}

        {/* IntersectionObserver trigger target */}
        {hasMoreAppearances && <div ref={observerTarget} className="h-2 w-full" />}
      </div>
    </div>
  );
};
