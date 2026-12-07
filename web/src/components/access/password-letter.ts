import type { AccessDto, PasswordLinkDto } from '@/api/access';
import { formatInstant } from '@/lib/date';

const SUBJECT = 'Доступ до «Розкладу ВТФК»';

/**
 * Лист із посиланням для пароля, який адміністратор надсилає зі своєї пошти (`mailto:`). Посилання не йде
 * на жоден сервер: його бачать лише поштова програма адміністратора й адресат.
 */
export function passwordLetterBody(access: Pick<AccessDto, 'username'>, link: PasswordLinkDto): string {
  const login = access.username
    ? `Ваш логін: ${access.username}.`
    : 'Логін ви виберете самі на сторінці за посиланням.';
  return [
    'Добрий день!',
    '',
    'Вам надано доступ до «Розкладу ВТФК». Щоб задати пароль, відкрийте посилання:',
    link.url,
    '',
    `${login} Посилання спрацює один раз і діє до ${formatInstant(link.expiresAt)}.`,
    'Якщо ця адреса — пошта Google коледжу, можна також входити через Google.',
  ].join('\n');
}

export function passwordLetterHref(access: Pick<AccessDto, 'email' | 'username'>, link: PasswordLinkDto): string {
  const query = `subject=${encodeURIComponent(SUBJECT)}&body=${encodeURIComponent(passwordLetterBody(access, link))}`;
  // «@» лишаємо як є: не всі поштові програми розкодовують %40 в адресі
  const to = encodeURIComponent(access.email ?? '').replace(/%40/g, '@');
  return `mailto:${to}?${query}`;
}
