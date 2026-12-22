import type { OrderDto, OrderItemDto } from '@/api/types';
import { changePairsText } from '@/components/public/changes/change-lesson';

/** «СТП · Кренцін» — одна сторона рядка без висячих розділювачів; кілька підгруп — через кому. */
function side(discipline: string | null, teacher: string | null): string {
  return [discipline, teacher]
    .filter(Boolean)
    .map((part) => (part ?? '').replaceAll('\n', ', '))
    .join(' · ');
}

/** «Вичит.» уже сказано словом «вичитано» у самому рядку: під ним — лише інша причина. */
function reasonOf(item: OrderItemDto): string | null {
  return item.rowType === 'FINISHED' && /^вичит/iu.test(item.reasonText?.trim() ?? '') ? null : item.reasonText;
}

/** Що стало з парою — словами, як читають документ уголос. */
export function OrderRowChange({ item }: { item: Omit<OrderItemDto, 'id'> }) {
  const before = side(item.fromDiscipline, item.fromTeacher);
  const after = side(item.toDiscipline, item.toTeacher);
  switch (item.rowType) {
    case 'CANCELLATION':
      return (
        <>
          {before ? <s className="text-muted decoration-[var(--fill-cancel)]">{before}</s> : null} <span className="font-[650] text-cancel">пари не буде</span>
        </>
      );
    case 'ADDITIONAL':
      return (
        <>
          <span className="text-add">Додатково:</span> <span className="font-[650] text-primary">{after}</span>
        </>
      );
    case 'AS_SCHEDULED':
      return (
        <>
          <span className="text-secondary">За розкладом</span>
          {after ? (
            <>
              {' '}
              → <span className="font-[650] text-primary">{after}</span>
            </>
          ) : null}
        </>
      );
    case 'MERGE_SUBGROUPS':
      return (
        <>
          {before ? <s className="text-muted">{before}</s> : null} →{' '}
          <span className="font-[650] text-primary">
            обидві підгрупи: {after || '—'}
          </span>
        </>
      );
    // блок пар відбудеться: коледж друкує його в лівих комірках, хоч нічого й не замінює, тож не закреслюємо
    // (ліворуч інше заняття чи «ДОДАТКОВО» буває лише в паперових розпорядженнях: там кілька пар — завжди блок)
    case 'BLOCK':
      return (
        <>
          {before && after && before.toUpperCase() !== 'ДОДАТКОВО' ? (
            <>
              <s className="text-muted">{before}</s> <span className="text-muted">→</span>{' '}
            </>
          ) : null}
          <span className="text-secondary">Блок пар:</span> <span className="font-[650] text-primary">{after || before || '—'}</span>
        </>
      );
    case 'FINISHED':
      return (
        <>
          {before ? <s className="text-muted">{before}</s> : null}{' '}
          {after ? (
            <>
              <span className="text-secondary">вичитано →</span> <span className="font-[650] text-primary">{after}</span>
            </>
          ) : (
            <span className="font-[650] text-cancel">вичитано, пари не буде</span>
          )}
        </>
      );
    // пара лишається, інша лише аудиторія
    case 'ROOM_CHANGE':
      return (
        <>
          <span className="text-secondary">Інша аудиторія:</span> <span className="font-[650] text-primary">{after || before || 'пара за розкладом'}</span>
        </>
      );
    case 'REPLACEMENT':
      return (
        <>
          {before ? <s className="text-muted">{before}</s> : null}
          {before ? <span className="text-muted"> → </span> : null}
          <span className="font-[650] text-primary">{after || '—'}</span>
        </>
      );
  }
}

/**
 * Рядки розпорядження для телефона: аркуш A4 у 360 px має текст 6–7 px, тож ті самі рядки — читабельним
 * списком: «4КІ1, 2 пара», «~~СТП · Кренцін~~ → НДКС · Непийвода», «Зв.зам. · ауд. 6».
 */
export function OrderRows({ order }: { order: OrderDto }) {
  return (
    <div className="flex flex-col gap-4">
      {order.items.length > 0 ? (
        <ul aria-label="Рядки розпорядження" className="flex flex-col divide-y divide-[var(--border-color-separator)]">
          {order.items.map((item) => (
            <li key={item.id} className="flex flex-col gap-0.5 py-3">
              <span className="text-caption font-semibold text-secondary">
                <span className="figures">{item.groupCode}</span>, <span className="figures">{changePairsText(item.pairLabel)}</span>
              </span>
              <span className="text-cell">
                <OrderRowChange item={item} />
              </span>
              {reasonOf(item) || item.roomText ? (
                <span className="text-caption text-muted">
                  {[reasonOf(item), item.roomText ? `ауд. ${item.roomText.replaceAll('\n', ', ')}` : null].filter(Boolean).join(' · ')}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {order.roomChanges.length > 0 ? (
        <section aria-label="Заміна аудиторій" className="flex flex-col gap-1">
          {/* на сторінці рядки йдуть одразу під h1 «Розпорядження», тож рівень 2, без пропуску */}
          <h2 className="text-ui font-[650] text-secondary">Заміна аудиторій</h2>
          <ul className="flex flex-col divide-y divide-[var(--border-color-separator)]">
            {order.roomChanges.map((item) => (
              <li key={item.id} className="py-2.5 text-ui text-primary">
                <span className="figures">{item.groupCode}</span>, <span className="figures">{changePairsText(item.pairLabel)}</span> — ауд.{' '}
                <span className="font-[650]">{(item.roomText ?? '—').replaceAll('\n', ', ')}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {order.notes.length > 0 ? (
        <div className="flex flex-col gap-1 text-ui font-semibold text-primary">
          {order.notes.map((note, index) => (
            <p key={`${index}-${note}`}>{note}</p>
          ))}
        </div>
      ) : null}
    </div>
  );
}
