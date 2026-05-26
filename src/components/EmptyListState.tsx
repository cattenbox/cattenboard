type EmptyListStateProps = {
  message: string;
};

export function EmptyListState({ message }: EmptyListStateProps) {
  return (
    <div className="col-span-full grid w-full place-items-center gap-3 px-5 py-10 text-center">
      <div className="grid aspect-square w-[min(156px,42vw)] max-w-full place-items-center" aria-hidden="true">
        <svg className="h-full w-full drop-shadow-md" viewBox="50 0 160 180" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">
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
          <path d="M57 148c15 10 47 15 79 12 36-4 65-18 73-38 7-18-5-40-31-55-28-17-68-22-103-13-34 9-55 31-56 55-1 15 12 30 38 39Z" fill="#eef5ff" />
          <path d="M71 35h79l34 34v70a9 9 0 0 1-9 9H71a9 9 0 0 1-9-9V44a9 9 0 0 1 9-9Z" fill="url(#empty-list-paper)" stroke="#dbe5f0" strokeWidth="2" />
          <path d="M150 36v28a8 8 0 0 0 8 8h27" fill="#eaf1fb" stroke="#dbe5f0" strokeWidth="2" />
          <rect x="82" y="78" width="78" height="8" rx="4" fill="#d5deea" />
          <rect x="82" y="96" width="54" height="8" rx="4" fill="#d5deea" />
          <rect x="82" y="114" width="70" height="8" rx="4" fill="#d5deea" />
          <rect x="56" y="57" width="48" height="48" rx="14" fill="url(#empty-list-accent)" opacity="0.94" />
          <path d="M72 76h16M72 87h22" stroke="#ffffff" strokeLinecap="round" strokeWidth="5" />
          <circle cx="184" cy="118" r="20" fill="#ffffff" stroke="#dbe5f0" strokeWidth="2" />
          <path d="m176 118 6 6 12-14" fill="none" stroke="#10b981" strokeLinecap="round" strokeLinejoin="round" strokeWidth="5" />
          <path d="M50 129h27M164 156h29M40 78h16M184 34h17" stroke="#dbe5f0" strokeLinecap="round" strokeWidth="4" />
        </svg>
      </div>
      <p className="m-0 text-[15px] font-bold text-slate-500">{message}</p>
    </div>
  );
}
