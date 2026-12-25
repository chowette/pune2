import { parseControllerUrl } from '../src/net/protocol';
import { TrysteroTransport } from '../src/net/trystero';
import { mountController } from './controller';

async function main(): Promise<void> {
  const root = document.querySelector<HTMLElement>('#controller')!;
  const status = root.querySelector<HTMLElement>('.controller-status')!;
  const url = window.location.href;
  const address = parseControllerUrl(url);
  if (!address) {
    status.textContent = 'Invalid controller link.';
    return;
  }
  let cleanup: (() => void) | undefined;
  let disposed = false;
  window.addEventListener('pagehide', () => {
    disposed = true;
    cleanup?.();
  }, { once: true });
  try {
    const transport = await TrysteroTransport.connect(address.room);
    cleanup = () => transport.close();
    if (disposed) {
      cleanup();
      return;
    }
    const controller = mountController(root, url, transport);
    cleanup = () => {
      controller?.dispose();
      transport.close();
    };
  } catch (error) {
    cleanup?.();
    status.textContent = error instanceof Error ? error.message : 'Unable to connect.';
  }
}

void main();
