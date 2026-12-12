/**
 * Смужка дисципліни «план → розклад → журнал» у годинах: проведено й відмічено (сірий «минулий» трек), проведено без
 * жодної відмітки (бурштиновий «увага», зі штрихуванням — читається й у сірих тонах), заплановано попереду (світлий
 * трек) і тонка позначка плану. Сенс несе речення поруч і `aria-label`; кольори лише підсилюють.
 */
import type { HealthBar as HealthBarModel } from './model';

export function HealthBar({ bar, label }: { bar: HealthBarModel; label: string }) {
  return (
    <div role="img" aria-label={label} className="relative h-2.5 w-full overflow-visible rounded-full bg-sunken">
      <div className="absolute inset-0 flex overflow-hidden rounded-full">
        {bar.marked > 0 ? <span className="h-full bg-[var(--fill-track-past)]" style={{ width: `${bar.marked}%` }} /> : null}
        {bar.unmarked > 0 ? (
          <span
            data-part="unmarked"
            className="h-full bg-[var(--fill-change)]"
            style={{
              width: `${bar.unmarked}%`,
              backgroundImage: 'repeating-linear-gradient(135deg, transparent 0 3px, oklch(100% 0 0 / 0.35) 3px 5px)',
            }}
          />
        ) : null}
        {bar.ahead > 0 ? (
          <span className="h-full bg-[var(--fill-track-future)] outline-1 -outline-offset-1 outline-[var(--fill-track-past)]" style={{ width: `${bar.ahead}%` }} />
        ) : null}
      </div>
      {bar.planAt > 0 && bar.planAt < 100 ? (
        <span aria-hidden="true" className="absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-current text-primary" style={{ insetInlineStart: `${bar.planAt}%` }} />
      ) : null}
    </div>
  );
}

/** Позначення під підсумком: що означає кожен відтінок смужки. */
export function HealthLegend() {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-caption text-secondary" aria-label="Позначення смужки">
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className="size-3 rounded-[3px] bg-[var(--fill-track-past)]" />
        Проведено
      </li>
      <li className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className="size-3 rounded-[3px] bg-[var(--fill-change)]"
          style={{ backgroundImage: 'repeating-linear-gradient(135deg, transparent 0 3px, oklch(100% 0 0 / 0.35) 3px 5px)' }}
        />
        Без відмітки
      </li>
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className="size-3 rounded-[3px] bg-[var(--fill-track-future)] outline-1 -outline-offset-1 outline-[var(--fill-track-past)]" />
        За розкладом попереду
      </li>
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className="h-3.5 w-0.5 rounded-full bg-current text-primary" />
        План
      </li>
    </ul>
  );
}
