import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { Language } from '../api';

export type ConfirmOptions = {
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
};

export type ConfirmDialogProps = ConfirmOptions & {
  language?: Language;
  onConfirm(): void;
  onCancel(): void;
};

const confirmDefaults: Record<Language, { title: string; confirm: string; cancel: string; close: string }> = {
  ru: {
    title: 'Подтверждение',
    confirm: 'Продолжить',
    cancel: 'Отмена',
    close: 'Закрыть',
  },
  en: {
    title: 'Confirm',
    confirm: 'Continue',
    cancel: 'Cancel',
    close: 'Close',
  },
};

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  cancelLabel,
  tone = 'primary',
  language = 'en',
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const defaults = confirmDefaults[language];
  const heading = title?.trim() || defaults.title;
  const confirmText = confirmLabel?.trim() || defaults.confirm;
  const cancelText = cancelLabel?.trim() || defaults.cancel;

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (!el.open) el.showModal?.();
    return () => {
      if (el.open) el.close?.();
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      className="settings-dialog confirm-dialog"
      data-testid="confirm-dialog"
      aria-modal="true"
      aria-label={heading}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <header className="panel-title">
        <h2>{heading}</h2>
        <button
          type="button"
          className="icon-btn push-right"
          title={defaults.close}
          aria-label={defaults.close}
          onClick={onCancel}
        >
          <X size={18} />
        </button>
      </header>
      <div className="settings-body">
        <p className="confirm-message">{message}</p>
      </div>
      <footer>
        <button
          type="button"
          className="button subtle"
          data-testid="confirm-dialog-cancel"
          autoFocus={tone === 'danger'}
          onClick={onCancel}
        >
          {cancelText}
        </button>
        <button
          type="button"
          className={tone === 'danger' ? 'button stop' : 'button primary'}
          data-testid="confirm-dialog-ok"
          autoFocus={tone !== 'danger'}
          onClick={onConfirm}
        >
          {confirmText}
        </button>
      </footer>
    </dialog>
  );
}

export function useConfirmDialog(language: Language = 'en'): {
  confirm(opts: ConfirmOptions | string): Promise<boolean>;
  dialog: ReactNode;
} {
  const [active, setActive] = useState<{ id: number; options: ConfirmOptions } | null>(null);
  const resolverRef = useRef<((accepted: boolean) => void) | null>(null);
  const nextIdRef = useRef(0);

  const settle = useCallback((accepted: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setActive(null);
    resolve?.(accepted);
  }, []);

  const confirm = useCallback((opts: ConfirmOptions | string): Promise<boolean> => {
    if (resolverRef.current) {
      const previous = resolverRef.current;
      resolverRef.current = null;
      previous(false);
    }
    const normalized: ConfirmOptions = typeof opts === 'string' ? { message: opts } : opts;
    nextIdRef.current += 1;
    const id = nextIdRef.current;
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
      setActive({ id, options: normalized });
    });
  }, []);

  useEffect(() => () => {
    if (resolverRef.current) {
      const pending = resolverRef.current;
      resolverRef.current = null;
      pending(false);
    }
  }, []);

  const dialog = active ? (
    <ConfirmDialog
      key={active.id}
      {...active.options}
      language={language}
      onConfirm={() => settle(true)}
      onCancel={() => settle(false)}
    />
  ) : null;

  return { confirm, dialog };
}
