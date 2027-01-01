import type { CapturedGamepadControl, GamepadInput } from '../../input/gamepad';
import { isTauri, WEB_VERSION_URL } from '../../desktop';
import { t } from '../../i18n';
import type { Binding, GamepadControl } from '../../input/types';
import type { ControllerView } from '../../net/protocol';
import { MAX_LOCAL_PLAYERS } from '../../sim/constants';
import { describeKey, readKeyboardLayout, type KeyLayout } from '../key-label';
import type { MenuSection } from '../types';
import { createPhoneSlot } from './phone-slot';

type Direction = 'left' | 'right';
type Capture = { slot: number; direction: Direction; chain: boolean };
type PendingControls = Partial<Record<Direction, GamepadControl>>;
type BindingControls = {
  root: HTMLElement;
  buttons: Record<Direction, HTMLButtonElement>;
  warnings: Record<Direction, HTMLElement>;
  define: HTMLButtonElement;
  phone: HTMLButtonElement;
  phoneInfo: HTMLElement;
  legend?: HTMLElement;
};

export interface BindingsSection extends MenuSection {
  readonly capturing: boolean;
  /** Map a local card to its slot in its machine's controller room. */
  setController(localSlot: number, view: ControllerView | null): void;
  setActiveSlots(active: readonly boolean[]): void;
}

function describeControl(control: GamepadControl): string {
  return control.kind === 'button'
    ? t('padButton', control.index)
    : t('padAxis', control.index, control.direction === -1 ? '-' : '+');
}

