import React, { useId, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

interface DisclosureCardProps {
  readonly title: string;
  readonly summary?: string;
  readonly defaultOpen?: boolean;
  readonly open?: boolean;
  readonly onOpenChange?: (next: boolean) => void;
  readonly badge?: React.ReactNode;
  readonly children: React.ReactNode;
  readonly testId?: string;
  readonly triggerTestId?: string;
}

/** Accessible WAI-ARIA disclosure card supporting both controlled and uncontrolled open states. */
export const DisclosureCard: React.FC<DisclosureCardProps> = ({
  title,
  summary,
  defaultOpen = false,
  open,
  onOpenChange,
  badge,
  children,
  testId,
  triggerTestId,
}) => {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const contentId = useId();
  const isControlled = typeof open === 'boolean';
  const expanded = isControlled ? open : uncontrolledOpen;

  const toggle = () => {
    const next = !expanded;
    if (!isControlled) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };

  return (
    <section className="vw-card sb-disclosure" data-testid={testId}>
      <button
        type="button"
        className="sb-disclosure-trigger"
        aria-expanded={expanded}
        aria-controls={contentId}
        data-testid={triggerTestId}
        onClick={toggle}
      >
        <div className="sb-disclosure-head">
          {expanded ? (
            <ChevronDown size={16} aria-hidden="true" />
          ) : (
            <ChevronRight size={16} aria-hidden="true" />
          )}
          <div className="sb-disclosure-titles">
            <div className="sb-disclosure-title">{title}</div>
            {summary && !expanded && <div className="sb-disclosure-summary">{summary}</div>}
          </div>
        </div>
        {badge}
      </button>

      {expanded && (
        <div id={contentId} className="sb-disclosure-body">
          {children}
        </div>
      )}
    </section>
  );
};
