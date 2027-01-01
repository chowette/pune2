import { afterEach, describe, expect, it } from 'vitest';
import { detectLanguage, errorText, formatNumber, getLanguage, onLanguageChange, setLanguage, t, TextError } from '../../src/i18n';
import { en } from '../../src/i18n/en';
import { fr } from '../../src/i18n/fr';

afterEach(() => setLanguage('en'));

describe('language', () => {
  it('uses the first supported language, including region tags, or English', () => {
    expect(detectLanguage(['de-DE', 'FR-fr', 'en-US'])).toBe('fr');
    expect(detectLanguage(['en-GB', 'fr-FR'])).toBe('en');
    expect(detectLanguage(['de', 'es'])).toBe('en');
    expect(detectLanguage(undefined)).toBe('en');
    expect(detectLanguage(['french'])).toBe('en');
  });

  it('keeps dictionary keys in parity and notifies listeners', () => {
    expect(Object.keys(fr).sort()).toEqual(Object.keys(en).sort());
    let changes = 0;
    const unsubscribe = onLanguageChange(() => { changes++; });
    setLanguage('fr');
    expect(getLanguage()).toBe('fr');
    expect(changes).toBe(1);
    expect(formatNumber(1.5, 1)).toBe('1,5');
    unsubscribe();
  });

  it('provides WebRTC notices and the web link label in both languages', () => {
    expect([en.onlineUnavailable, en.phoneUnavailable, en.webVersion]).toEqual([
      'Online play is unavailable because WebRTC is not supported. Try the ',
      'Phone controllers are unavailable because WebRTC is not supported.',
      'web version',
    ]);
    expect([fr.onlineUnavailable, fr.phoneUnavailable, fr.webVersion]).toEqual([
      'Le jeu en ligne est indisponible car WebRTC n’est pas pris en charge. Essayez la ',
      'Les manettes téléphone sont indisponibles car WebRTC n’est pas pris en charge.',
      'version web',
    ]);
  });

  it('translates known errors without changing their English identity', () => {
    const error = new TextError('matchStarted');
    setLanguage('fr');
    expect(error.message).toBe('Match already started.');
    expect(errorText(error)).toBe(t('matchStarted'));
    expect(errorText('Lobby is full.')).toBe(t('lobbyFull'));
    expect(errorText(new Error('Room code is required.'))).toBe(t('roomCodeRequired'));
    expect(errorText('Unknown problem')).toBe('Unknown problem');
  });
});
