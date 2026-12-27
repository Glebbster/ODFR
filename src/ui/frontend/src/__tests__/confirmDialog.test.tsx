import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConfirmDialog, useConfirmDialog } from '../components/ConfirmDialog';

const FORBIDDEN_RU = /\b(прогон\p{L}*|синтез\p{L}*|автопересч[её]т\p{L}*|базлайн\p{L}*|кроп\p{L}*|слайдер\p{L}*|фиттинг\p{L}*)\b/iu;

describe('ConfirmDialog', () => {
  it('renders localized RU defaults, test ids, and primary confirm tone', () => {
    const html = renderToStaticMarkup(
      <ConfirmDialog
        language="ru"
        message="Отказаться от несохранённых изменений?"
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(html).toContain('data-testid="confirm-dialog"');
    expect(html).toContain('class="settings-dialog confirm-dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('<h2>Подтверждение</h2>');
    expect(html).toContain('<p class="confirm-message">Отказаться от несохранённых изменений?</p>');
    expect(html).toContain('data-testid="confirm-dialog-cancel"');
    expect(html).toContain('>Отмена</button>');
    expect(html).toContain('class="button primary"');
    expect(html).toContain('data-testid="confirm-dialog-ok"');
    expect(html).toContain('>Продолжить</button>');
    expect(html).not.toMatch(FORBIDDEN_RU);
  });

  it('renders localized EN defaults', () => {
    const html = renderToStaticMarkup(
      <ConfirmDialog
        language="en"
        message="Discard unsaved changes?"
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(html).toContain('<h2>Confirm</h2>');
    expect(html).toContain('aria-label="Close"');
    expect(html).toContain('>Cancel</button>');
    expect(html).toContain('>Continue</button>');
    expect(html).toContain('class="button primary"');
  });

  it('uses stop styling for danger tone and respects custom labels', () => {
    const html = renderToStaticMarkup(
      <ConfirmDialog
        language="ru"
        title="Принудительная остановка"
        message="Завершить процесс принудительно?"
        confirmLabel="Завершить"
        cancelLabel="Оставить"
        tone="danger"
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(html).toContain('<h2>Принудительная остановка</h2>');
    expect(html).toContain('>Оставить</button>');
    expect(html).toContain('class="button stop"');
    expect(html).toContain('>Завершить</button>');
    expect(html).not.toContain('class="button primary"');
  });

  it('exposes useConfirmDialog with null dialog when idle', () => {
    let exposedConfirm: unknown;
    function Probe() {
      const { confirm, dialog } = useConfirmDialog('ru');
      exposedConfirm = confirm;
      return <div data-testid="probe">{dialog}</div>;
    }
    const html = renderToStaticMarkup(<Probe />);
    expect(typeof exposedConfirm).toBe('function');
    expect(html).toBe('<div data-testid="probe"></div>');
  });
});
