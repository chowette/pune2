import { MAX_LOCAL_PLAYERS } from '../../sim/constants';
import { t } from '../../i18n';
import { colorHue, hueColor, hueDistance, MIN_HUE_DISTANCE, snapHue, spreadHues } from '../hue';
import { PLAYER_HUES } from '../palette';
import type { MenuSection } from '../types';
import type { Layout } from '../touch/layout';
import { createWormArt } from './worm';

interface PlayerControls {
  card: HTMLElement;
  active: HTMLInputElement;
  name: HTMLInputElement;
  color: HTMLInputElement;
  swatch: HTMLElement;
  colorNotice: HTMLElement;
  caption: HTMLElement;
  seat: HTMLElement;
  hex: string;
  displayedHex: string;
  assigned: boolean;
  lastRaw: number;
  lastDirection?: 1 | -1;
}

export interface PlayersSection extends MenuSection {
  readonly keySlots: readonly HTMLElement[];
  readonly keyNote: HTMLElement;
  setAssignedColors(assignments: readonly (AssignedColor | undefined)[] | null): void;
  setLayout(layout: Layout): void;
}

export interface AssignedColor {
  readonly color: string;
  readonly conflictName?: string;
}

/** Edit player identity without touching the bindings owned by another section. */
export function createPlayersSection(): PlayersSection {
  const controls: PlayerControls[] = [];
  const keySlots: HTMLElement[] = [];
  let keyNote: HTMLElement;
  let readOnly = false;
  let reset: HTMLButtonElement;
  let legend: HTMLElement;
  let assignedColors: readonly (AssignedColor | undefined)[] | null = null;
  let layout: Layout = 'desktop';

  function updateSeats(): void {
    const active = controls.filter((control) => control.active.checked && !control.card.hidden);
    const labels = active.length === 2 ? [t('seatLeftEnd'), t('seatRightEnd')]
      : active.length >= 3 ? [t('seatBottomLeft'), t('seatTopLeft'), t('seatTopRight'), t('seatBottomRight')] : [];
    controls.forEach((control) => {
      control.seat.textContent = layout === 'desktop' ? '' : labels[active.indexOf(control)] ?? '';
      control.seat.hidden = !control.seat.textContent;
    });
  }

  function updateReset(): void {
    if (reset) reset.disabled = readOnly || !controls.some(({ active }) => active.checked);
  }

  function displayColor(control: PlayerControls, hex: string): void {
    control.displayedHex = hex;
    control.swatch.style.backgroundColor = hex;
    control.card.style.color = hex;
  }

  function setColor(control: PlayerControls, hex: string): void {
    control.hex = hex;
    displayColor(control, hex);
  }

  function resetDirection(control: PlayerControls): void {
    control.lastRaw = Number(control.color.value);
    control.lastDirection = undefined;
  }

  function snap(index: number, direction?: 1 | -1): void {
    const control = controls[index];
    const others = controls.filter((item, i) => i !== index && item.active.checked);
    const saved = others.map((item) => colorHue(item.hex));
    const displayed = others.map((item) => colorHue(item.displayedHex));
    const requested = Number(control.color.value);
    let hue = snapHue(requested, [...saved, ...displayed], direction);
    // Both sets can cover the circle; retain valid saved choices in that case.
    if (saved.some((other) => hueDistance(hue, other) < MIN_HUE_DISTANCE)) {
      hue = snapHue(requested, saved, direction);
    }
    control.color.value = String(hue);
    setColor(control, hueColor(hue));
  }

  return {
    get keySlots() { return keySlots; },
    get keyNote() { return keyNote; },
    mount(root) {
      const doc = root.ownerDocument;
      const group = doc.createElement('fieldset');
      group.className = 'menu-group';
      legend = doc.createElement('legend');
      legend.className = 'menu-visually-hidden';
      legend.textContent = 'Players';
      group.append(legend);
      const grid = doc.createElement('div');
      grid.className = 'menu-players';
      for (let index = 0; index < MAX_LOCAL_PLAYERS; index++) {
        const card = doc.createElement('div');
        card.className = 'menu-player';
        const activeLabel = doc.createElement('label');
        activeLabel.className = 'menu-player__toggle';
        const active = doc.createElement('input');
        active.type = 'checkbox';
        active.setAttribute('data-player-activation', String(index + 1));
        active.setAttribute('aria-label', `Activate player ${index + 1}`);
        const caption = doc.createElement('span');
        caption.className = 'menu-player__caption';
        caption.textContent = `Player ${index + 1}`;
        const seat = doc.createElement('span');
        seat.className = 'menu-player__seat';
        seat.hidden = true;
        activeLabel.append(active, createWormArt(doc), caption);
        const fields = doc.createElement('div');
        fields.className = 'menu-player__fields';
        const name = doc.createElement('input');
        name.type = 'text';
        name.maxLength = 32;
        name.setAttribute('aria-label', `Player ${index + 1} name`);
        const color = doc.createElement('input');
        color.type = 'range';
        color.className = 'menu-wrap';
        color.min = '0';
        color.max = '359';
        color.step = '1';
        color.setAttribute('aria-label', `Player ${index + 1} color`);
        const colorLabel = doc.createElement('label');
        colorLabel.className = 'menu-player__color';
        const swatch = doc.createElement('span');
        swatch.setAttribute('aria-label', `Player ${index + 1} color swatch`);
        swatch.className = 'menu-player__swatch';
        colorLabel.append(color, swatch);
        const colorNotice = doc.createElement('p');
        colorNotice.setAttribute('role', 'status');
        colorNotice.hidden = true;
        fields.append(name, colorLabel, colorNotice);
        const keys = doc.createElement('div');
        keys.className = 'menu-player__keys';
        keySlots.push(keys);
        card.append(activeLabel, seat, fields, keys);
        grid.append(card);
        const control: PlayerControls = {
          card, active, name, color, swatch, colorNotice, caption, seat, hex: '', displayedHex: '', assigned: false, lastRaw: 0,
        };
        controls.push(control);
        color.addEventListener('input', () => {
          if (readOnly) return;
          const raw = Number(color.value);
          const delta = ((raw - control.lastRaw + 540) % 360) - 180;
          const direction = delta === 0 ? control.lastDirection : delta === -180 || delta > 0 ? 1 : -1;
          control.lastRaw = raw;
          control.lastDirection = direction;
          snap(index, direction);
        });
        color.addEventListener('change', () => {
          if (!readOnly) snap(index);
          resetDirection(control);
        });
        for (const event of ['pointerdown', 'pointerup', 'pointercancel']) {
          color.addEventListener(event, () => resetDirection(control));
        }
        active.addEventListener('change', () => {
          if (!readOnly && active.checked && !control.assigned) snap(index);
          resetDirection(control);
          updateReset();
          updateSeats();
        });
      }
      reset = doc.createElement('button');
      reset.type = 'button';
      reset.className = 'menu-secondary menu-players__reset';
      reset.textContent = 'Reset colors';
      reset.addEventListener('click', () => {
        if (readOnly || !controls.some(({ active }) => active.checked)) return;
        const hues = spreadHues(PLAYER_HUES, controls.map(({ active }) => active.checked));
        controls.forEach((control, index) => {
          if (control.active.checked) {
            control.color.value = String(hues[index]);
            setColor(control, hueColor(hues[index]));
          }
          resetDirection(control);
        });
        reset.dispatchEvent(new Event('change', { bubbles: true }));
      });
      keyNote = doc.createElement('p');
      keyNote.className = 'menu-players__note';
      group.append(grid, keyNote, reset);
      root.append(group);
      this.setReadOnly(readOnly);
    },
    read(settings) {
      controls.forEach((control, index) => {
        const slot = settings.slots[index];
        control.active.checked = slot.active;
        control.name.value = slot.name;
        control.color.value = String(colorHue(slot.color));
        setColor(control, slot.color);
        resetDirection(control);
      });
      updateReset();
      this.setAssignedColors(assignedColors);
      updateSeats();
    },
    relabel() {
      legend.textContent = t('players');
      reset.textContent = t('resetColors');
      controls.forEach((control, index) => {
        const n = index + 1;
        control.active.setAttribute('aria-label', t('playerActivate', n));
        control.caption.textContent = t('defaultPlayer', n);
        control.name.setAttribute('aria-label', t('playerName', n));
        control.color.setAttribute('aria-label', t('playerColor', n));
        control.swatch.setAttribute('aria-label', t('playerSwatch', n));
        control.caption.setAttribute('data-rejected-text', t('rejectedSuffix'));
      });
      this.setAssignedColors(assignedColors);
      updateSeats();
    },
    write(settings) {
      if (readOnly) return settings;
      return {
        ...settings,
        slots: settings.slots.map((slot, index) => ({
          ...slot,
          active: controls[index].active.checked,
          name: controls[index].name.value,
          color: controls[index].hex,
        })),
      };
    },
    setReadOnly(value) {
      readOnly = value;
      controls.forEach(({ active, name, color }) => {
        active.disabled = value;
        name.disabled = value;
        color.disabled = value;
      });
      updateReset();
    },
    setAssignedColors(assignments) {
      assignedColors = assignments;
      controls.forEach((control, index) => {
        const assignment = assignments?.[index];
        control.assigned = assignment !== undefined;
        control.colorNotice.textContent = assignment?.conflictName
          ? t('colorConflict', assignment.conflictName) : '';
        control.colorNotice.hidden = !control.colorNotice.textContent;
        const hex = assignment?.color ?? control.hex;
        control.color.value = String(colorHue(hex));
        displayColor(control, hex);
        resetDirection(control);
      });
    },
    setLayout(value) {
      layout = value;
      const limit = value === 'phone' ? 2 : value === 'tablet' ? 4 : MAX_LOCAL_PLAYERS;
      controls.forEach((control, index) => { control.card.hidden = index >= limit; });
      updateSeats();
    },
  };
}
