import qrcode from 'qrcode-generator';
import { isTauri, openExternal } from '../../desktop';
import { t } from '../../i18n';
import { buildControllerUrl } from '../../net/protocol';
import type { ControllerView } from '../../net/protocol';
import './online.css';

/** Render the same URL as a scannable image and a usable link. */
export function createQrLink(doc: Document, url: string, label: string): HTMLElement {
  const container = doc.createElement('div');
  container.className = 'menu-qr';
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  const image = doc.createElement('img');
  image.setAttribute('src', qr.createDataURL(3, 12));
  image.setAttribute('alt', t('qrAlt', label));
  const link = doc.createElement('a');
  link.setAttribute('href', url);
  link.textContent = url;
  link.addEventListener('click', (event) => {
    if (isTauri()) {
      event.preventDefault();
      void openExternal(url);
    }
  });
  container.append(image, link);
  return container;
}

/** The integration layer supplies the current room and assigned global slot. */
export function createPhoneSlot(doc: Document, page: string | URL, view: ControllerView): HTMLElement {
  const container = doc.createElement('div');
  container.className = 'menu-phone';
  const status = doc.createElement('p');
  status.textContent = view.connected ? t('phoneConnected') : t('phoneScan');
  container.append(status, createQrLink(doc, buildControllerUrl(page, view.room, view.slot), t('phoneController')));
  return container;
}
