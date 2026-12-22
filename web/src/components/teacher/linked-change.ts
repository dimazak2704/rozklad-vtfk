/** Посилання з листа `/me?change={id}`: що сказати, коли запит уже не чекає відповіді. */
import type { ChangeDto, IsoDate, Uuid } from '@/api/types';
import { changeWords } from '@/lib/change-words';
import { awaitingAnswer, changeStatusBadge, changeTitle, upcomingChanges } from './change-text';

export type LinkedChange =
  /** Ще чекає відповіді: картку підсвічують і прокручують «Запити на заміну». */
  | { kind: 'waiting' }
  /** Уже в «Моїх замінах»: прокрутити до рядка, підсвітити й одним рядком сказати, що відповідати не треба. */
  | { kind: 'listed'; change: ChangeDto; message: string; description: string }
  /** На сторінці її немає (відмовився, скасовано, минула, не знайдено): лише один рядок про це. */
  | { kind: 'gone'; message: string; description?: string };

/**
 * Стан заміни за посиланням із листа чи нагадування. Людина, що відкрила лист пізніше, не має гадати,
 * чому картки немає: або рядок у «Моїх замінах» з його станом, або одне речення, що сталося із запитом.
 */
export function linkedChange(changes: readonly ChangeDto[], id: Uuid, today: IsoDate): LinkedChange {
  if (awaitingAnswer(changes, today).some((c) => c.id === id)) return { kind: 'waiting' };
  const change = changes.find((c) => c.id === id);
  if (!change) {
    return { kind: 'gone', message: 'Цього запиту вже немає', description: 'Можливо, диспетчер його скасував або передав іншому викладачу.' };
  }
  const title = changeTitle(change, today);
  const words = changeWords(change.kind);
  if (upcomingChanges(changes, today).some((c) => c.id === id)) {
    const status = changeStatusBadge(change);
    return {
      kind: 'listed',
      change,
      message: 'Цей запит уже не чекає відповіді',
      description: status ? `${title}: ${status.label.toLocaleLowerCase('uk')}` : title,
    };
  }
  if (change.status === 'DECLINED') return { kind: 'gone', message: `Ви вже відмовилися від ${words.masculine ? 'цього' : 'цієї'} ${words.genitive}`, description: title };
  if (change.status === 'CANCELLED') return { kind: 'gone', message: `${words.masculine ? 'Цей' : 'Цю'} ${words.accusative} скасовано`, description: `${title}. Відповідати не потрібно.` };
  if (change.status === 'CONFIRMED' || change.status === 'APPLIED') {
    const name = words.title.toLocaleLowerCase('uk');
    return { kind: 'gone', message: words.masculine ? `Цей ${name} уже минув` : `Ця ${name} вже минула`, description: title };
  }
  return { kind: 'gone', message: 'Цей запит уже не чекає відповіді', description: title };
}
