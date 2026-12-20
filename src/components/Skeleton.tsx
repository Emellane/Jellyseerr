import React from 'react';

export function PosterGridSkeleton({ count = 18 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="aspect-[2/3] rounded-xl bg-zinc-900 border border-zinc-800/80 overflow-hidden animate-pulse relative"
        >
          <div className="absolute inset-0 bg-gradient-to-t from-zinc-950 via-transparent to-transparent" />
          <div className="absolute top-2 left-2 h-4 w-10 rounded bg-zinc-800" />
          <div className="absolute top-2 right-2 h-4 w-14 rounded-full bg-zinc-800" />
          <div className="absolute bottom-3 left-3 right-3 space-y-2">
            <div className="h-3.5 w-4/5 rounded bg-zinc-800" />
            <div className="h-2.5 w-1/2 rounded bg-zinc-800/70" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function CarouselSkeleton({ count = 7, titleWidth = 'w-44' }: { count?: number; titleWidth?: string }) {
  return (
    <div className="space-y-4 animate-pulse">
      <div className={`h-5 ${titleWidth} rounded bg-zinc-800/80`} />
      <div className="flex gap-4 overflow-hidden">
        {Array.from({ length: count }).map((_, idx) => (
          <div
            key={idx}
            className="w-36 sm:w-40 shrink-0 aspect-[2/3] rounded-xl bg-zinc-900 border border-zinc-800/80 relative overflow-hidden"
          >
            <div className="absolute bottom-3 left-3 right-3 space-y-1.5">
              <div className="h-3 w-3/4 rounded bg-zinc-800" />
              <div className="h-2.5 w-1/3 rounded bg-zinc-800/70" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function SagaSkeleton() {
  return (
    <div className="relative z-10 space-y-3 animate-pulse">
      <div className="h-3 w-40 rounded bg-zinc-800" />
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
        {Array.from({ length: 4 }).map((_, idx) => (
          <div
            key={idx}
            className="rounded-xl bg-[#111113] border border-zinc-800 overflow-hidden"
          >
            <div className="aspect-[2/3] bg-zinc-900" />
            <div className="p-2.5 space-y-1.5">
              <div className="h-3 w-4/5 rounded bg-zinc-800" />
              <div className="h-2.5 w-1/2 rounded bg-zinc-800/70" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ListRowsSkeleton({ count = 5 }: { count?: number }) {
  return (
    <div className="space-y-3 animate-pulse">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="bg-[#111113] border border-zinc-800 rounded-xl p-4 flex items-center gap-4"
        >
          <div className="w-14 h-20 rounded-lg bg-zinc-900 shrink-0" />
          <div className="flex-1 space-y-2.5">
            <div className="h-4 w-2/3 rounded bg-zinc-800" />
            <div className="h-3 w-1/3 rounded bg-zinc-800/70" />
            <div className="h-2 w-full rounded-full bg-zinc-800/60" />
          </div>
          <div className="h-7 w-24 rounded-lg bg-zinc-800 shrink-0" />
        </div>
      ))}
    </div>
  );
}

export function HeroDetailSkeleton() {
  return (
    <div className="space-y-8 animate-pulse">
      <div className="h-64 sm:h-80 rounded-2xl bg-zinc-900 border border-zinc-800 p-6 flex items-end gap-6">
        <div className="hidden sm:block w-36 h-52 rounded-xl bg-zinc-800 shrink-0" />
        <div className="flex-1 space-y-3">
          <div className="h-4 w-24 rounded-full bg-zinc-800" />
          <div className="h-8 w-1/2 rounded bg-zinc-800" />
          <div className="h-4 w-3/4 rounded bg-zinc-800/70" />
          <div className="flex gap-3 pt-2">
            <div className="h-10 w-36 rounded-xl bg-zinc-800" />
            <div className="h-10 w-28 rounded-xl bg-zinc-800/70" />
          </div>
        </div>
      </div>
      <PosterGridSkeleton count={12} />
    </div>
  );
}

export function PageSuspenseSkeleton() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="h-48 rounded-2xl bg-zinc-900 border border-zinc-800" />
      <PosterGridSkeleton count={16} />
    </div>
  );
}
