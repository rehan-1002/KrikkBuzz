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
      {/* Left half: Team A (India tricolor — balanced horizontal bands + unstretched Chakra) */}
      <div
        className="absolute inset-y-0 left-0 w-[56%] overflow-hidden opacity-[0.28]"
        style={{ clipPath: 'polygon(0 0, 100% 0, 84% 100%, 0 100%)' }}
      >
        {teamA === 'IND' ? (
          <div className="relative h-full w-full">
            <div className="h-1/3 w-full bg-[#FF9933]" />
            <div className="relative flex h-1/3 w-full items-center bg-white">
              <svg
                viewBox="0 0 64 64"
                className="ml-[18%] h-14 w-14 shrink-0 sm:ml-[24%] sm:h-20 sm:w-20"
              >
                <circle cx="32" cy="32" r="24" fill="none" stroke="#000080" strokeWidth="4" />
                <circle cx="32" cy="32" r="4" fill="#000080" />
                {Array.from({ length: 12 }).map((_, idx) => {
                  const ang = (idx * 30 * Math.PI) / 180;
                  return (
                    <line
                      key={idx}
                      x1={32 + Math.cos(ang) * 24}
                      y1={32 + Math.sin(ang) * 24}
                      x2={32 - Math.cos(ang) * 24}
                      y2={32 - Math.sin(ang) * 24}
                      stroke="#000080"
                      strokeWidth="1.6"
                    />
                  );
                })}
              </svg>
            </div>
            <div className="h-1/3 w-full bg-[#138808]" />
          </div>
        ) : (
          <div className="h-full w-full bg-[#3572EF]" />
        )}
      </div>

      {/* Right half: Team B (Australia — clean navy canvas + right-aligned stars + corner Union Jack) */}
      <div
        className="absolute inset-y-0 right-0 w-[56%] overflow-hidden opacity-[0.30]"
        style={{ clipPath: 'polygon(16% 0, 100% 0, 100% 100%, 0 100%)' }}
      >
        {teamB === 'AUS' ? (
          <div className="relative h-full w-full bg-[#012169]">
            <svg viewBox="0 0 120 72" className="absolute left-[18%] top-0 h-[44%] w-auto opacity-90 sm:left-[16%]">
              <rect width="120" height="72" fill="#012169" />
              <path d="M0 0L120 72M120 0L0 72" stroke="#FFFFFF" strokeWidth="12" />
              <path d="M0 0L120 72M120 0L0 72" stroke="#C8102E" strokeWidth="5" />
              <path d="M60 0V72M0 36H120" stroke="#FFFFFF" strokeWidth="20" />
              <path d="M60 0V72M0 36H120" stroke="#C8102E" strokeWidth="11" />
            </svg>
            <svg
              viewBox="0 0 160 160"
              className="absolute right-2 top-1/2 h-[78%] w-auto -translate-y-1/2 sm:right-5"
            >
              <circle cx="96" cy="24" r="7" fill="#FFFFFF" />
              <circle cx="132" cy="60" r="6.5" fill="#FFFFFF" />
              <circle cx="88" cy="78" r="6.5" fill="#FFFFFF" />
              <circle cx="108" cy="128" r="8" fill="#FFFFFF" />
              <circle cx="122" cy="96" r="4" fill="#FFFFFF" />
              <circle cx="34" cy="118" r="10" fill="#FFFFFF" />
            </svg>
          </div>
        ) : (
          <div className="h-full w-full bg-[#3ABEF9]" />
        )}
      </div>

      {/* Crisp deep indigo readability veil + clean diagonal VS sheen */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(104deg, rgba(5,12,156,0.74) 0%, rgba(5,12,156,0.68) 49.4%, rgba(167,230,255,0.22) 50%, rgba(5,12,156,0.68) 50.6%, rgba(5,12,156,0.80) 100%)',
        }}
      />
    </div>
  );
}

export function MiniFlag({ code }: { code: string }) {
  if (code === 'IND') {
    return (
      <svg viewBox="0 0 24 16" className="h-4 w-6 shrink-0 rounded-[3px] shadow-sm ring-1 ring-white/40" aria-hidden="true">
        <rect width="24" height="5.4" y="0" fill="#FF9933" />
        <rect width="24" height="5.2" y="5.4" fill="#FFFFFF" />
        <rect width="24" height="5.4" y="10.6" fill="#138808" />
        <circle cx="12" cy="8" r="1.9" fill="none" stroke="#000080" strokeWidth="0.7" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 16" className="h-4 w-6 shrink-0 rounded-[3px] shadow-sm ring-1 ring-white/40" aria-hidden="true">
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
