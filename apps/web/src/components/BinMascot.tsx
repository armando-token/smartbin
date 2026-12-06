import type { MascotSkinId } from '../utils/gamification';

export type BinMascotMood = 'happy' | 'alert' | 'celebrate';

interface BinMascotProps {
  readonly skinId?: MascotSkinId | string | null;
  readonly mood?: BinMascotMood;
  readonly size?: number;
}

export function BinMascot({
  skinId = 'mascot_classic',
  mood = 'happy',
  size = 44,
}: BinMascotProps) {
  const skin = skinId || 'mascot_classic';
  const bodyColor =
    mood === 'alert' ? '#B45309' : mood === 'celebrate' ? '#157347' : '#1D5FD6';

  return (
    <div className="sb-mascot-wrap" data-testid={`bin-mascot-${skin}`}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        role="img"
        aria-label={`Bino SmartBin companion (${skin})`}
      >
        {/* Optional accessories above bin lid */}
        {skin === 'mascot_fog_beanie' && (
          <g>
            <path d="M19 22 C19 10, 45 10, 45 22 Z" fill="#64748B" />
            <rect x="17" y="19" width="30" height="5" rx="2.5" fill="#334155" />
            <circle cx="32" cy="10" r="3.5" fill="#CBD5E1" />
          </g>
        )}

        {skin === 'mascot_chef_hat' && (
          <g>
            <path
              d="M21 21 C16 20, 15 12, 22 11 C24 7, 40 7, 42 11 C49 12, 48 20, 43 21 Z"
              fill="#FFFFFF"
              stroke="#475569"
              strokeWidth="1.8"
            />
            <rect x="21" y="19" width="22" height="4" rx="1.5" fill="#E2E8F0" stroke="#475569" strokeWidth="1.4" />
          </g>
        )}

        {skin === 'mascot_gold_crown' && (
          <g>
            <path
              d="M19 21 L21 10 L28 16 L32 8 L36 16 L43 10 L45 21 Z"
              fill="#F59E0B"
              stroke="#92400E"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
          </g>
        )}

        {/* Lid */}
        <rect x="15" y="22" width="34" height="5" rx="2.5" fill={bodyColor} />
        <rect x="26" y="19" width="12" height="3" rx="1.5" fill={bodyColor} opacity="0.85" />

        {/* Bin Body */}
        <path
          d="M18 27 H46 L43 54 C42.8 55.7 41.4 57 39.7 57 H24.3 C22.6 57 21.2 55.7 21 54 Z"
          fill={bodyColor}
        />

        {/* Friendly Screen Visor */}
        <rect x="22" y="32" width="20" height="13" rx="4" fill="#F8FAFC" />

        {/* Eyes + Expression */}
        {mood === 'celebrate' ? (
          <>
            <path d="M26 38 Q28 35 30 38" stroke="#0F172A" strokeWidth="2" strokeLinecap="round" />
            <path d="M34 38 Q36 35 38 38" stroke="#0F172A" strokeWidth="2" strokeLinecap="round" />
            <path d="M28 41 Q32 44 36 41" stroke="#157347" strokeWidth="2" strokeLinecap="round" />
          </>
        ) : mood === 'alert' ? (
          <>
            <circle cx="28" cy="37" r="1.8" fill="#0F172A" />
            <circle cx="36" cy="37" r="1.8" fill="#0F172A" />
            <line x1="28.5" y1="42" x2="35.5" y2="42" stroke="#9A4D00" strokeWidth="2" strokeLinecap="round" />
          </>
        ) : (
          <>
            <circle cx="28" cy="37.5" r="1.8" fill="#0F172A" />
            <circle cx="36" cy="37.5" r="1.8" fill="#0F172A" />
            <path d="M29 41 Q32 43.5 35 41" stroke="#0F172A" strokeWidth="1.8" strokeLinecap="round" />
          </>
        )}

        {/* Recycling Dot */}
        <circle cx="32" cy="51" r="2.2" fill="#FFFFFF" opacity="0.9" />
      </svg>
    </div>
  );
}
