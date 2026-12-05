import React, { useEffect, useId, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';

export interface OverflowMenuItem {
  readonly id: string;
  readonly label: string;
  readonly icon?: React.ReactNode;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly danger?: boolean;
  readonly dividerBefore?: boolean;
  readonly testId?: string;
}

interface OverflowMenuProps {
  readonly label?: string;
  readonly items: readonly OverflowMenuItem[];
  readonly triggerTestId?: string;
  readonly triggerIcon?: React.ReactNode;
}

/** Accessible WAI-ARIA menu-button for progressive disclosure of secondary controls. */
export const OverflowMenu: React.FC<OverflowMenuProps> = ({
  label = 'More options',
  items,
  triggerTestId,
  triggerIcon,
}) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (items.length === 0) return null;

  return (
    <div className="sb-menu-wrap" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className="sb-icon-btn"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        data-testid={triggerTestId}
        onClick={() => setOpen((prev) => !prev)}
      >
        {triggerIcon ?? <MoreHorizontal size={18} aria-hidden="true" />}
      </button>

      {open && (
        <div id={menuId} role="menu" className="sb-menu-popover">
          {items.map((item) => (
            <React.Fragment key={item.id}>
              {item.dividerBefore && <div role="separator" className="sb-menu-sep" />}
              <button
                type="button"
                role="menuitem"
                disabled={item.disabled}
                data-testid={item.testId}
                className={`sb-menu-item${item.danger ? ' is-danger' : ''}`}
                onClick={() => {
                  setOpen(false);
                  item.onClick();
                }}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
};
