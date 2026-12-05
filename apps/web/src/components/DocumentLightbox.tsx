import { useEffect, useRef, useState, type TouchEvent } from 'react';
import { ExternalLink, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import type { Locale } from '../i18n/translations';

interface DocumentLightboxProps {
  open: boolean;
  title: string;
  url: string | null;
  mimeType?: string | null;
  locale: Locale;
  onClose: () => void;
}

export function DocumentLightbox({
  open,
  title,
  url,
  mimeType,
  locale,
  onClose,
}: DocumentLightboxProps) {
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const lastTapRef = useRef(0);
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartScaleRef = useRef(1);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  useEffect(() => {
    if (!open) {
      setScale(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || !url) {
    return null;
  }

  const isImage =
    Boolean(mimeType?.startsWith('image/')) ||
    /\.(png|jpe?g|webp|gif)(\?|$)/i.test(url);

  const resetZoom = () => {
    setScale(1);
    setPan({ x: 0, y: 0 });
  };

  const toggleDoubleTapZoom = () => {
    if (scale > 1.05) {
      resetZoom();
    } else {
      setScale(2.2);
      setPan({ x: 0, y: 0 });
    }
  };

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0]!.clientX - e.touches[1]!.clientX;
      const dy = e.touches[0]!.clientY - e.touches[1]!.clientY;
      pinchStartDistRef.current = Math.hypot(dx, dy);
      pinchStartScaleRef.current = scale;
      dragStartRef.current = null;
      return;
    }
    if (e.touches.length === 1) {
      const now = Date.now();
      if (now - lastTapRef.current < 320) {
        toggleDoubleTapZoom();
        lastTapRef.current = 0;
        return;
      }
      lastTapRef.current = now;
      if (scale > 1.05) {
        dragStartRef.current = {
          x: e.touches[0]!.clientX,
          y: e.touches[0]!.clientY,
          panX: pan.x,
          panY: pan.y,
        };
      }
    }
  };

  const handleTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchStartDistRef.current) {
      const dx = e.touches[0]!.clientX - e.touches[1]!.clientX;
      const dy = e.touches[0]!.clientY - e.touches[1]!.clientY;
      const dist = Math.hypot(dx, dy);
      const next = Math.min(3.5, Math.max(1.0, (dist / pinchStartDistRef.current) * pinchStartScaleRef.current));
      setScale(next);
      return;
    }
    if (e.touches.length === 1 && dragStartRef.current && scale > 1.05) {
      const dx = e.touches[0]!.clientX - dragStartRef.current.x;
      const dy = e.touches[0]!.clientY - dragStartRef.current.y;
      setPan({
        x: Math.max(-240, Math.min(240, dragStartRef.current.panX + dx)),
        y: Math.max(-240, Math.min(240, dragStartRef.current.panY + dy)),
      });
    }
  };

  const handleTouchEnd = () => {
    pinchStartDistRef.current = null;
    dragStartRef.current = null;
    if (scale < 1.06) {
      resetZoom();
    }
  };

  return (
    <div
      id="manualModal"
      className="modal-bg"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-box modal-box-wide">
        <div className="modal-head">
          <div>
            <div className="modal-kicker">{locale === 'es' ? 'VISOR PRIVADO FIRMADO' : 'PRIVATE SIGNED VIEWER'}</div>
            <h2>{title}</h2>
          </div>
          <div className="vw-row">
            {isImage && (
              <>
                <button
                  type="button"
                  className="vw-btn vw-btn-xs"
                  onClick={() => setScale((s) => Math.max(1, Number((s - 0.5).toFixed(2))))}
                  aria-label="Zoom out"
                >
                  <ZoomOut size={13} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="vw-btn vw-btn-xs"
                  onClick={() => setScale((s) => Math.min(3.5, Number((s + 0.5).toFixed(2))))}
                  aria-label="Zoom in"
                >
                  <ZoomIn size={13} aria-hidden="true" />
                </button>
                {scale > 1.05 && (
                  <button type="button" className="vw-btn vw-btn-xs" onClick={resetZoom}>
                    <RotateCcw size={13} aria-hidden="true" />
                    {scale.toFixed(1)}×
                  </button>
                )}
              </>
            )}
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="vw-btn vw-btn-xs"
            >
              <ExternalLink size={13} aria-hidden="true" />
              {locale === 'es' ? 'Abrir' : 'Open'}
            </a>
            <button type="button" className="btn-x" onClick={onClose} aria-label={locale === 'es' ? 'Cerrar' : 'Close'}>
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div
          className="lightbox-stage"
          style={{ minHeight: '62dvh', background: 'var(--viewport-bg)', overflow: 'hidden', position: 'relative' }}
          onTouchStart={isImage ? handleTouchStart : undefined}
          onTouchMove={isImage ? handleTouchMove : undefined}
          onTouchEnd={isImage ? handleTouchEnd : undefined}
          onDoubleClick={isImage ? toggleDoubleTapZoom : undefined}
        >
          {isImage ? (
            <img
              src={url}
              alt={title}
              style={{
                maxWidth: '100%',
                maxHeight: '62dvh',
                objectFit: 'contain',
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`,
                transition: 'transform 0.16s ease-out',
              }}
            />
          ) : (
            <iframe
              title={title}
              src={url}
              style={{ width: '100%', height: '62dvh', border: 'none', background: '#fff' }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
