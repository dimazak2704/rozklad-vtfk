import { createElement } from 'react';
import { useLazyComponent } from '@/hooks/useLazyComponent';
import { loadedQrCode, loadQrCode, type QrCodeProps } from './qr-code';

const load = () => loadQrCode();

/**
 * QR-код (qrcode.react) з окремої частини коду. Поки бібліотека вантажиться — порожнє місце того ж розміру
 * (вікно не стрибає); не завантажилась — підпис замість коду, адреса однаково видна поруч.
 */
export function QrCode(props: QrCodeProps) {
  const ready = loadedQrCode();
  const { Component, failed } = useLazyComponent(load, ready === null);
  const size = props.size ?? 128;
  // уже завантажена бібліотека — одразу, без порожнього кадру
  const loaded = ready ?? Component;
  if (loaded) return createElement(loaded, props);
  return (
    <span
      role={failed ? 'img' : undefined}
      aria-label={failed ? 'QR-код не завантажився' : undefined}
      aria-hidden={failed ? undefined : true}
      className="inline-flex items-center justify-center text-center text-caption text-muted"
      style={{ width: size, height: size }}
    >
      {failed ? 'QR-код не завантажився — скористайтеся адресою' : null}
    </span>
  );
}
