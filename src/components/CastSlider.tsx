import React, { useEffect, useState, useRef } from 'react';
import { ChevronLeft, ChevronRight, User, Award } from 'lucide-react';
import { CastMember, CrewMember } from '../types';
import { useI18n } from '../i18n';
import { cachedFetchJson } from '../utils/clientCache';

interface CastSliderProps {
  mediaId: string;
  mediaType: 'movie' | 'tv';
  onSelectPerson: (personId: number) => void;
}

export const CastSlider: React.FC<CastSliderProps> = ({ mediaId, mediaType, onSelectPerson }) => {
  const { t, lang } = useI18n();
  const [cast, setCast] = useState<CastMember[]>([]);
  const [crew, setCrew] = useState<CrewMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCrew, setShowCrew] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let isMounted = true;
    const fetchCredits = async () => {
      setLoading(true);
      // Never show the previous title's cast/crew while the new credits load or if they fail.
      setCast([]);
      setCrew([]);
      try {
        const cleanId = String(mediaId).replace("movie_", "").replace("tv_", "").replace("jellyfin_", "");
        const data = await cachedFetchJson(`/api/media/credits?type=${mediaType}&id=${cleanId}&lang=${lang}`);
        if (!data) throw new Error("Failed to fetch credits");
        if (isMounted) {
          setCast(data.cast || []);
          setCrew(data.crew || []);
        }
      } catch (err) {
        console.error("Error loading cast slider credits:", err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchCredits();
    return () => { isMounted = false; };
  }, [mediaId, mediaType, lang]);

  const scroll = (direction: 'left' | 'right') => {
    const el = scrollRef.current;
    if (!el) return;
    const firstCard = el.firstElementChild as HTMLElement | null;
    if (firstCard) {
      const style = window.getComputedStyle(el);
      const gap = parseFloat(style.columnGap || style.gap || '16') || 16;
      const cardStep = firstCard.offsetWidth + gap;
      const visibleCards = Math.max(1, Math.round((el.clientWidth + gap) / cardStep));
      const cardsPerClick = visibleCards >= 4 ? 3 : visibleCards;
      const currentIdx = Math.round(el.scrollLeft / cardStep);
      const targetIdx = direction === 'right' ? currentIdx + cardsPerClick : Math.max(0, currentIdx - cardsPerClick);
      el.scrollTo({ left: targetIdx * cardStep, behavior: 'smooth' });
      return;
    }
    const scrollAmount = direction === 'left' ? -el.clientWidth : el.clientWidth;
    el.scrollBy({ left: scrollAmount, behavior: 'smooth' });
  };

  if (loading) {
    return (
      <div className="space-y-4 pt-2" aria-hidden="true">
        <div className="flex items-center justify-between">
          <div className="h-5 w-36 rounded-lg skeleton-shimmer" />
          <div className="flex items-center gap-1.5">
            <div className="w-6 h-6 rounded-lg skeleton-shimmer" />
            <div className="w-6 h-6 rounded-lg skeleton-shimmer" />
          </div>
        </div>
        <div className="flex gap-4 overflow-hidden pb-3 pt-1 px-1">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div
              key={idx}
              className="flex-shrink-0 w-[calc((100%-32px)/3)] sm:w-[calc((100%-48px)/4)] md:w-[calc((100%-64px)/5)] space-y-2"
            >
              <div className="aspect-[2/3] w-full rounded-xl skeleton-shimmer border border-zinc-800/80" />
              <div className="h-3 w-4/5 rounded skeleton-shimmer" />
              <div className="h-2.5 w-3/5 rounded skeleton-shimmer" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (cast.length === 0 && crew.length === 0) {
    return null;
  }

  return (
    <div className="space-y-4 pt-2">
      {/* Header with Title and Scroll Controls */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <h3 className="text-sm font-extrabold text-white tracking-wide uppercase font-mono flex items-center gap-2">
            <User size={15} className="text-zinc-300" /> {t('detail.cast')}
          </h3>
          <span className="text-xs font-mono text-gray-400 bg-[#111113]/80 px-2.5 py-0.5 rounded-full border border-zinc-800">
            {cast.length} {t('detail.actors')}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {crew.length > 0 && (
            <button
              onClick={() => setShowCrew(!showCrew)}
              className="text-xs font-semibold text-zinc-300 hover:text-white transition-colors mr-2 cursor-pointer flex items-center gap-1"
            >
              <Award size={13} />
              <span>{showCrew ? t('detail.hideCrew') : t('detail.viewFullCast')}</span>
            </button>
          )}

          <button
            onClick={() => scroll('left')}
            className="w-6 h-6 rounded-lg bg-zinc-800/80 hover:bg-zinc-700/90 text-zinc-200 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            aria-label={t('detail.previous')}
          >
            <ChevronLeft size={13} strokeWidth={2.5} />
          </button>
          <button
            onClick={() => scroll('right')}
            className="w-6 h-6 rounded-lg bg-zinc-800/80 hover:bg-zinc-700/90 text-zinc-200 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            aria-label={t('detail.next')}
          >
            <ChevronRight size={13} strokeWidth={2.5} />
          </button>
        </div>
      </div>

      {/* Cast Scrollable Carousel */}
      <div
        ref={scrollRef}
        className="flex gap-4 overflow-x-auto pb-3 pt-1 px-1 scroll-smooth no-scrollbar"
        style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
      >
        {cast.map((actor) => {
          const sharpProfileUrl = actor.profileUrl
            ? actor.profileUrl.replace(/\/t\/p\/(w\d+|h\d+|original)\//, '/t/p/h632/')
            : null;
          const profileSrcSet = actor.profileUrl && actor.profileUrl.includes('image.tmdb.org/t/p/')
            ? `${actor.profileUrl.replace(/\/t\/p\/(w\d+|h\d+|original)\//, '/t/p/w185/')} 185w, ${sharpProfileUrl} 421w`
            : undefined;
          return (
          <div
            key={actor.id}
            onClick={() => onSelectPerson(actor.id)}
            className="flex-shrink-0 w-[calc((100%-32px)/3)] sm:w-[calc((100%-48px)/4)] md:w-[calc((100%-64px)/5)] group cursor-pointer text-left"
          >
            <div className="relative aspect-[2/3] w-full rounded-xl overflow-hidden skeleton-shimmer border border-zinc-800 group-hover:border-zinc-500 shadow-md transition-colors duration-150">
              {sharpProfileUrl ? (
                <img
                  src={sharpProfileUrl}
                  srcSet={profileSrcSet}
                  sizes="(max-width: 640px) 120px, 180px"
                  alt={actor.name}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover object-top"
                  loading="lazy"
                  decoding="async"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center bg-[#111113] text-gray-600">
                  <User size={36} strokeWidth={1.5} />
                  <span className="text-[9px] text-gray-500 mt-1 font-mono">{t('detail.noPhoto')}</span>
                </div>
              )}
            </div>

            <div className="mt-2 space-y-0.5">
              <h4 className="text-xs font-bold text-white group-hover:text-white truncate leading-snug">
                {actor.name}
              </h4>
              <p className="text-[11px] text-gray-400 truncate leading-tight">
                {actor.character || t('detail.unknownRole')}
              </p>
            </div>
          </div>
          );
        })}
      </div>

      {/* Optional Crew Accordion/Section */}
      {showCrew && crew.length > 0 && (
        <div className="mt-4 p-4 rounded-xl bg-[#111113] border border-zinc-800 space-y-3">
          <h4 className="text-xs font-extrabold text-zinc-300 uppercase tracking-wider font-mono">
            {t('detail.crewHeading')}
          </h4>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {crew.map((member, idx) => (
              <div
                key={`${member.id}-${idx}`}
                onClick={() => onSelectPerson(member.id)}
                className="flex items-center gap-3 p-2 rounded-lg bg-[#111113]/60 hover:bg-zinc-900 border border-zinc-800/70 hover:border-zinc-500 cursor-pointer transition-all group"
              >
                {member.profileUrl ? (
                  <img
                    src={member.profileUrl}
                    alt={member.name}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="w-9 h-9 rounded-full object-cover border border-zinc-700 flex-shrink-0"
                  />
                ) : (
                  <div className="w-9 h-9 rounded-full bg-zinc-800 text-zinc-300 flex items-center justify-center font-bold text-xs flex-shrink-0">
                    {member.name[0]}
                  </div>
                )}
                <div className="overflow-hidden text-left">
                  <div className="text-xs font-bold text-white group-hover:text-white truncate">
                    {member.name}
                  </div>
                  <div className="text-[10px] text-gray-400 truncate font-mono">
                    {member.job || member.department}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
