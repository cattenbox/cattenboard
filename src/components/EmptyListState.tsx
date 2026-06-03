type EmptyListStateProps = {
  message: string;
  suggestions?: string[];
  onSelectPrompt?: (prompt: string) => void;
};

export function EmptyListState({ message, suggestions, onSelectPrompt }: EmptyListStateProps) {
  return (
    <div className="col-span-full flex flex-col items-center justify-center gap-4 px-5 py-12 text-center rounded-2xl bg-gradient-to-b from-white/20 to-transparent dark:from-slate-900/10 dark:to-transparent border border-slate-200/20 dark:border-slate-800/20 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)] relative overflow-hidden">
      
      {/* Ambient glow backdrop */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 size-72 rounded-full bg-[radial-gradient(circle_at_center,rgba(var(--theme-rgb),0.06),transparent_65%)] pointer-events-none blur-xl" />

      {/* SVG Illustration Container */}
      <div className="relative z-10 grid aspect-square w-[min(140px,38vw)] max-w-full place-items-center" aria-hidden="true">
        <svg className="h-full w-full drop-shadow-md overflow-visible" viewBox="40 10 150 165" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">
          <defs>
            <linearGradient id="empty-list-paper" x1="36" x2="178" y1="28" y2="152" gradientUnits="userSpaceOnUse">
              <stop stopColor="#ffffff" />
              <stop offset="1" stopColor="#f4f7fb" />
            </linearGradient>
            <linearGradient id="empty-list-accent" x1="74" x2="174" y1="42" y2="132" gradientUnits="userSpaceOnUse">
              <stop stopColor="#8b5cf6" />
              <stop offset="0.52" stopColor="#06b6d4" />
              <stop offset="1" stopColor="#22c55e" />
            </linearGradient>
          </defs>

          {/* Layer 1: Background paper and shadow, floating gently */}
          <g className="animate-float-gentle origin-center">
            <ellipse cx="108" cy="148" rx="56" ry="9" fill="#eef5ff" className="dark:fill-slate-900/30" />
            <path d="M71 30h60l25 25v90a9 9 0 0 1-9 9H71a9 9 0 0 1-9-9V39a9 9 0 0 1 9-9Z" fill="url(#empty-list-paper)" stroke="#dbe5f0" className="dark:fill-slate-950/80 dark:stroke-slate-800" strokeWidth="2" />
            <path d="M131 31v25a8 8 0 0 0 8 8h24" fill="#eaf1fb" stroke="#dbe5f0" className="dark:fill-slate-900 dark:stroke-slate-800" strokeWidth="2" />
            <rect x="80" y="78" width="60" height="8" rx="4" fill="#d5deea" className="dark:fill-slate-800" />
            <rect x="80" y="96" width="40" height="8" rx="4" fill="#d5deea" className="dark:fill-slate-800" />
            <rect x="80" y="114" width="50" height="8" rx="4" fill="#d5deea" className="dark:fill-slate-800" />
            <path d="M46 135h20M150 152h24M38 84h14M164 40h15" stroke="#dbe5f0" className="dark:stroke-slate-800" strokeLinecap="round" strokeWidth="3" />
          </g>

          {/* Layer 2: Foreground active badge, floating with offset */}
          <g className="animate-float-accent">
            <rect x="52" y="65" width="44" height="44" rx="12" fill="url(#empty-list-accent)" opacity="0.94" />
            <path d="M66 82h16M66 92h20" stroke="#ffffff" strokeLinecap="round" strokeWidth="4.5" />
          </g>

          {/* Layer 3: Status indicator bubble, pulsing */}
          <g className="animate-pulse-light">
            <circle cx="164" cy="128" r="18" fill="#ffffff" stroke="#dbe5f0" className="dark:fill-slate-900 dark:stroke-slate-800" strokeWidth="2" />
            <path d="m157 128 5 5 10-12" fill="none" stroke="#10b981" strokeLinecap="round" strokeLinejoin="round" strokeWidth="4.5" />
          </g>
        </svg>
      </div>

      {/* Stepped Text Group */}
      <div className="space-y-1.5 max-w-sm relative z-10">
        <h3 className="text-sm font-black text-slate-850 dark:text-slate-200">
          {suggestions && suggestions.length > 0 ? "准备好开始创造了吗？" : "暂无内容"}
        </h3>
        <p className="m-0 text-xs font-semibold text-slate-400 dark:text-slate-500 leading-relaxed">
          {message}
        </p>
      </div>

      {/* Quick-Start suggestions */}
      {suggestions && suggestions.length > 0 && onSelectPrompt && (
        <div className="flex flex-wrap items-center justify-center gap-2 mt-2.5 max-w-md relative z-10">
          {suggestions.map((s, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => onSelectPrompt(s)}
              className="text-[11px] font-bold px-3 py-1.5 rounded-full border border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-900/60 text-slate-550 dark:text-slate-400 hover:border-[color:var(--theme)] hover:text-[color:var(--theme)] hover:bg-[rgba(var(--theme-rgb),0.04)] dark:hover:bg-[rgba(var(--theme-rgb),0.08)] hover:-translate-y-0.5 transition-all duration-200 cursor-pointer shadow-sm shadow-slate-100/10"
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
