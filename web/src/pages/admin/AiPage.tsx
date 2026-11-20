import {
  useAiUsageBreakdown,
  useAssistPurposes,
  useUpdateAssistPurpose,
  type AiMode,
  type AiPurposeUsageDto,
  type AiUsageBreakdownDto,
  type AssistPurposeSettingDto,
  type AssistPurposesDto,
} from '@/api/assist';
import { AiBadge } from '@/components/ai';
import { AI_MODE_SENTENCE, PROVIDER_LABEL, USAGE_PURPOSE_LABEL } from '@/components/ai/labels';
import { DataTable, ErrorState, LoadingRegion, PageHeader, Panel, Section, Skeleton, Switch, type DataTableColumn } from '@/components/ui';
import { formatInstant } from '@/lib/date';
import { countLabel } from '@/lib/labels';

const CALL_FORMS = ['виклик', 'виклики', 'викликів'] as const;
const usd = (value: number) => `$${value.toFixed(2)}`;
const tokens = (value: number) => new Intl.NumberFormat('uk-UA').format(value);

/**
 * «ШІ» для адміністратора: у якому режимі працює ШІ (справжній, демо, вимкнено), перемикач кожної цілі допомоги
 * (core `assist`, DEC-10) і витрати за сьогодні з розбивкою за цілями (importer). Перемикачі діють одразу.
 */
export default function AiPage() {
  const purposes = useAssistPurposes();
  const usage = useAiUsageBreakdown();
  const mode: AiMode | undefined = purposes.data?.providerMode ?? usage.data?.mode;

  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <PageHeader title="ШІ" meta={mode ? <ModeLine mode={mode} /> : undefined} />

      <Panel title="Що може робити ШІ" className="min-w-0">
        {purposes.isPending ? (
          <PurposesSkeleton />
        ) : purposes.isError ? (
          <ErrorState
            error={purposes.error}
            title="Налаштування ШІ не завантажено"
            onRetry={() => void purposes.refetch()}
            retrying={purposes.isFetching}
          />
        ) : (
          <PurposeSwitches list={purposes.data} usage={usage.data?.purposes} />
        )}
      </Panel>

      <UsageSection usage={usage.data} pending={usage.isPending} error={usage.isError ? usage.error : null} onRetry={() => void usage.refetch()} />
    </div>
  );
}

function ModeLine({ mode }: { mode: AiMode }) {
  return (
    <span className="flex flex-col gap-1">
      {mode === 'OFF' ? null : <AiBadge mode={mode} variant="short" />}
      <span className="text-ui text-secondary text-pretty">{AI_MODE_SENTENCE[mode]}</span>
    </span>
  );
}

function PurposesSkeleton() {
  return (
    <LoadingRegion label="Завантажуємо налаштування ШІ…" className="flex flex-col gap-4">
      <Skeleton className="h-5 w-48" />
      {[0, 1, 2, 3].map((row) => (
        <Skeleton key={row} className="h-11 w-full" />
      ))}
    </LoadingRegion>
  );
}

const GROUPS = [
  {
    studentData: false,
    title: 'Без даних студентів',
    note: 'ШІ бачить лише будову таблиць, заголовки й тексти програм.',
  },
  {
    studentData: true,
    title: 'З даними студентів',
    note: 'Вхід будується з оцінок, пропусків чи тексту про студентів; імена замінюються позначками. У коледжі вмикаються лише за погодженням.',
  },
] as const;

