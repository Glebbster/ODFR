import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { TooltipEntry } from '../tooltips';

type Position = {
  top: number;
  left: number;
  placement: 'bottom' | 'top';
};

const GAP = 8;
const VIEWPORT_MARGIN = 10;
const CLOSE_DELAY_MS = 60;

export function InfoTooltip({
  entry,
  children,
  className,
  focusable = true,
  openDelayMs = 200,
}: {
  entry: TooltipEntry;
  children: ReactNode;
  className?: string;
  focusable?: boolean;
  openDelayMs?: number;
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<Position>({ top: 0, left: 0, placement: 'bottom' });
  const triggerRef = useRef<HTMLSpanElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const popoverId = useId();

  const clearTimers = useCallback(() => {
    if (openTimer.current !== null) {
      clearTimeout(openTimer.current);
      openTimer.current = null;
    }
    if (closeTimer.current !== null) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);

  const showImmediate = useCallback(() => {
    clearTimers();
    setOpen(true);
  }, [clearTimers]);

  const scheduleOpen = useCallback(() => {
    clearTimers();
    if (openDelayMs <= 0) {
      setOpen(true);
      return;
    }
    openTimer.current = setTimeout(() => {
      openTimer.current = null;
      setOpen(true);
    }, openDelayMs);
  }, [clearTimers, openDelayMs]);

  const hideNow = useCallback(() => {
    clearTimers();
    setOpen(false);
  }, [clearTimers]);

  const scheduleClose = useCallback(() => {
    clearTimers();
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null;
      setOpen(false);
    }, CLOSE_DELAY_MS);
  }, [clearTimers]);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const triggerRect = trigger.getBoundingClientRect();
    const popRect = popoverRef.current?.getBoundingClientRect();
    const popWidth = popRect?.width ?? Math.min(336, window.innerWidth - VIEWPORT_MARGIN * 2);
    const popHeight = popRect?.height ?? 140;

    const spaceBelow = window.innerHeight - triggerRect.bottom - VIEWPORT_MARGIN;
    const spaceAbove = triggerRect.top - VIEWPORT_MARGIN;
    const placement: 'bottom' | 'top' = spaceBelow >= popHeight + GAP || spaceBelow >= spaceAbove ? 'bottom' : 'top';

    const rawTop = placement === 'bottom'
      ? triggerRect.bottom + GAP
      : triggerRect.top - popHeight - GAP;
    const top = Math.max(VIEWPORT_MARGIN, Math.min(rawTop, window.innerHeight - popHeight - VIEWPORT_MARGIN));
    const left = Math.max(VIEWPORT_MARGIN, Math.min(triggerRect.left, window.innerWidth - popWidth - VIEWPORT_MARGIN));

    setPosition({ top, left, placement });
  }, []);

  useEffect(() => () => clearTimers(), [clearTimers]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, entry, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hideNow();
    };
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, updatePosition, hideNow]);

  const portalRoot = typeof document !== 'undefined' ? document.body : null;
  const triggerClass = className ? `info-trigger ${className}` : 'info-trigger';

  return <>
    <span
      ref={triggerRef}
      className={`${triggerClass} inline-flex items-center cursor-help rounded-sm`}
      tabIndex={focusable ? 0 : undefined}
      aria-describedby={open ? popoverId : undefined}
      onMouseEnter={scheduleOpen}
      onMouseLeave={scheduleClose}
      onFocus={focusable ? showImmediate : undefined}
      onBlur={focusable ? (event) => {
        const next = event.relatedTarget as Node | null;
        if (!event.currentTarget.contains(next) && !popoverRef.current?.contains(next)) scheduleClose();
      } : undefined}
      onKeyDown={(event) => {
        if (event.key === 'Escape') hideNow();
      }}
    >
      {children}
    </span>
    {open && portalRoot && createPortal(
      <div
        ref={popoverRef}
        id={popoverId}
        role="tooltip"
        data-placement={position.placement}
        className="info-popover pointer-events-none fixed z-50 flex w-[min(336px,calc(100vw-20px))] flex-col gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--popover)] px-3 py-2.5 text-left text-[12px] leading-snug text-[var(--text)] shadow-xl"
        style={{ top: position.top, left: position.left }}
      >
        <div className="info-title font-semibold text-[12.5px] text-[var(--text)]">{entry.title}</div>
        {entry.formula && (
          <code className="info-formula block rounded border border-[var(--line)] bg-[var(--app)] px-2 py-1.5 text-[11.5px] leading-snug text-[var(--accent)] whitespace-pre-wrap break-words">
            {entry.formula}
          </code>
        )}
        <p className="info-body text-[12px] leading-snug text-[var(--text)]">{entry.body}</p>
        {entry.note && (
          <p className="info-note border-t border-[var(--line)] pt-1.5 text-[11.5px] leading-snug text-[var(--muted)]">
            {entry.note}
          </p>
        )}
      </div>,
      portalRoot,
    )}
  </>;
}
