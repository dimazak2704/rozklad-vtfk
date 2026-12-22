import type { AccessDto, AccessRole, AccessStatus } from '@/api/access';
import type { StatusKind } from '@/components/ui';

export const ROLE_LABEL: Readonly<Record<AccessRole, string>> = {
  ADMIN: 'Адміністратор',
  DISPATCHER: 'Диспетчер',
  TEACHER: 'Викладач',
};

/**
 * Чим ролі панелі відрізняються (gateway, core і notification: системні розділи диспетчер лише читає).
 * У викладача різниця видна з самої назви.
 */
export const ROLE_HINT: Readonly<Partial<Record<AccessRole, string>>> = {
  DISPATCHER: 'Веде заміни й розклад, системні налаштування лише переглядає.',
  ADMIN: 'Усе, що диспетчер, а також налаштування й доступи.',
};

/** Ролі через кому в сталому порядку: «Адміністратор, викладач», «Диспетчер, викладач». */
export function rolesText(roles: readonly AccessRole[]): string {
  const order: AccessRole[] = ['ADMIN', 'DISPATCHER', 'TEACHER'];
  const text = order.filter((role) => roles.includes(role)).map((role) => ROLE_LABEL[role].toLowerCase()).join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const STATUS_LABEL: Readonly<Record<AccessStatus, string>> = {
  ACTIVE: 'Активний',
  REVOKED: 'Відкликано',
  DISABLED: 'Вимкнено',
};

export const STATUS_KIND: Readonly<Record<AccessStatus, StatusKind>> = {
  ACTIVE: 'done',
  REVOKED: 'rejected',
  DISABLED: 'pending',
};

/** Як людина входить: «Google і пароль», «Google», «пароль»; null — ні пароля, ні привʼязаного Google. */
export function signInText(access: Pick<AccessDto, 'google' | 'hasPassword'>): string | null {
  if (access.google.linked && access.hasPassword) return 'Google і пароль';
  if (access.google.linked) return 'Google';
  if (access.hasPassword) return 'Пароль';
  return null;
}

/** Логін або e-mail — те, що людина вводить на сторінці входу. */
export function loginName(access: Pick<AccessDto, 'username' | 'email'>): string {
  return access.username ?? access.email ?? '';
}

const STATUS_ORDER: Readonly<Record<AccessStatus, number>> = { ACTIVE: 0, DISABLED: 1, REVOKED: 2 };

/**
 * Спершу ті, хто може увійти, потім вимкнені, наприкінці відкликані; всередині — порядок сервера (за іменем).
 * Інакше справжні облікові записи тонули між відкликаними тестовими. Список — увесь, без сторінок, тож
 * сортувати на клієнті можна.
 */
export function sortAccess<T extends Pick<AccessDto, 'status'>>(list: readonly T[]): T[] {
  return list
    .map((access, index) => ({ access, index }))
    .sort((a, b) => STATUS_ORDER[a.access.status] - STATUS_ORDER[b.access.status] || a.index - b.index)
    .map(({ access }) => access);
}

/** Активний викладач без привʼязаного запису викладача: ні «мого розкладу», ні замін у нього не буде. */
export function needsTeacherLink(access: Pick<AccessDto, 'status' | 'roles' | 'teacher'>): boolean {
  return access.status === 'ACTIVE' && access.roles.includes('TEACHER') && !access.teacher;
}
