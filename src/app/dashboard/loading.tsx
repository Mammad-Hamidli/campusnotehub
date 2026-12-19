export default function DashboardLoading() {
  return (
    <div className="flex min-h-dvh w-full max-w-full flex-col overflow-x-clip bg-canvas lg:flex-row" aria-busy="true">
      {/* Desktop rail placeholder */}
      <div className="hidden w-64 shrink-0 border-r border-edge p-6 lg:block">
        <div className="mb-8 h-8 w-36 animate-pulse rounded-lg bg-surface" />
        <div className="space-y-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-10 w-full animate-pulse rounded-xl bg-surface" />
          ))}
        </div>
      </div>

      {/* Main feed shimmer */}
      <main className="mx-auto w-full max-w-2xl flex-1 space-y-4 px-4 py-6 lg:px-10">
        {/* Stories row */}
        <div className="flex gap-3 overflow-hidden pb-1">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex w-16 shrink-0 flex-col items-center gap-1.5">
              <div className="h-[60px] w-[60px] animate-pulse rounded-full bg-surface" />
              <div className="h-2.5 w-11 animate-pulse rounded bg-surface" />
            </div>
          ))}
        </div>

        {/* Filter pills */}
        <div className="flex gap-2 overflow-hidden pb-1">
          <div className="h-9 w-9 shrink-0 animate-pulse rounded-full bg-surface" />
          <div className="h-9 w-16 shrink-0 animate-pulse rounded-full bg-surface" />
          <div className="h-9 w-24 shrink-0 animate-pulse rounded-full bg-surface" />
          <div className="h-9 w-24 shrink-0 animate-pulse rounded-full bg-surface" />
        </div>

        {/* Feed cards */}
        <div className="space-y-3">
          <div className="card h-64 animate-pulse" />
          <div className="card h-56 animate-pulse" />
        </div>
      </main>
    </div>
  );
}
