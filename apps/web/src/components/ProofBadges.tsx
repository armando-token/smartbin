export interface ProofBadgeItem {
  label: string;
  tone: 'ok' | 'warn' | 'no' | 'neutral';
}

export function ProofBadges({ items }: { items: ProofBadgeItem[] }) {
  return (
    <div className="vw-proof-strip">
      {items.map((item) => (
        <span key={item.label} className={`vw-proof-badge ${item.tone === 'neutral' ? '' : item.tone}`}>
          {item.label}
        </span>
      ))}
    </div>
  );
}
