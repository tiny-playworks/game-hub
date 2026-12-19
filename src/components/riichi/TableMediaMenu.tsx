import { useRef, useState, useEffect } from 'react';
import { SlidersHorizontal, X } from 'lucide-react';
import { useLocale } from '@/contexts/LocaleContext';
import { RiichiSettingsPanel } from '@/pages/mahjong/japanese/components/RiichiSettingsPanel';

export function TableMediaMenu({ decision }: { decision?: string }) {
  const { locale } = useLocale();
  const label = locale === 'zh' ? '声音与演出' : 'Sound and effects';
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setOpen(false);
  }, [decision]);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  return (
    <div ref={ref} className="ft-media">
      <button
        type="button"
        ref={trigger}
        aria-label={label}
        title={label}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <SlidersHorizontal size={17} />
      </button>
      {open && (
        <div role="group" aria-label={label} className="ft-media-menu">
          <header>
            <strong>{label}</strong>
            <button
              aria-label={locale === 'zh' ? '关闭' : 'Close'}
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              <X size={17} />
            </button>
          </header>
          <RiichiSettingsPanel mediaOnly />
        </div>
      )}
    </div>
  );
}