/** Capture physical keyboard codes or controls from an optional polling source. */
export function createBindingsSection(
  source: EventTarget = window,
  gamepad?: Pick<GamepadInput, 'captureNextControl'>,
  page?: string | URL,
  secureContext = true,
  webRtcAvailable = true,
): BindingsSection {
  let bindings: Binding[] = [];
  let activeSlots: readonly boolean[] = [];
  let controls: BindingControls[] = [];
  let mounted: HTMLElement[] = [];
  let readOnly = false;
  let capture: Capture | undefined;
  let frame: number | undefined;
  let layout: KeyLayout | undefined;
  let hint: HTMLElement | undefined;
  let container: HTMLElement | undefined;
  const pending = new Map<number, Map<number, PendingControls>>();
  const controllers = new Map<number, ControllerView>();

  // Re-read on demand: browsers give no reliable event when the user switches layout.
  function refreshLayout(): void {
    void readKeyboardLayout().then((next) => {
      if (!next) return;
      layout = next;
      render();
    });
  }

  function cancelCapture(): void {
    capture = undefined;
    source.removeEventListener('keydown', onKeyDown);
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  }

  function notifyChange(slot: number): void {
    const root = controls[slot]?.root;
    if (!root) return;
    const EventConstructor = root.ownerDocument.defaultView?.Event ?? Event;
    root.dispatchEvent(new EventConstructor('change', { bubbles: true }));
  }

  function finishCapture(completed: Capture, changed: boolean): void {
    cancelCapture();
    if (completed.chain && completed.direction === 'left') beginCapture(completed.slot, 'right', true);
    else render();
    if (changed) notifyChange(completed.slot);
  }

  function captureGamepad(captured: CapturedGamepadControl): void {
    if (!capture) return;
    const completed = capture;
    const { slot, direction } = completed;
    const current = bindings[slot];
    if (current.kind === 'gamepad' && current.gamepadIndex === captured.gamepadIndex) {
      bindings[slot] = { ...current, [direction]: captured.control };
      finishCapture(completed, true);
      return;
    }

    const pads = pending.get(slot) ?? new Map<number, PendingControls>();
    const pair = { ...pads.get(captured.gamepadIndex), [direction]: captured.control };
    pads.set(captured.gamepadIndex, pair);
    pending.set(slot, pads);
    const complete = !!(pair.left && pair.right);
    if (pair.left && pair.right) {
      bindings[slot] = {
        kind: 'gamepad', gamepadIndex: captured.gamepadIndex,
        left: pair.left, right: pair.right,
      };
      pending.delete(slot);
    }
    finishCapture(completed, complete);
  }

  function beginCapture(slot: number, direction: Direction, chain = false): void {
    cancelCapture();
    capture = { slot, direction, chain };
    source.addEventListener('keydown', onKeyDown);
    if (gamepad) {
      const poll = gamepad.captureNextControl();
      const tick = (): void => {
        frame = undefined;
        const captured = poll();
        if (captured) captureGamepad(captured);
        else if (capture) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    }
    render();
    refreshLayout();
  }

  function createControls(root: HTMLElement, slot: number, list: boolean): BindingControls {
    const doc = root.ownerDocument;
    const group = doc.createElement(list ? 'fieldset' : 'div');
    let legend: HTMLElement | undefined;
    if (list) {
      legend = doc.createElement('legend');
      legend.textContent = `Player ${slot + 1}`;
      group.append(legend);
    }
    const buttons = {} as Record<Direction, HTMLButtonElement>;
    const warnings = {} as Record<Direction, HTMLElement>;
    const keys = doc.createElement('div');
    keys.className = 'menu-binding-pair';
    for (const direction of ['left', 'right'] as const) {
      const control = doc.createElement('div');
      const button = doc.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', `Player ${slot + 1} ${direction}`);
      button.addEventListener('click', () => {
        if (!readOnly) beginCapture(slot, direction);
      });
      const warning = doc.createElement('span');
      warning.setAttribute('role', 'alert');
      buttons[direction] = button;
      warnings[direction] = warning;
      control.append(button, warning);
      keys.append(control);
    }
    group.append(keys);
    const secondary = doc.createElement('div');
    secondary.className = 'menu-binding-actions';
    const define = doc.createElement('button');
    define.type = 'button';
    define.className = 'menu-secondary';
    define.textContent = 'Define';
    define.setAttribute('aria-label', `Define player ${slot + 1} keys`);
    define.addEventListener('click', () => {
      if (!readOnly) beginCapture(slot, 'left', true);
    });
    const phone = doc.createElement('button');
    phone.type = 'button';
    phone.className = 'menu-secondary';
    phone.textContent = 'Use phone';
    phone.setAttribute('aria-label', `Use phone for player ${slot + 1}`);
    phone.addEventListener('click', () => {
      if (readOnly) return;
      cancelCapture();
      pending.delete(slot);
      bindings[slot] = { kind: 'phone' };
      render();
      notifyChange(slot);
    });
    const phoneInfo = doc.createElement('div');
    secondary.append(define, phone);
    group.append(secondary, phoneInfo);
    root.append(group);
    return { root: group, buttons, warnings, define, phone, phoneInfo, legend };
  }

  function render(): void {
    const counts = new Map<string, number>();
    for (const binding of bindings) {
      if (binding.kind !== 'key') continue;
      for (const code of [binding.left, binding.right]) {
        if (code) counts.set(code, (counts.get(code) ?? 0) + 1);
      }
    }
    if (hint) hint.textContent = t('gamepadHint');
    container?.setAttribute('aria-label', t('keyBindings'));
    controls.forEach(({ buttons, warnings, define, phone, phoneInfo, legend }, slot) => {
      if (legend) legend.textContent = t('defaultPlayer', slot + 1);
      define.textContent = t('define');
      define.setAttribute('aria-label', t('definePlayerKeys', slot + 1));
      phone.textContent = t('usePhone');
      phone.setAttribute('aria-label', t('usePhonePlayer', slot + 1));
      for (const direction of ['left', 'right'] as const) {
        buttons[direction].setAttribute('aria-label', t('playerDirection', slot + 1, t(direction)));
      }
      const binding = bindings[slot];
      if (!binding) return;
      define.disabled = readOnly;
      phone.disabled = readOnly;
      phone.setAttribute('aria-pressed', String(binding.kind === 'phone'));
      phoneInfo.replaceChildren();
      if (binding.kind === 'phone' && activeSlots[slot]) {
        const view = controllers.get(slot);
        if (!webRtcAvailable) phoneInfo.textContent = t('phoneUnavailable');
        else if (!secureContext) phoneInfo.textContent = t('phoneSecure');
        else if (view) phoneInfo.append(createPhoneSlot(
          phoneInfo.ownerDocument, isTauri() ? WEB_VERSION_URL : page ?? window.location.href, view,
        ));
        else phoneInfo.textContent = t('phoneWaiting');
      }
      for (const direction of ['left', 'right'] as const) {
        const code = binding.kind === 'key' ? binding[direction] : '';
        const conflict = code !== '' && (counts.get(code) ?? 0) > 1;
        const value = binding.kind === 'gamepad'
          ? t('padControl', binding.gamepadIndex, describeControl(binding[direction]))
          : binding.kind === 'phone' ? t('phone') : code ? describeKey(code, layout) : t('unbound');
        const waiting = [...pending.get(slot)?.entries() ?? []]
          .filter(([, pair]) => pair[direction])
          .map(([index, pair]) => t('pendingControl', t('padControl', index, describeControl(pair[direction]!))));
        const button = buttons[direction];
        button.disabled = readOnly;
        button.setAttribute('data-conflict', String(conflict));
        button.textContent = capture?.slot === slot && capture.direction === direction
          ? t(gamepad ? 'pressKeyOrPad' : 'pressKey')
          : [value, ...waiting].join('; ');
        warnings[direction].textContent = conflict ? t('duplicateKey') : '';
        warnings[direction].hidden = !conflict;
      }
    });
  }

  function onKeyDown(event: Event): void {
    const key = event as KeyboardEvent;
    if (!capture || readOnly || key.repeat || !key.code || key.code === 'Unidentified') return;
    event.preventDefault();
    event.stopPropagation();
    const completed = capture;
    const { slot, direction } = completed;
    const current = bindings[slot];
    const keyboard = current.kind === 'key'
      ? current
      : { kind: 'key' as const, left: '', right: '' };
    bindings[slot] = { ...keyboard, [direction]: key.code };
    pending.delete(slot);
    finishCapture(completed, true);
  }

  function clearMount(): void {
    cancelCapture();
    mounted.forEach((element) => element.remove());
    mounted = [];
    controls = [];
  }

  return {
    get capturing() { return capture !== undefined; },
    setController(localSlot, view) {
      if (!Number.isInteger(localSlot) || localSlot < 0 || localSlot >= MAX_LOCAL_PLAYERS) {
        throw new Error('Invalid local slot.');
      }
      const current = controllers.get(localSlot);
      if (view ? current?.room === view.room && current.slot === view.slot
        && current.color === view.color && current.connected === view.connected : !current) return;
      if (view) controllers.set(localSlot, view);
      else controllers.delete(localSlot);
      render();
    },
    setActiveSlots(active) {
      activeSlots = active;
      render();
    },
    mount(root) {
      clearMount();
      container = root.ownerDocument.createElement('section');
      container.setAttribute('aria-label', 'Key bindings');
      hint = root.ownerDocument.createElement('p');
      hint.textContent = 'A gamepad appears after a button press.';
      container.append(hint);
      root.append(container);
      mounted = [container];
      const target = container;
      controls = Array.from({ length: MAX_LOCAL_PLAYERS }, (_, slot) => createControls(target, slot, true));
      render();
    },
    mountCards(slots, note) {
      clearMount();
      container = undefined;
      hint = note;
      note.textContent = t('gamepadHint');
      controls = slots.map((slot, index) => createControls(slot, index, false));
      mounted = controls.map(({ root }) => root);
      render();
    },
    read(settings) {
      cancelCapture();
      pending.clear();
      bindings = settings.slots.map((slot) => slot.binding);
      activeSlots = settings.slots.map((slot) => slot.active);
      render();
      refreshLayout();
    },
    relabel() { render(); },
    write(settings) {
      return {
        ...settings,
        slots: settings.slots.map((slot, index) => bindings[index]
          ? { ...slot, binding: bindings[index] }
          : slot),
      };
    },
    setReadOnly(value) {
      readOnly = value;
      if (readOnly) cancelCapture();
      render();
    },
  };
}
