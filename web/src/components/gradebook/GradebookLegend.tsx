import type { GradebookLabelDto } from '@/api/types';
import { cn } from '@/lib/cn';
import { COLUMN_COLOUR_LABEL, labelGlyph, tokenText, type GradebookLegend as Legend } from './grid-model';
import './column-colours.css';

interface GradebookLegendProps {
  legend: Legend;
  /** Чи є на екрані стовпці без пари, майбутні пари, пари за розпорядженням і клітинки поза підгрупою. */
  shows: { orphaned: boolean; future: boolean; changed: boolean; outside: boolean; comments: boolean; publicComments?: boolean; controlPeriods?: boolean };
  /** Правила підсвітки рядків, що діють зараз (J-08): що означає кожен колір рядка. */
  highlights?: readonly HighlightLegendItem[];
  className?: string;
}

/**
 * Ключ до сітки: що означає кожна позначка й мітка на екрані (значення мітки завжди видно, §3), і як
 * читати штрихування, сірий текст, жовте тло й сірі клітинки. Лише те, що справді є в сітці зараз.
 */
export interface HighlightLegendItem {
  key: string;
  /** Клас тла зразка (те саме тло, що й у рядка сітки). */
  swatch: string;
  /** Знак у зразку, щоб правило читалося не лише кольором. */
  sample: string;
  text: string;
}

export function GradebookLegend({ legend, shows, highlights = [], className }: GradebookLegendProps) {
  const states: Array<{ key: string; swatch: string; sample?: string; text: string }> = [];
  if (shows.changed) states.push({ key: 'changed', swatch: 'bg-change-subtle', text: 'пара за розпорядженням: заміна, додаткова, перенесена' });
  if (shows.orphaned) states.push({ key: 'orphaned', swatch: 'hatch bg-surface', text: 'пари вже немає, а оцінки лишилися — лише перегляд' });
  if (shows.future) states.push({ key: 'future', swatch: 'bg-surface text-muted', sample: '3', text: 'сірий номер — пара ще попереду' });
  if (shows.outside) states.push({ key: 'outside', swatch: 'bg-sunken', text: 'сіра клітинка — студент не в цій підгрупі або не в групі на цю дату' });
  if (shows.controlPeriods) {
    states.push({
      key: 'control-period',
      swatch: 'bg-sunken border-s-2 border-s-[var(--border-color-strong)]',
      sample: 'КП',
      text: 'КП — середнє оцінок періоду, рахується саме; крапка в куті — своє значення викладача з причиною',
    });
  }
  const colours = legend.colours ?? [];
  for (const rule of highlights) states.push({ key: `highlight-${rule.key}`, swatch: rule.swatch, sample: rule.sample, text: rule.text });
  const empty = legend.marks.length === 0 && legend.labels.length === 0 && colours.length === 0 && states.length === 0 && !shows.comments;
  if (empty) return null;

  return (
    <section aria-label="Умовні позначення" className={cn('flex flex-col gap-3 text-caption text-secondary', className)}>
      {legend.marks.length > 0 ? (
        <dl className="flex flex-wrap gap-x-5 gap-y-1.5">
          {legend.marks.map((mark) => (
            <div key={mark.id} className="flex items-baseline gap-1.5">
              <dt className={cn('min-w-5 text-center text-ui font-[700]', tokenText(mark.colorToken))}>{mark.code}</dt>
              <dd>{mark.meaning}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {legend.labels.length > 0 ? (
        <dl className="flex flex-wrap gap-x-5 gap-y-1.5">
          {legend.labels.map((label) => (
            <div key={label.id} className="flex items-baseline gap-1.5">
              <dt className="flex items-baseline gap-1.5 font-[650] text-primary">
                <LabelBadge label={label} decorative />
                {label.name}
              </dt>
              <dd>— {label.meaning}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {colours.length > 0 ? (
        <dl aria-label="Кольори стовпців" className="flex flex-wrap gap-x-5 gap-y-1.5">
          {colours.map((item) => (
            <div key={item.colour} data-colour={item.colour} className="flex items-baseline gap-1.5">
              {/* базову лінію рядка дає текст назви, а не порожній зразок: зразок лише по центру */}
              <dt className="flex items-baseline gap-1.5 font-[650] text-primary">
                <span aria-hidden="true" className="gb-tint-head relative inline-flex h-4 w-6 shrink-0 self-center overflow-hidden rounded-[3px] border border-separator">
                  <span className="gb-tint-mark absolute inset-x-0 top-0 h-[3px]" />
                </span>
                {COLUMN_COLOUR_LABEL[item.colour]} стовпець
              </dt>
              <dd>— {item.meanings.join('; ')}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {states.length > 0 || shows.comments ? (
        <ul className="flex flex-wrap gap-x-5 gap-y-1.5">
          {states.map((state) => (
            <li key={state.key} className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className={cn('inline-flex h-4 w-6 shrink-0 items-center justify-center rounded-[3px] border border-separator text-meta leading-none figures', state.swatch)}
              >
                {state.sample}
              </span>
              {state.text}
            </li>
          ))}
          {shows.comments ? (
            <li className="flex items-center gap-1.5">
              <span aria-hidden="true" className="relative h-4 w-6 shrink-0 rounded-[3px] border border-separator bg-surface">
                <CommentCorner />
              </span>
              кутик — до клітинки є коментар: наведіть, виберіть клітинку чи довго торкніться, щоб прочитати
            </li>
          ) : null}
          {shows.publicComments ? (
            <li className="flex items-center gap-1.5">
              <span aria-hidden="true" className="relative h-4 w-6 shrink-0 rounded-[3px] border border-separator bg-surface">
                <CommentCorner shared />
              </span>
              більший синій кутик — коментар бачить студент
            </li>
          ) : null}
        </ul>
      ) : null}
    </section>
  );
}

/**
 * Мітка знаком: літера назви в рамці кольору мітки, щоб мітки розрізнялися не лише кольором (WCAG 1.4.1).
 * `decorative` — поруч уже написано назву (легенда), тож читачу екрана знак не потрібен.
 */
export function LabelBadge({ label, title, decorative = false }: { label: GradebookLabelDto; title?: string; decorative?: boolean }) {
  return (
    <span
      aria-hidden={decorative || undefined}
      title={title}
      className={cn(
        'inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-[3px] border border-current px-0.5 text-meta font-[700] leading-none',
        tokenText(label.colorToken),
      )}
    >
      <span aria-hidden="true">{labelGlyph(label)}</span>
      {decorative ? null : <span className="sr-only">{label.name}</span>}
    </span>
  );
}

/**
 * Кут клітинки з коментарем, як у таблицях. `shared` — коментар бачить студент: кут більший і акцентний, тож
 * відрізняється не лише кольором (WCAG 1.4.1).
 */
export function CommentCorner({ className, shared = false }: { className?: string; shared?: boolean }) {
  return (
    <span
      aria-hidden="true"
      data-comment={shared ? 'public' : 'private'}
      className={cn(
        'pointer-events-none absolute top-0 right-0 bg-current [clip-path:polygon(0_0,100%_0,100%_100%)]',
        shared ? 'size-3 text-accent' : 'size-2 text-primary',
        className,
      )}
    />
  );
}
