import { Link } from 'react-router';
import { cn } from '@/lib/cn';
import { Tooltip } from '../ui/Tooltip';

interface BrandMarkProps {
  /** Розмір у px (квадрат). */
  size?: number;
  /** Знак малює себе один раз (екран входу). Без руху — одразу намальований. */
  draw?: boolean;
  /** Колір від батька (плитка), а не `--fill-brand` теми. */
  inheritColor?: boolean;
  className?: string;
}

/** College emblem, rendered in the local theme. */
export function BrandMark({ size = 26, draw = false, inheritColor = false, className }: BrandMarkProps) {
  const path = cn(draw && 'anim-mark-draw');
  return (
    <svg
      viewBox="0 0 26 26"
      width={size}
      height={size}
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinejoin="round"
      className={cn('shrink-0', !inheritColor && 'text-[var(--fill-brand)]', className)}
    >
      <circle className={path} pathLength={1} cx="13" cy="13" r="11.6" />
      <circle className={path} pathLength={1} cx="13" cy="8.9" r="5.2" />
      <path
        className={path}
        pathLength={1}
        d="M13 4.2C12.5 10.4 11 16 7.2 21.6 10.6 19.5 15.4 19.5 18.8 21.6 15 16 13.5 10.4 13 4.2Z"
      />
    </svg>
  );
}

/**
 * Знак на плитці — один вигляд скрізь (шапка, вхід, оболонка до старту): білий гліф на сталому індиго
 * `bg-brand`, однаковому у світлій і темній темах. Лише на темно-синій бічній панелі плитка інверсна
 * (office.css перевизначає `--c-bg-brand` і `--c-text-on-brand`). Відступ ≈ 12 % розміру.
 */
export function BrandTile({ size = 32, draw = false, className }: Omit<BrandMarkProps, 'inheritColor'>) {
  return (
    <span
      aria-hidden="true"
      className={cn('inline-flex shrink-0 rounded-control bg-brand text-on-brand', className)}
      style={{ padding: Math.round(size * 0.12) }}
    >
      <BrandMark size={size - 2 * Math.round(size * 0.12)} draw={draw} inheritColor />
    </span>
  );
}

interface WordmarkProps {
  to?: string;
  /** Лише знак (згорнута бічна панель, вузька шапка). */
  compact?: boolean;
  /** Застаріле: колишня синя смуга. Вигляд тепер один. */
  tone?: 'shell' | 'surface';
  /** Бік підказки «На головну»: у згорнутій бічній панелі — праворуч, як у її пунктів. */
  tooltipSide?: 'bottom' | 'right';
  className?: string;
  /** Класи для назви «Розклад ВТФК» — напр., сховати її, коли шапці тісно (знак і підпис для читача лишаються). */
  textClassName?: string;
}

/**
 * Словесний знак — один скрізь: знак на плитці і «Розклад ВТФК». Посилання на головну свого розділу.
 */
export function Wordmark({ to = '/', compact = false, tooltipSide = 'bottom', className, textClassName }: WordmarkProps) {
  return (
    <Tooltip content="На головну" side={tooltipSide} align="start">
      <Link
        to={to}
        aria-label="Розклад ВТФК — на головну"
        className={cn(
          'inline-flex min-h-10 shrink-0 items-center gap-2.5 rounded-control',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
          compact && 'justify-center',
          className,
        )}
      >
        <BrandTile size={32} />
        {compact ? null : (
          <span
            aria-hidden="true"
            data-wordmark-text=""
            className={cn('font-display text-cell leading-5 font-semibold tracking-[-0.025em] whitespace-nowrap text-primary', textClassName)}
          >
            Розклад ВТФК
          </span>
        )}
      </Link>
    </Tooltip>
  );
}
