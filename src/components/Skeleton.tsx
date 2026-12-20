import React from 'react';

export function PosterGridSkeleton({ count = 18 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4" aria-hidden="true">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="aspect-[2/3] w-full rounded-xl skeleton-shimmer border border-zinc-800/80 overflow-hidden relative"
        >
          <div className="absolute top-2 left-2 h-4 w-10 rounded bg-zinc-800/70" />
          <div className="absolute top-2 right-2 h-5 w-5 rounded-full bg-zinc-800/70" />
        </div>
      ))}
    </div>
  );
}

export function CarouselSkeleton({ count = 6, titleWidth = 'w-44' }: { count?: number; titleWidth?: string }) {
  return (
    <div className="space-y-3" aria-hidden="true">
      {titleWidth !== 'w-0' && (
        <div className="flex items-center justify-between px-1">
          <div className={`h-5 ${titleWidth} rounded-lg skeleton-shimmer`} />
          <div className="flex items-center gap-1.5">
            <div className="w-6 h-6 rounded-lg skeleton-shimmer" />
            <div className="w-6 h-6 rounded-lg skeleton-shimmer" />
          </div>
        </div>
      )}
      <div className="flex gap-4 overflow-hidden pb-1.5 pt-1 px-1">
        {Array.from({ length: count }).map((_, idx) => (
          <div
            key={idx}
            className="flex-shrink-0 w-[calc((100%-16px)/2)] sm:w-[calc((100%-32px)/3)] md:w-[calc((100%-48px)/4)] lg:w-[calc((100%-80px)/6)] aspect-[2/3] rounded-xl skeleton-shimmer border border-zinc-800/80 relative overflow-hidden"
          >
            <div className="absolute top-2 left-2 h-4 w-10 rounded bg-zinc-800/70" />
            <div className="absolute top-2 right-2 h-5 w-5 rounded-full bg-zinc-800/70" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function SagaSkeleton() {
  return (
    <div className="relative z-10 space-y-3" aria-hidden="true">
      <div className="h-3.5 w-36 rounded skeleton-shimmer" />
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
        {Array.from({ length: 5 }).map((_, idx) => (
          <div
            key={idx}
            className="aspect-[2/3] rounded-xl skeleton-shimmer border border-zinc-800/80 relative overflow-hidden"
          >
            <div className="absolute top-2 left-2 h-4 w-7 rounded bg-zinc-800/70" />
            <div className="absolute top-2 right-2 h-5 w-5 rounded-full bg-zinc-800/70" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function ListRowsSkeleton({ count = 5 }: { count?: number }) {
  return (
    <div className="space-y-2.5" aria-hidden="true">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="bg-[#111113] border border-zinc-800 rounded-xl p-4 flex items-center gap-4"
        >
          <div className="w-12 h-16 rounded-lg skeleton-shimmer border border-zinc-800/70 shrink-0" />
          <div className="flex-1 space-y-2.5 min-w-0">
            <div className="flex items-center gap-2">
              <div className="h-4 w-48 max-w-[60%] rounded skeleton-shimmer" />
              <div className="h-4 w-16 rounded skeleton-shimmer" />
            </div>
            <div className="h-3 w-1/2 max-w-[320px] rounded skeleton-shimmer" />
            <div className="h-1.5 w-full max-w-md rounded-full skeleton-shimmer" />
          </div>
          <div className="hidden sm:flex items-center gap-2 shrink-0">
            <div className="h-7 w-20 rounded-lg skeleton-shimmer" />
            <div className="h-7 w-24 rounded-lg skeleton-shimmer" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function HeroDetailSkeleton() {
  return (
    <div className="space-y-6" aria-hidden="true">
      <div className="relative rounded-2xl bg-[#111113] border border-zinc-800 min-h-[360px] sm:min-h-[410px] p-6 sm:p-8 flex flex-col justify-end overflow-hidden">
        <div className="flex flex-col sm:flex-row items-start sm:items-end gap-5 sm:gap-7">
          <div className="w-28 sm:w-40 md:w-44 aspect-[2/3] rounded-xl skeleton-shimmer border border-zinc-800 shrink-0" />
          <div className="flex-1 space-y-3.5 w-full max-w-xl">
            <div className="flex items-center gap-2">
              <div className="h-5 w-20 rounded-full skeleton-shimmer" />
              <div className="h-5 w-14 rounded-full skeleton-shimmer" />
              <div className="h-5 w-16 rounded-full skeleton-shimmer" />
            </div>
            <div className="h-9 w-3/4 rounded-lg skeleton-shimmer" />
            <div className="space-y-2">
              <div className="h-3.5 w-full rounded skeleton-shimmer" />
              <div className="h-3.5 w-5/6 rounded skeleton-shimmer" />
            </div>
            <div className="flex items-center gap-2.5 pt-1">
              <div className="h-10 w-36 rounded-xl skeleton-shimmer" />
              <div className="h-10 w-28 rounded-xl skeleton-shimmer" />
            </div>
          </div>
        </div>
      </div>
      <PosterGridSkeleton count={12} />
    </div>
  );
}

export function PageSuspenseSkeleton() {
  return (
    <div className="space-y-6" aria-hidden="true">
      <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="h-6 w-44 rounded-lg skeleton-shimmer" />
            <div className="h-3.5 w-72 max-w-full rounded skeleton-shimmer" />
          </div>
          <div className="flex items-center gap-2">
            <div className="h-8 w-24 rounded-lg skeleton-shimmer" />
            <div className="h-8 w-24 rounded-lg skeleton-shimmer" />
          </div>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="h-16 rounded-xl bg-[#09090b] border border-zinc-800/90 p-3 flex items-center justify-between">
              <div className="space-y-2">
                <div className="h-2.5 w-16 rounded skeleton-shimmer" />
                <div className="h-5 w-12 rounded skeleton-shimmer" />
              </div>
              <div className="w-8 h-8 rounded-lg skeleton-shimmer" />
            </div>
          ))}
        </div>
      </div>
      <PosterGridSkeleton count={12} />
    </div>
  );
}
