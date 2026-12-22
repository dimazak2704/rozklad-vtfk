import { describe, expect, it } from 'vitest';
import { kindFilterOptions } from './labels';

const values = (telegram: boolean, selected: Parameters<typeof kindFilterOptions>[1] = 'ALL') =>
  kindFilterOptions(telegram, selected).map((option) => option.value);

describe('фільтр «Вид листа» в журналі', () => {
  it('без Telegram-бота не пропонує листів, які бувають лише з ним', () => {
    expect(values(false)).not.toContain('SECURITY_TELEGRAM_RELINKED');
    expect(values(false)).not.toContain('TEACHER_UNREACHABLE');
    expect(values(false)).toContain('TEACHER_NO_EMAIL');
    expect(values(false)).toContain('TEST');
  });

  it('з ботом — усі види', () => {
    expect(values(true)).toContain('SECURITY_TELEGRAM_RELINKED');
    expect(values(true)).toContain('TEACHER_UNREACHABLE');
  });

  it('вид, уже вибраний посиланням, лишається у списку, щоб фільтр не показував порожнє поле', () => {
    expect(values(false, 'TEACHER_UNREACHABLE')).toContain('TEACHER_UNREACHABLE');
    expect(values(false, 'TEACHER_UNREACHABLE')).not.toContain('SECURITY_TELEGRAM_RELINKED');
  });
});
