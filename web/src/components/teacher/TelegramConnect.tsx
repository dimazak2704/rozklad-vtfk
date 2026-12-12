import type { Uuid } from '@/api/types';
import { TelegramLink } from '../notifications/TelegramLink';

/**
 * Telegram викладача на «Мій розклад» і «Сповіщення»: тонка обгортка над спільним `TelegramLink` (той самий
 * компонент — у профілі викладача й студента). `allowUnlink` — показати, чий Telegram привʼязано, і дати його
 * відвʼязати (сторінка «Сповіщення»); на «Мій розклад» лише стан.
 */
export function TelegramConnect({ teacherId, allowUnlink = false }: { teacherId: Uuid; allowUnlink?: boolean }) {
  return <TelegramLink audience="TEACHER" teacherId={teacherId} allowUnlink={allowUnlink} />;
}
