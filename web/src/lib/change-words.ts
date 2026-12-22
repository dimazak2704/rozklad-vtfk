import type { ChangeKind, LessonViewKind } from '@/api/types';

/** Як назвати зміну викладачеві в реченні. */
interface ChangeWords {
  title: string;
  accusative: string;
  genitive: string;
  /** Із «цим»/«цією»: «розпорядження з цією заміною». */
  withThis: string;
  /** «Блок» — він, «заміна» й «пара» — вона. */
  masculine: boolean;
  /** 1, 2, 5 — для `countLabel`. */
  count: readonly [string, string, string];
}

const SUBSTITUTION: ChangeWords = {
  title: 'Заміна',
  accusative: 'заміну',
  genitive: 'заміни',
  withThis: 'цією заміною',
  masculine: false,
  count: ['заміна', 'заміни', 'замін'],
};

const ADDITIONAL: ChangeWords = {
  title: 'Додаткова пара',
  accusative: 'додаткову пару',
  genitive: 'додаткової пари',
  withThis: 'цією додатковою парою',
  masculine: false,
  count: ['додаткова пара', 'додаткові пари', 'додаткових пар'],
};

const BLOCK: ChangeWords = {
  title: 'Блок пар',
  accusative: 'блок пар',
  genitive: 'блоку пар',
  withThis: 'цим блоком пар',
  masculine: true,
  count: ['блок пар', 'блоки пар', 'блоків пар'],
};

/** Додаткова пара й блок пар нікого не заміняють, тож «заміною» їх не називаємо — ті самі слова, що й у клітинках розкладу. */
export function changeWords(kind?: ChangeKind | LessonViewKind): ChangeWords {
  if (kind === 'ADDITIONAL') return ADDITIONAL;
  if (kind === 'BLOCK') return BLOCK;
  return SUBSTITUTION;
}

/** Слово для лічильника кількох змін: однакові — своїм іменем, різні разом — «зміни». */
export function changesCountForms(changes: readonly { kind: ChangeKind }[]): ChangeWords['count'] {
  const [first, ...rest] = new Set(changes.map((change) => changeWords(change.kind)));
  return first && rest.length === 0 ? first.count : ['зміна', 'зміни', 'змін'];
}
