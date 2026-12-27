import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Text } from '../i18n';

export function SpectrumTools({ t, absorption, ruler, available, weightsOpen, toggleAbsorption, toggleRuler }: {
  t: Text; absorption: boolean; ruler: boolean; available: boolean; weightsOpen: boolean;
  toggleAbsorption(): void; toggleRuler(): void;
}) {
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (!panel.current?.contains(event.target as Node)) setOpen(false);
    }
    function key(event: KeyboardEvent) {
      if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); }
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', key); };
  }, [open]);
  function choose(action: () => void) {
    setOpen(false); trigger.current?.focus(); action();
  }
  return <div ref={panel} className="spectrum-tools-popup" onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <button ref={trigger} type="button" className="button subtle" aria-expanded={open} onClick={() => setOpen(!open)}>
      {t.tools}{(absorption || ruler) && <span className="tool-active-dot" aria-hidden="true" />}<ChevronDown size={12} />
    </button>
    {open && <div className="spectrum-tools-list" role="group" aria-label={t.tools}>
      <button type="button" aria-pressed={absorption} disabled={!available} onClick={() => choose(toggleAbsorption)}>{t.absorption}</button>
      <button type="button" aria-pressed={ruler} disabled={!available || weightsOpen} onClick={() => choose(toggleRuler)}>{t.ruler}</button>
    </div>}
  </div>;
}
