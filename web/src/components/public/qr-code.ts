import type { ComponentType } from 'react';
import type { QRCodeSVG } from 'qrcode.react';

export type QrCodeProps = Parameters<typeof QRCodeSVG>[0];

let loaded: ComponentType<QrCodeProps> | null = null;
let loading: Promise<ComponentType<QrCodeProps>> | null = null;

/**
 * Бібліотека QR-кодів (qrcode.react) — окремою частиною коду: розклад відкривається без неї, а код потрібен
 * лише у вікні «Табличка на двері», на сторінці «Про систему» і на папері. Не завантажилась — наступний
 * виклик спробує знову.
 */
export function loadQrCode(load: () => Promise<{ QRCodeSVG: ComponentType<QrCodeProps> }> = () => import('qrcode.react')): Promise<ComponentType<QrCodeProps>> {
  loading ??= load()
    .then((module) => {
      loaded = module.QRCodeSVG;
      return module.QRCodeSVG;
    })
    .catch((error: unknown) => {
      loading = null;
      throw error;
    });
  return loading;
}

/** Уже завантажений компонент — для друку, де чекати не можна. */
export function loadedQrCode(): ComponentType<QrCodeProps> | null {
  return loaded;
}
