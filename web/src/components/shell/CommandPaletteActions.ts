/**
 * Швидкі дії палітри (ROADMAP P-06): те, що викладач робить між парами, і підключення Telegram. Чиста функція від
 * ролі, сьогоднішніх пар (`GET /api/me/journal/today`) і стану Telegram — так її легко перевірити без React.
 */
import { MessageCircle, NotebookTabs, UserCheck, type LucideIcon } from 'lucide-react';
import type { JournalTodayDto, TodayPairDto } from '@/api/attendance';

export interface QuickAction {
  id: 'attendance-now' | 'next-journal' | 'telegram';
  label: string;
  /** Що саме відкриється: «2 пара · 4КІ1 · СТП»; null — без уточнення. */
  sublabel: string | null;
  keywords: readonly string[];
  to: string;
  icon: LucideIcon;
}

export interface QuickActionInput {
  /** Роль TEACHER (перекличка й журнал наступної пари). */
  isTeacher: boolean;
  isStudent: boolean;
  /** Мої пари сьогодні; undefined — ще не прочитано або не викладач. */
  today: JournalTodayDto | undefined;
  /** Бот увімкнено на сервері (`features.telegram`). */
  telegramEnabled: boolean;
  /** Telegram уже привʼязано: тоді дія не потрібна; undefined — стан ще невідомий (дію не показуємо). */
  telegramBound: boolean | undefined;
}

/** «2 пара · 4КІ1, 4КІ2 · СТП». */
export function pairSummary(pair: TodayPairDto): string {
  const groups = [...new Set(pair.lessons.map((lesson) => lesson.group.code))].join(', ');
  return [`${pair.number} пара`, groups, pair.discipline.shortName].filter(Boolean).join(' · ');
}

/** Наступна пара сьогодні: найближча NEXT, інакше перша з пізніших. */
export function nextPair(today: JournalTodayDto | undefined): TodayPairDto | null {
  const pairs = today?.pairs ?? [];
  return pairs.find((pair) => pair.state === 'NEXT') ?? pairs.find((pair) => pair.state === 'LATER') ?? null;
}

export function quickActions(input: QuickActionInput): QuickAction[] {
  const actions: QuickAction[] = [];
  if (input.isTeacher) {
    const current = input.today?.pairs.find((pair) => pair.state === 'CURRENT' && pair.lessons.length > 0);
    actions.push({
      id: 'attendance-now',
      label: 'Відмітити присутність на поточній парі',
      sublabel: current ? pairSummary(current) : input.today ? 'Зараз пари немає: відкриється наступна' : null,
      keywords: ['перекличка', 'присутність', 'пропуски', 'н', 'відмітити'],
      to: current ? `/me/journal/now?columnId=${encodeURIComponent(current.lessons[0]!.columnId)}` : '/me/journal/now',
      icon: UserCheck,
    });
    const next = nextPair(input.today);
    if (next && next.lessons.length > 0) {
      actions.push({
        id: 'next-journal',
        label: 'Відкрити журнал наступної пари',
        sublabel: pairSummary(next),
        keywords: ['журнал', 'наступна пара', 'оцінки'],
        to: `/me/journal/${encodeURIComponent(next.lessons[0]!.gradebookId)}`,
        icon: NotebookTabs,
      });
    }
  }
  if (input.telegramEnabled && input.telegramBound === false && (input.isTeacher || input.isStudent)) {
    actions.push({
      id: 'telegram',
      label: 'Підключити Telegram',
      sublabel: input.isStudent ? 'Оцінки й заміни в особистий чат' : 'Запити на заміну в Telegram',
      keywords: ['телеграм', 'бот', 'сповіщення', 'telegram'],
      to: input.isStudent ? '/s/profile' : '/me/profile',
      icon: MessageCircle,
    });
  }
  return actions;
}
