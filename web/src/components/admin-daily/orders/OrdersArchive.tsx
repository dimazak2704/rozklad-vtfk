import { CalendarRange, Eye, FileDown, Search, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { downloadOrderFile, useOrders } from '@/api/admin-daily';
import type { DocumentFormat, IsoDate, OrderSummaryDto, Uuid } from '@/api/types';
import { DateInput } from '@/components/calendar/DateInput';
import { Button, DataTable, EmptyState, failedToLoad, Field, IconButton, Input, notify, RowActions, RowOpen, StaleNote, type DataTableColumn } from '@/components/ui';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { compareIsoDates, formatInstant, formatNumericDate, isIsoDate, isoWeekday } from '@/lib/date';
import { weekdayShort } from '@/lib/labels';
import { archiveQuery } from './archive-query';
import { useArchiveSearch, type ArchiveSearch } from './useArchiveSearch';
import { useDeleteImported } from './useDeleteImported';

const PAGE_SIZE = 10;

interface OrdersArchiveProps {
  semester: { startsOn: IsoDate; endsOn: IsoDate } | null;
  selectedId: Uuid | null;
  /** `search` — умови, з якими відкрили документ: адреса сторінки могла їх ще не записати. */
  onOpen: (order: OrderSummaryDto, search: ArchiveSearch) => void;
}

/** Недописана чи неможлива дата («31.02.2026») — пояснення під полем; порожнє поле — без межі. */
function dateError(value: string): string | null {
  return value && !isIsoDate(value) ? 'Дата у форматі дд.мм.рррр' : null;
}

/**
 * Архів опублікованих розпоряджень: пошук за номером, групою, викладачем чи дисципліною і за датами. Умови пошуку й
 * сторінка — в адресі: переживають перезавантаження й повернення з документа.
 */
export function OrdersArchive({ semester, selectedId, onOpen }: OrdersArchiveProps) {
  const { search, change, flush } = useArchiveSearch();
  const { q: query, from, to, page } = search;
  // межі дат — рідкий фільтр: поля зʼявляються на вимогу, а не стоять трьома рядками на телефоні
  const [datesOpen, setDatesOpen] = useState(false);
  const q = useDebouncedValue(archiveQuery(query), 250);
  // поле дати під час набору віддає й сирий текст: у запит ідуть лише справжні дати
  const fromDate = isIsoDate(from) ? from : undefined;
  const toDate = isIsoDate(to) ? to : undefined;
  const orders = useOrders({
    status: 'PUBLISHED',
    q: q || undefined,
    from: fromDate,
    to: toDate,
    page,
    size: PAGE_SIZE,
    sort: 'date,desc',
  });
  const filtered = Boolean(q || fromDate || toDate);
  const datesShown = datesOpen || Boolean(from || to);
  const wrongPeriod = fromDate !== undefined && toDate !== undefined && compareIsoDates(fromDate, toDate) > 0;
  // порожня відповідь: що саме змінити — період, дати чи написання
  const nothingFound = wrongPeriod
    ? 'Дата «До» раніша за «Від»: виправте період.'
    : !q
      ? 'За ці дати опублікованих розпоряджень немає. Змініть або очистьте дати.'
      : fromDate || toDate
        ? 'Змініть пошук або дати: шукаємо лише в межах вибраного періоду.'
        : `Спробуйте інше написання: «4ki1», «кренц» або номер «35». Щоб знайти за днем, ${datesShown ? 'заповніть «Від» і «До»' : 'натисніть «За датами»'}.`;
  const deleteImported = useDeleteImported();

  const open = (order: OrderSummaryDto) => {
    flush();
    onOpen(order, search);
  };

  const download = async (row: OrderSummaryDto, format: DocumentFormat) => {
    try {
      await downloadOrderFile(row, format);
    } catch (error) {
      notify.error(error, 'Не вдалося завантажити файл');
    }
  };

  const columns = useMemo<Array<DataTableColumn<OrderSummaryDto>>>(
    () => [
      {
        id: 'number',
        header: '№',
        width: '9rem',
        rowHeader: true,
        // вид документа — лише коли це доповнення: «Розпорядження» в кожному рядку нічого не каже;
        // номер — основна дія рядка: до нього доходить Tab, Enter відкриває документ (клік по рядку — теж)
        cell: (row) => (
          <span className="whitespace-nowrap">
            <RowOpen className="font-semibold text-secondary figures">№{row.number ?? '—'}</RowOpen>
            {row.kind === 'AMENDMENT' ? <span className="text-caption text-muted"> · доповнення</span> : null}
            {row.imported ? <span className="text-caption text-muted"> · паперове</span> : null}
          </span>
        ),
      },
      {
        id: 'date',
        header: 'На дату',
        // дата — те, за чим шукають розпорядження: вона й найпомітніша в рядку
        cell: (row) => (
          <span className="whitespace-nowrap font-[650] text-primary figures">
            {weekdayShort(isoWeekday(row.date))}, {formatNumericDate(row.date)}
          </span>
        ),
      },
      { id: 'rows', header: 'Рядків', numeric: true, hideBelow: 'md', cell: (row) => row.itemCount },
      {
        id: 'published',
        header: 'Опубліковано',
        hideBelow: 'md',
        cell: (row) =>
          row.publishedAt ? (
            <span className="figures text-secondary">
              {formatInstant(row.publishedAt)}
              {row.correctedAt ? <span className="block">виправлено {formatInstant(row.correctedAt)}</span> : null}
            </span>
          ) : (
            '—'
          ),
      },
    ],
    [],
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end gap-2">
          {/* пошук по номеру чи прізвищу — коротке поле, а не смуга на всю ширину */}
          <Field label="Пошук" className="min-w-0 flex-1 basis-64 sm:max-w-[30rem]">
            <Input
              value={query}
              onChange={(event) => change({ q: event.target.value })}
              iconStart={<Search className="size-4" />}
              placeholder="Номер, група, прізвище чи дисципліна"
              endSlot={
                query ? (
                  <IconButton label="Очистити пошук" size="sm" icon={<X aria-hidden="true" className="size-4" />} onClick={() => change({ q: '' })} />
                ) : null
              }
            />
          </Field>
          {!datesShown ? (
            <Button variant="ghost" onClick={() => setDatesOpen(true)} iconStart={<CalendarRange aria-hidden="true" className="size-4" />}>
              За датами
            </Button>
          ) : null}
        </div>
        {datesShown ? (
          // на 320 px у половині рядка дата обрізалася б: поля — одне під одним
          <div className="grid gap-3 min-[360px]:grid-cols-2 sm:max-w-sm">
            <Field label="Від" error={dateError(from)}>
              <DateInput
                value={from}
                min={semester?.startsOn}
                max={toDate ?? semester?.endsOn}
                onChange={(value) => change({ from: value })}
              />
            </Field>
            <Field label="До" error={dateError(to) ?? (wrongPeriod ? 'Дата «До» раніша за «Від»' : null)}>
              <DateInput
                value={to}
                min={fromDate ?? semester?.startsOn}
                max={semester?.endsOn}
                onChange={(value) => change({ to: value })}
              />
            </Field>
          </div>
        ) : null}
      </div>
      <StaleNote queries={[orders]} what="архів" />
      <DataTable
        caption="Опубліковані розпорядження"
        columns={columns}
        rows={orders.data?.items}
        getRowId={(row) => row.id}
        loading={orders.isPending || orders.isPlaceholderData}
        error={failedToLoad(orders) ? orders.error : undefined}
        onRetry={() => void orders.refetch()}
        onRowClick={open}
        selectedRowId={selectedId}
        skeletonRows={4}
        rowActions={(row) => (
          <RowActions
            rowLabel={`розпорядження №${row.number ?? '—'}`}
            actions={[
              { label: 'Переглянути', icon: <Eye aria-hidden="true" />, onSelect: () => open(row) },
              // імпортоване паперове розпорядження — лише текст: файлів у сервісі документів немає
              ...(row.imported
                ? [
                    {
                      label: 'Видалити імпортоване',
                      icon: <Trash2 aria-hidden="true" />,
                      onSelect: () => void deleteImported(row),
                      separatorBefore: true,
                      tone: 'danger' as const,
                    },
                  ]
                : [
                    { label: 'Завантажити DOCX', icon: <FileDown aria-hidden="true" />, onSelect: () => void download(row, 'docx'), separatorBefore: true },
                    { label: 'Завантажити PDF', icon: <FileDown aria-hidden="true" />, onSelect: () => void download(row, 'pdf') },
                    { label: 'Завантажити PNG', icon: <FileDown aria-hidden="true" />, onSelect: () => void download(row, 'png') },
                  ]),
            ]}
          />
        )}
        empty={
          <EmptyState
            size="sm"
            title={filtered ? 'Нічого не знайдено' : 'Опублікованих розпоряджень ще немає'}
            description={
              filtered
                ? nothingFound
                : 'Щойно опублікуєте перше розпорядження семестру, воно зʼявиться тут.'
            }
          />
        }
        pagination={
          orders.data
            ? { page, size: PAGE_SIZE, total: orders.data.total, onPageChange: (next) => change({ page: next }), noun: 'розпоряджень', hideSingle: true }
            : undefined
        }
        density="compact"
      />
    </div>
  );
}
