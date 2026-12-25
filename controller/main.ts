import { parseControllerUrl } from '../src/net/protocol';
import { detectLanguage, errorText, setLanguage, t } from '../src/i18n';
import { TrysteroTransport } from '../src/net/trystero';
import { mountController } from './controller';

async function main(): Promise<void> {
  setLanguage(detectLanguage(navigator.languages));
  const root = document.querySelector<HTMLElement>('#controller')!;
  const status = root.querySelector<HTMLElement>('.controller-status')!;
  document.title = t('controllerTitle');
  root.setAttribute('aria-label', t('phoneController'));
  const sides = root.querySelectorAll<HTMLElement>('.controller-side');
  sides[0].setAttribute('aria-label', t('turnLeft'));
  sides[1].setAttribute('aria-label', t('turnRight'));
  status.textContent = t('waitingConnection');
  const url = window.location.href;
  const address = parseControllerUrl(url);
  if (!address) {
    status.textContent = t('invalidControllerLink');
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
    status.textContent = error instanceof Error ? errorText(error) : t('unableConnect');
  }
}

void main();
