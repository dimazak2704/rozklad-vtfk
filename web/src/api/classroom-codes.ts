/**
 * Коди помилок класів, на які сторінка відповідає по-своєму. Окремо від `api/classroom.ts`, щоб модель і мок їх
 * читали без клієнта API (той тягне налаштування входу, яких немає в node-тестах).
 */
export const CLASSROOM_RATE_LIMITED = 'CLASSROOM_RATE_LIMITED';
export const CLASSROOM_UNAVAILABLE = 'CLASSROOM_UNAVAILABLE';
export const CLASSROOM_GRANT_REQUIRED = 'CLASSROOM_GRANT_REQUIRED';
