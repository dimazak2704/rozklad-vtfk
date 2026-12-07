import type { Nullable, PeriodEffect } from '@/api/types';
import { cn } from '@/lib/cn';
import { isLightColor } from './kind-color';
import { EFFECT_DOT } from './labels';

interface KindSwatchProps {
  /** Колір виду з легенди графіка (`#RRGGBB`); без нього — крапка кольору ефекту. */
  color: Nullable<string>;
  effect: PeriodEffect;
  className?: string;
}

/**
 * Крапка виду періоду: колір з графіка коледжу, як клітинка легенди, або тон ефекту, якщо колір не задано.
 * Лише прикраса поруч зі словом (DESIGN §2.3): світлі кольори графіка («#FFFFCC») тримає тонка рамка.
 */
export function KindSwatch({ color, effect, className }: KindSwatchProps) {
  const light = color ? isLightColor(color) : false;
  return (
    <span
      aria-hidden="true"
      data-color={color ?? undefined}
      data-light={light || undefined}
      className={cn(
        'inline-block size-2.5 shrink-0 rounded-full',
        color ? 'border border-strong' : EFFECT_DOT[effect],
        className,
      )}
      // дуже світлий колір («#FFFFCC», «#CCFFCC») на білому читається як порожнє коло: рамка — того ж відтінку,
      // але темніша, тож жовте лишається жовтим, а не сірим кільцем
      style={color ? { backgroundColor: color, ...(light ? { borderColor: `color-mix(in oklab, ${color} 45%, black)` } : {}) } : undefined}
    />
  );
}
