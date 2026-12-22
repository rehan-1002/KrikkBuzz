export const TEAM_FULL_NAMES: Record<string, string> = {
  IND: 'India',
  AUS: 'Australia',
  ENG: 'England',
  PAK: 'Pakistan',
  SA: 'South Africa',
  NZ: 'New Zealand',
  SL: 'Sri Lanka',
  WI: 'West Indies',
};

export function TeamFlagBackdrop({ teamA, teamB }: { teamA: string; teamB: string }) {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-3xl" aria-hidden="true">
      {/* Left half: Team A (India tricolor SVG) */}
      <svg
        viewBox="0 0 300 200"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-y-0 left-0 h-full w-[58%] opacity-[0.28]"
        style={{ clipPath: 'polygon(0 0, 100% 0, 82% 100%, 0% 100%)' }}
      >
        {teamA === 'IND' ? (
          <>
            <rect width="300" height="67" y="0" fill="#FF9933" />
            <rect width="300" height="66" y="67" fill="#FFFFFF" />
            <rect width="300" height="67" y="133" fill="#138808" />
            <circle cx="135" cy="100" r="24" fill="none" stroke="#000080" strokeWidth="4" />
            <circle cx="135" cy="100" r="4" fill="#000080" />
            {Array.from({ length: 12 }).map((_, idx) => {
              const ang = (idx * 30 * Math.PI) / 180;
              return (
                <line
                  key={idx}
                  x1={135 + Math.cos(ang) * 24}
                  y1={100 + Math.sin(ang) * 24}
                  x2={135 - Math.cos(ang) * 24}
                  y2={100 - Math.sin(ang) * 24}
                  stroke="#000080"
                  strokeWidth="1.5"
                />
              );
            })}
          </>
        ) : (
          <rect width="300" height="200" fill="#3572EF" />
        )}
      </svg>

      {/* Right half: Team B (Australia flag SVG) */}
      <svg
        viewBox="0 0 300 200"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-y-0 right-0 h-full w-[58%] opacity-[0.30]"
        style={{ clipPath: 'polygon(18% 0, 100% 0, 100% 100%, 0% 100%)' }}
      >
        {teamB === 'AUS' ? (
          <>
            <rect width="300" height="200" fill="#012169" />
            <path d="M0 0L130 90M130 0L0 90" stroke="#FFFFFF" strokeWidth="14" />
            <path d="M0 0L130 90M130 0L0 90" stroke="#C8102E" strokeWidth="6" />
            <path d="M65 0V90M0 45H130" stroke="#FFFFFF" strokeWidth="22" />
            <path d="M65 0V90M0 45H130" stroke="#C8102E" strokeWidth="12" />
            {[
              [65, 148, 12],
              [225, 42, 7],
              [262, 82, 7],
              [220, 106, 7],
              [240, 152, 8],
              [254, 118, 4.5],
            ].map(([cx, cy, r], i) => (
              <circle key={i} cx={cx} cy={cy} r={r} fill="#FFFFFF" />
            ))}
          </>
        ) : (
          <rect width="300" height="200" fill="#3ABEF9" />
        )}
      </svg>

      {/* Crisp deep indigo readability veil + diagonal sheen */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(105deg, rgba(5,12,156,0.75) 0%, rgba(5,12,156,0.67) 49.4%, rgba(167,230,255,0.22) 50%, rgba(5,12,156,0.67) 50.6%, rgba(5,12,156,0.82) 100%)',
        }}
      />
    </div>
  );
}

export function MiniFlag({ code }: { code: string }) {
  if (code === 'IND') {
    return (
      <svg viewBox="0 0 24 16" className="h-4 w-6 rounded-[3px] shadow-sm ring-1 ring-white/40" aria-hidden="true">
        <rect width="24" height="5.4" y="0" fill="#FF9933" />
        <rect width="24" height="5.2" y="5.4" fill="#FFFFFF" />
        <rect width="24" height="5.4" y="10.6" fill="#138808" />
        <circle cx="12" cy="8" r="1.9" fill="none" stroke="#000080" strokeWidth="0.7" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 16" className="h-4 w-6 rounded-[3px] shadow-sm ring-1 ring-white/40" aria-hidden="true">
      <rect width="24" height="16" fill="#012169" />
      <path d="M0 0L10 7M10 0L0 7" stroke="#FFFFFF" strokeWidth="1.5" />
      <path d="M0 0L10 7M10 0L0 7" stroke="#C8102E" strokeWidth="0.7" />
      <path d="M5 0V7M0 3.5H10" stroke="#FFFFFF" strokeWidth="2.2" />
      <path d="M5 0V7M0 3.5H10" stroke="#C8102E" strokeWidth="1.1" />
      <circle cx="5" cy="12" r="1.2" fill="#FFFFFF" />
      <circle cx="18" cy="4.5" r="0.9" fill="#FFFFFF" />
      <circle cx="21" cy="8" r="0.9" fill="#FFFFFF" />
      <circle cx="17.5" cy="10.5" r="0.9" fill="#FFFFFF" />
      <circle cx="19" cy="13.5" r="1" fill="#FFFFFF" />
    </svg>
  );
}
