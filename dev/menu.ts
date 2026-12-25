import { createMenuShell } from '../src/ui/menu/shell';
import { createWormArt } from '../src/ui/menu/worm';
import { applyLook, defaultSettings, saveSettings } from '../src/ui/settings';
import { setLanguage } from '../src/i18n';

const samples = document.getElementById('samples')!;
const result = document.getElementById('result')!;
const entries = new Map<string, string>();
const storage = {
  getItem: (key: string) => entries.get(key) ?? null,
  setItem: (key: string, value: string) => { entries.set(key, value); },
};
const settings = defaultSettings();
setLanguage(new URLSearchParams(location.search).get('lang') === 'fr' ? 'fr' : 'en');
settings.look = new URLSearchParams(location.search).get('look') === 'oldschool' ? 'oldschool' : 'neon';
saveSettings(settings, storage);
applyLook(settings.look, document.documentElement);

settings.slots.forEach((slot, index) => {
  const pair = document.createElement('div');
  pair.className = 'sample-pair';
  for (const active of [true, false]) {
    const label = document.createElement('label');
    label.className = 'sample';
    label.style.color = slot.color;
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = active;
    checkbox.setAttribute('aria-label', `Toggle player ${index + 1} artwork`);
    const caption = document.createElement('span');
    caption.textContent = active ? 'Awake' : 'Asleep';
    checkbox.addEventListener('change', () => { caption.textContent = checkbox.checked ? 'Awake' : 'Asleep'; });
    label.append(checkbox, createWormArt(document), caption);
    pair.append(label);
  }
  samples.append(pair);
});

const shell = createMenuShell(document.getElementById('menu')!, {
  storage,
  onSettingsChange: (changed) => applyLook(changed.look, document.documentElement),
  onStart: (config) => { result.textContent = `Ready: ${config.slots.filter((slot) => slot.active).length} players`; },
});
document.body.dataset.ready = 'true';
window.addEventListener('pagehide', () => shell.dispose(), { once: true });
