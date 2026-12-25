import { afterEach, expect, it, vi } from 'vitest';
import { setLanguage } from '../../src/i18n';
import { createPause } from '../../src/ui/pause';

class ElementStub extends EventTarget {
  readonly children: ElementStub[] = [];
  readonly attributes = new Map<string, string>();
  className = '';
  textContent = '';
  type = '';
  hidden = false;
  style = { transform: '' };
  parent?: ElementStub;
  constructor(readonly ownerDocument: DocumentStub) { super(); }
  append(...children: ElementStub[]): void {
    for (const child of children) {
      child.parent = this;
      this.children.push(child);
    }
  }
  setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
  focus(): void { this.ownerDocument.activeElement = this; }
  remove(): void {
    if (!this.parent) return;
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = undefined;
  }
}

class DocumentStub {
  activeElement?: ElementStub;
  createElement(): ElementStub { return new ElementStub(this); }
}

afterEach(() => setLanguage('en'));

it('rotates only the inner touch dialog and leaves the backdrop unrotated', () => {
  const document = new DocumentStub();
  const container = document.createElement();
  const pause = createPause(container as unknown as HTMLElement, { onResume: vi.fn(), onQuit: vi.fn() },
    false, { rotation: () => 90 });
  const backdrop = container.children[0];
  const inner = backdrop.children[0];
  pause.show();
  expect(backdrop.style.transform).toBe('');
  expect(inner.className).toBe('pause__dialog');
  expect(inner.style.transform).toBe('rotate(90deg)');
  expect(inner.children.map((element) => element.textContent)).toEqual(['Paused', 'Resume', 'Quit to menu']);
  pause.dispose();
});

it('shows pause controls and countdown in French', () => {
  setLanguage('fr');
  const document = new DocumentStub();
  const container = document.createElement();
  const pause = createPause(container as unknown as HTMLElement, { onResume: vi.fn(), onQuit: vi.fn() });
  const [dialog] = container.children;
  expect(dialog.children.map((item) => item.textContent)).toEqual(['En pause', 'Reprendre', 'Quitter vers le menu']);
  pause.countdown(3000);
  expect(dialog.children[0].textContent).toBe('Reprise dans 3');
  pause.dispose();
});

it('moves the focus between Resume and Quit with Up and Down', () => {
  const document = new DocumentStub();
  const container = document.createElement();
  const pause = createPause(container as unknown as HTMLElement, { onResume: vi.fn(), onQuit: vi.fn() });
  const [dialog] = container.children;
  const [, resume, quit] = dialog.children;
  const press = (code: string): Event => {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { code });
    dialog.dispatchEvent(event);
    return event;
  };
  pause.show();
  expect(press('ArrowDown').defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(quit);
  press('ArrowDown');
  expect(document.activeElement).toBe(resume);
  press('ArrowUp');
  expect(document.activeElement).toBe(quit);
  press('ArrowUp');
  expect(document.activeElement).toBe(resume);
  expect(press('KeyA').defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(resume);
  pause.dispose();
  press('ArrowDown');
  expect(document.activeElement).toBe(resume);
});

it('mounts a hidden dialog, focuses Resume, dispatches actions and disposes', () => {
  const document = new DocumentStub();
  const container = document.createElement();
  const onResume = vi.fn();
  const onQuit = vi.fn();
  const pause = createPause(container as unknown as HTMLElement, { onResume, onQuit });
  const [dialog] = container.children;
  const [title, resume, quit] = dialog.children;
  expect(dialog.hidden).toBe(true);
  expect(dialog.attributes.get('role')).toBe('dialog');
  expect(dialog.attributes.get('aria-label')).toBe('Paused');
  expect([title.textContent, resume.textContent, quit.textContent]).toEqual(['Paused', 'Resume', 'Quit to menu']);
  expect(resume.type).toBe('button');
  pause.show();
  expect(dialog.hidden).toBe(false);
  expect(document.activeElement).toBe(resume);
  resume.dispatchEvent(new Event('click'));
  quit.dispatchEvent(new Event('click'));
  expect(onResume).toHaveBeenCalledOnce();
  expect(onQuit).toHaveBeenCalledOnce();
  pause.hide();
  expect(dialog.hidden).toBe(true);
  pause.dispose();
  expect(container.children).toEqual([]);
  resume.dispatchEvent(new Event('click'));
  quit.dispatchEvent(new Event('click'));
  expect(onResume).toHaveBeenCalledOnce();
  expect(onQuit).toHaveBeenCalledOnce();
});

it('shows only Quit to menu for observers, including shared pause and countdown', () => {
  const document = new DocumentStub();
  const container = document.createElement();
  const onQuit = vi.fn();
  const pause = createPause(container as unknown as HTMLElement, { onResume: vi.fn(), onQuit }, true);
  const [dialog] = container.children;
  const [title, status, quit] = dialog.children;
  expect(dialog.attributes.get('aria-label')).toBe('Observing');
  expect(title.textContent).toBe('Observing');
  expect(quit.textContent).toBe('Quit to menu');
  expect(dialog.children).toHaveLength(3);
  pause.show(['Host']);
  expect(status.textContent).toBe('game paused by Host');
  expect(document.activeElement).toBe(quit);
  pause.countdown(3000);
  expect(status.textContent).toBe('Resuming in 3');
  quit.dispatchEvent(new Event('click'));
  expect(onQuit).toHaveBeenCalledOnce();
  pause.dispose();
});

it('lets touch observers dismiss their menu with the translated Back action', () => {
  setLanguage('fr');
  const document = new DocumentStub();
  const container = document.createElement();
  const onDismiss = vi.fn(() => pause.hide());
  const pause = createPause(container as unknown as HTMLElement, {
    onResume: vi.fn(), onQuit: vi.fn(), onDismiss,
  }, true, { rotation: () => 0 });
  const [overlay] = container.children;
  const [, , back] = overlay.children[0].children;
  pause.show();
  expect(back.textContent).toBe('Retour');
  expect(back.hidden).toBe(false);
  back.dispatchEvent(new Event('click'));
  expect(onDismiss).toHaveBeenCalledOnce();
  expect(overlay.hidden).toBe(true);
  pause.show(['Host']);
  expect(back.hidden).toBe(true);
  pause.show();
  expect(back.hidden).toBe(false);
  pause.dispose();
  back.dispatchEvent(new Event('click'));
  expect(onDismiss).toHaveBeenCalledOnce();
});
