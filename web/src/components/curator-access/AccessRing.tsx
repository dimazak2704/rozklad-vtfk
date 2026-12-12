import type { AccessCounts } from '@/api/curator-access';

const SIZE = 112;
const STROKE = 10;
const RADIUS = (SIZE - STROKE) / 2;

/**
 * Кільце «24/31 підключено»: суцільна дуга чорнилом — ті, хто входить; тонша сіра — запрошені; решта — доріжка.
 * Колір не несе змісту сам (DESIGN §2): форма дуги й підпис поруч кажуть те саме словами. Без руху: число міняється,
 * коли студент увійде, а не щоразу при відкритті сторінки.
 */
export function AccessRing({ counts }: { counts: AccessCounts }) {
  const total = Math.max(counts.total, 1);
  const connected = (counts.connected / total) * 100;
  const invited = (counts.invited / total) * 100;
  const label = `Підключено ${counts.connected} з ${counts.total}`;
  return (
    <div className="relative shrink-0" style={{ width: SIZE, height: SIZE }}>
      <svg role="img" aria-label={label} viewBox={`0 0 ${SIZE} ${SIZE}`} width={SIZE} height={SIZE} className="block -rotate-90">
        <circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} fill="none" strokeWidth={STROKE} className="stroke-[var(--fill-track-future)]" />
        {invited > 0 ? (
          <circle
            data-arc="invited"
            cx={SIZE / 2}
            cy={SIZE / 2}
            r={RADIUS}
            fill="none"
            strokeWidth={STROKE / 2}
            pathLength={100}
            strokeDasharray={`${invited} ${100 - invited}`}
            strokeDashoffset={-connected}
            className="stroke-[var(--text-color-secondary)]"
          />
        ) : null}
        {connected > 0 ? (
          <circle
            data-arc="connected"
            cx={SIZE / 2}
            cy={SIZE / 2}
            r={RADIUS}
            fill="none"
            strokeWidth={STROKE}
            pathLength={100}
            strokeDasharray={`${connected} ${100 - connected}`}
            className="stroke-[var(--text-color-primary)]"
          />
        ) : null}
      </svg>
      <span aria-hidden="true" className="absolute inset-0 flex flex-col items-center justify-center leading-none">
        <span className="figures text-title font-[650] text-primary">
          {counts.connected}/{counts.total}
        </span>
        <span className="mt-1 text-caption text-secondary">підключено</span>
      </span>
    </div>
  );
}
