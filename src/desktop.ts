import { invoke, isTauri } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';

export const WEB_VERSION_URL = 'https://chowette.github.io/pune2/';

export { isTauri };

/** Open a link outside the desktop webview, or normally in a browser. */
export async function openExternal(url: string): Promise<void> {
  if (isTauri()) await openUrl(url);
  else window.open(url, '_blank', 'noopener,noreferrer');
}

/** Save replay text via the native dialog, retaining browser downloads on the web. */
export async function saveTextFile(filename: string, content: string, doc?: Document): Promise<void> {
  if (isTauri()) {
    await invoke('save_text_file', { filename, content });
    return;
  }
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const link = (doc ?? document).createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  // Some browsers start the download after click() returns.
  setTimeout(() => URL.revokeObjectURL(url));
}