function PurposeSwitches({ list, usage }: { list: AssistPurposesDto; usage: AiPurposeUsageDto[] | undefined }) {
  const update = useUpdateAssistPurpose();
  return (
    <div className="flex flex-col gap-6">
      {GROUPS.map((group) => {
        const items = list.purposes.filter((item) => item.studentData === group.studentData);
        if (items.length === 0) return null;
        const headingId = `ai-group-${group.studentData ? 'students' : 'shape'}`;
        return (
          <section key={headingId} aria-labelledby={headingId} className="flex flex-col gap-1">
            <h3 id={headingId} className="text-heading font-bold text-primary">
              {group.title}
            </h3>
            <p className="text-caption text-secondary text-pretty">{group.note}</p>
            <ul className="mt-1 flex flex-col divide-y divide-[var(--border-color-separator)]">
              {items.map((item) => (
                <li key={item.purpose}>
                  <Switch
                    labelPosition="start"
                    label={item.title}
                    description={purposeLine(item, list.providerMode, usage)}
                    checked={item.enabled}
                    onCheckedChange={(enabled) => update.mutate({ purpose: item.purpose, enabled })}
                    className="py-3"
                  />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** Рядок під назвою цілі: режим, сьогоднішні виклики й хто змінював (не більше двох «·»). */
export function purposeLine(item: AssistPurposeSettingDto, providerMode: AiMode, usage: AiPurposeUsageDto[] | undefined): string {
  const today = (usage ?? []).filter((row) => row.purpose === item.purpose);
  const calls = today.reduce((sum, row) => sum + row.calls, 0);
  const cost = today.reduce((sum, row) => sum + row.costUsd, 0);
  const parts: string[] = [];
  if (!item.enabled) parts.push(providerMode === 'OFF' ? 'Вимкнено' : 'Вимкнено, працюють звичайні правила');
  else if (providerMode === 'DEMO') parts.push('Демо-ШІ');
  else if (providerMode === 'OFF') parts.push('Увімкнено, але ключ ШІ не налаштовано');
  else parts.push('Увімкнено');
  if (calls > 0) parts.push(cost > 0 ? `сьогодні ${countLabel(calls, CALL_FORMS)}, ${usd(cost)}` : `сьогодні ${countLabel(calls, CALL_FORMS)}`);
  if (item.updatedAt) parts.push(`змінено ${formatInstant(item.updatedAt)}${item.updatedBy ? `, ${item.updatedBy}` : ''}`);
  return parts.join(' · ');
}

/** Підсумок дня з розбивки (у importer вони збігаються); без розбивки — загальні цифри. */
export function dayTotals(usage: AiUsageBreakdownDto): { calls: number; costUsd: number } {
  if (!usage.purposes) return { calls: usage.today.calls, costUsd: usage.today.costUsd };
  return {
    calls: usage.purposes.reduce((sum, row) => sum + row.calls, 0),
    costUsd: usage.purposes.reduce((sum, row) => sum + row.costUsd, 0),
  };
}

const COLUMNS: ReadonlyArray<DataTableColumn<AiPurposeUsageDto>> = [
  { id: 'purpose', header: 'Ціль', rowHeader: true, cell: (row) => USAGE_PURPOSE_LABEL[row.purpose] ?? row.purpose },
  { id: 'provider', header: 'Хто відповів', cell: (row) => PROVIDER_LABEL[row.provider] ?? row.provider },
  { id: 'calls', header: 'Виклики', numeric: true, cell: (row) => row.calls, sortValue: (row) => row.calls },
  {
    id: 'tokens',
    header: 'Токени',
    numeric: true,
    hideBelow: 'lg',
    cell: (row) => (row.inputTokens + row.outputTokens > 0 ? `${tokens(row.inputTokens)} / ${tokens(row.outputTokens)}` : '—'),
  },
  { id: 'cost', header: 'Вартість', numeric: true, cell: (row) => usd(row.costUsd), sortValue: (row) => row.costUsd },
];

function UsageSection({
  usage,
  pending,
  error,
  onRetry,
}: {
  usage: AiUsageBreakdownDto | undefined;
  pending: boolean;
  error: unknown;
  onRetry: () => void;
}) {
  if (error) {
    return (
      <Section title="Витрати сьогодні">
        <ErrorState error={error} title="Витрати ШІ недоступні" onRetry={onRetry} size="sm" />
      </Section>
    );
  }
  const totals = usage ? dayTotals(usage) : null;
  const sentence = !usage || !totals
    ? null
    : totals.calls === 0
      ? 'Сьогодні ШІ ще не викликали.'
      : `${countLabel(totals.calls, CALL_FORMS)}, ${usd(totals.costUsd)} з ${usd(usage.dailyBudgetUsd)} денного бюджету.`;

  return (
    <Section title="Витрати сьогодні" description={sentence ?? undefined}>
      {usage && !usage.purposes ? (
        <p className="text-caption text-muted">Розбивки за цілями цей сервер ще не надає.</p>
      ) : (
        <DataTable
          caption="Витрати ШІ сьогодні за цілями"
          columns={COLUMNS}
          rows={usage?.purposes}
          loading={pending}
          getRowId={(row) => `${row.purpose}-${row.provider}`}
          defaultSort={{ id: 'calls', desc: true }}
          empty={<p className="px-4 py-6 text-ui text-secondary">Сьогодні ШІ ще не викликали.</p>}
          mobileRow={(row) => ({
            title: USAGE_PURPOSE_LABEL[row.purpose] ?? row.purpose,
            caption: `${PROVIDER_LABEL[row.provider] ?? row.provider} · ${countLabel(row.calls, CALL_FORMS)}`,
            status: <span className="figures text-ui text-primary">{usd(row.costUsd)}</span>,
          })}
        />
      )}
    </Section>
  );
}
