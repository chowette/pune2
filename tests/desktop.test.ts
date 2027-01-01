import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isTauri, openExternal, saveTextFile, WEB_VERSION_URL } from '../src/desktop';
import { createQrLink } from '../src/ui/menu/phone-slot';
import { createStatsScreen } from '../src/ui/stats/screen';

const native = vi.hoisted(() => ({
  detect: vi.fn(() => false),
  invoke: vi.fn(async () => {}),
  openUrl: vi.fn(async () => {}),
}));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: native.detect, invoke: native.invoke }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: native.openUrl }));

class ElementStub {
  children: ElementStub[] = [];
  attributes = new Map<string, string>();
  listeners = new Map<string, (event: Event) => void>();
  style: Record<string, string> = {};
  classList = { add: () => {} };
  className = '';
  textContent = '';
  href = '';
  download = '';
  type = '';
  clicks = 0;
  constructor(readonly ownerDocument: DocumentStub) {}
  append(...children: ElementStub[]) { this.children.push(...children); }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  addEventListener(type: string, listener: (event: Event) => void) { this.listeners.set(type, listener); }
  removeEventListener() {}
  focus() {}
  remove() {}
  click() {
    this.clicks += 1;
    const event = new Event('click', { cancelable: true });
    this.listeners.get('click')?.(event);
    return event;
  }
}

class DocumentStub {
  elements: ElementStub[] = [];
  createElement() {
    const element = new ElementStub(this);
    this.elements.push(element);
    return element;
  }
  createElementNS() { return this.createElement(); }
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  native.detect.mockReset().mockReturnValue(false);
  native.invoke.mockClear();
  native.openUrl.mockClear();
});

describe('desktop helpers', () => {
  it('detects Tauri and invokes its opener and native save command', async () => {
    native.detect.mockReturnValue(true);
    expect(isTauri()).toBe(true);
    await openExternal(`${WEB_VERSION_URL}?room=ABC`);
    await saveTextFile('replay.json', '{"tick":1}');
    expect(native.openUrl).toHaveBeenCalledExactlyOnceWith(`${WEB_VERSION_URL}?room=ABC`);
    expect(native.invoke).toHaveBeenCalledExactlyOnceWith('save_text_file', {
      filename: 'replay.json', content: '{"tick":1}',
    });
  });

  it('opens a browser link and downloads a JSON blob on the web', async () => {
    vi.useFakeTimers();
    const open = vi.fn();
    vi.stubGlobal('window', { open });
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:replay');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const doc = new DocumentStub();
    expect(isTauri()).toBe(false);
    await openExternal(WEB_VERSION_URL);
    await saveTextFile('replay.json', '{"tick":1}', doc as unknown as Document);
    expect(open).toHaveBeenCalledExactlyOnceWith(WEB_VERSION_URL, '_blank', 'noopener,noreferrer');
    expect(doc.elements[0]).toMatchObject({ href: 'blob:replay', download: 'replay.json', clicks: 1 });
    const blob = create.mock.calls[0][0] as Blob;
    expect(blob.type).toBe('application/json');
    expect(await blob.text()).toBe('{"tick":1}');
    expect(revoke).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:replay');
    expect(native.invoke).not.toHaveBeenCalled();
  });

  it.each([false, true])('routes QR clicks correctly (Tauri: %s)', (desktop) => {
    native.detect.mockReturnValue(desktop);
    const doc = new DocumentStub();
    const url = `${WEB_VERSION_URL}?room=ABC`;
    const qr = createQrLink(doc as unknown as Document, url, 'room') as unknown as ElementStub;
    const link = qr.children[1];
    expect(link.attributes.get('href')).toBe(url);
    const event = link.click();
    expect(event.defaultPrevented).toBe(desktop);
    if (desktop) expect(native.openUrl).toHaveBeenCalledExactlyOnceWith(url);
    else expect(native.openUrl).not.toHaveBeenCalled();
  });

  it.each([false, true])('downloads the statistics replay through the helper (Tauri: %s)', (desktop) => {
    native.detect.mockReturnValue(desktop);
    vi.useFakeTimers();
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:replay');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const doc = new DocumentStub();
    const root = doc.createElement();
    createStatsScreen(root as unknown as HTMLElement, {
      series: { scores: [], rounds: [], deaths: [], alive: [], duration: 0, partial: false },
      totals: [], players: [], targetScore: 1, onContinue: () => {},
      replay: { filename: 'match.json', content: '{"replay":true}' },
    });
    const button = doc.elements.find((element) => element.className === 'stats-screen__download');
    expect(button).toBeDefined();
    button!.click();
    if (desktop) {
      expect(native.invoke).toHaveBeenCalledExactlyOnceWith('save_text_file', {
        filename: 'match.json', content: '{"replay":true}',
      });
      expect(create).not.toHaveBeenCalled();
    } else {
      expect(create).toHaveBeenCalledOnce();
      expect(doc.elements.at(-1)).toMatchObject({ href: 'blob:replay', download: 'match.json', clicks: 1 });
      expect(native.invoke).not.toHaveBeenCalled();
    }
  });
});

describe('desktop configuration', () => {
  it('sets the build, CSP and the narrowly scoped opener capability', () => {
    const config = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
    const capability = JSON.parse(readFileSync(new URL('../src-tauri/capabilities/default.json', import.meta.url), 'utf8'));
    expect(config.productName).toBe('Pune 2');
    expect(config.identifier).toBe('io.github.chowette.pune2');
    expect(config.version).toBe('../package.json');
    expect(config.build).toEqual({
      beforeDevCommand: 'npm run dev -- --port 1420 --strictPort',
      devUrl: 'http://127.0.0.1:1420',
      beforeBuildCommand: 'npm run build',
      frontendDist: '../dist',
    });
    expect(config.app.security.csp).toBe(
      "default-src 'self'; connect-src 'self' ipc: http://ipc.localhost wss:; "
      + "img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'",
    );
    expect(config.app.security.dangerousDisableAssetCspModification).toEqual(['style-src']);
    expect(capability.windows).toEqual(['main']);
    expect(capability.permissions).toEqual([
      'core:default',
      { identifier: 'opener:allow-open-url', allow: [{ url: `${WEB_VERSION_URL}*` }] },
    ]);
  });
});
