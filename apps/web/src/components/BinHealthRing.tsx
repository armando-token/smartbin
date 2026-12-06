import type { SiteBinHealthDto } from '../utils/gamification';

interface BinHealthRingProps {
  readonly siteHealth: SiteBinHealthDto;
  readonly isAuditWarning: boolean;
}

export function BinHealthRing({ siteHealth, isAuditWarning }: BinHealthRingProps) {
  const radius = 50;
  const circumference = 2 * Math.PI * radius;
  const calibrated = siteHealth.calibrated && siteHealth.score !== null;
  const scoreValue = calibrated ? Math.max(0, Math.min(100, siteHealth.score ?? 0)) : 0;
  const offset = calibrated
    ? circumference - (scoreValue / 100) * circumference
    : circumference;

  const ringStroke = !calibrated
    ? 'var(--border-control)'
    : isAuditWarning || scoreValue < 70
      ? 'var(--amber)'
      : 'var(--green)';

  const ariaLabel = calibrated
    ? `Bin Health Score ${scoreValue} out of 100`
    : 'Bin Health Score awaiting first verified sort or scan to calibrate';

  return (
    <div className="sb-ring-wrap" data-testid="bin-health-ring">
      <div className="sb-ring-svg-box" role="img" aria-label={ariaLabel}>
        <svg width="128" height="128" viewBox="0 0 128 128" aria-hidden="true">
          <circle
            cx="64"
            cy="64"
            r={radius}
            fill="none"
            stroke="var(--surface-inset)"
            strokeWidth="10"
          />
          {calibrated ? (
            <circle
              cx="64"
              cy="64"
              r={radius}
              fill="none"
              stroke={ringStroke}
              strokeWidth="10"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={offset}
              transform="rotate(-90 64 64)"
              className="sb-ring-progress"
            />
          ) : (
            <circle
              cx="64"
              cy="64"
              r={radius}
              fill="none"
              stroke="var(--border-control)"
              strokeWidth="8"
              strokeDasharray="6 6"
              transform="rotate(-90 64 64)"
            />
          )}
        </svg>

        <div className="sb-ring-center tabular-nums">
          <span className="sb-ring-score" data-testid="bin-health-score-value">
            {calibrated ? scoreValue : '—'}
          </span>
          <span className="sb-ring-label">
            {calibrated ? 'Bin Health' : 'Calibrating'}
          </span>
        </div>
      </div>

      {!calibrated && (
        <div className="muted" style={{ fontSize: 12, textAlign: 'center', maxWidth: 170 }}>
          Scan your first item to calibrate
        </div>
      )}

      <div className="sb-pillar-strip tabular-nums">
        <div className="sb-pillar-cell" title="Clean sorts & verified observations (50% weight)">
          <div className="sb-pillar-val">
            {siteHealth.accuracy_score !== null ? `${siteHealth.accuracy_score}%` : '—'}
          </div>
          <div className="sb-pillar-name">Accuracy</div>
        </div>
        <div className="sb-pillar-cell" title="Consecutive clean streak consistency (30% weight)">
          <div className="sb-pillar-val">{siteHealth.consistency_score}%</div>
          <div className="sb-pillar-name">Consistency</div>
        </div>
        <div className="sb-pillar-cell" title="Open vs verified closed actions (20% weight)">
          <div className="sb-pillar-val">{siteHealth.resolution_score}%</div>
          <div className="sb-pillar-name">Resolution</div>
        </div>
      </div>
    </div>
  );
}
