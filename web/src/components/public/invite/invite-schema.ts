import { z } from 'zod';

/** Логін: латинські малі літери, цифри, «.», «-», «_»; першою — літера (так само перевіряє сервер). */
export const USERNAME_PATTERN = /^[a-z][a-z0-9._-]*$/;

/** Літера будь-якої абетки, зокрема кирилиця. */
const LETTER = /\p{L}/u;
/** Десяткова цифра (як `Character.isDigit` у сервісі входу). */
const DIGIT = /\p{Nd}/u;
/** Символ: не літера, не цифра, не пробіл і не керівний знак (`-`, `!`, `_`, `№`, емодзі). */
const SYMBOL = /[^\p{L}\p{Nd}\s\p{Cc}]/u;

/** Довжина пароля, як у сервісі входу (OWASP ASVS 2.1.1): від 8 до 64 символів. */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 64;

/** Довжина в символах, а не в одиницях UTF-16: емодзі — один символ, як у сервісі входу. */
export function passwordLength(value: string): number {
  return [...value].length;
}

export interface PasswordRule {
  id: 'length' | 'letter' | 'digit' | 'symbol';
  label: string;
  test: (value: string) => boolean;
}

/** Вимоги до нового пароля для живого списку під полем (той самий набір, що в `PasswordPolicy`). */
export function passwordRules(min: number = PASSWORD_MIN): readonly PasswordRule[] {
  return [
    { id: 'length', label: `щонайменше ${min} символів`, test: (value) => passwordLength(value) >= min },
    { id: 'letter', label: 'хоча б одна літера', test: (value) => LETTER.test(value) },
    { id: 'digit', label: 'хоча б одна цифра', test: (value) => DIGIT.test(value) },
    { id: 'symbol', label: 'хоча б один символ, наприклад - ! _ або №', test: (value) => SYMBOL.test(value) },
  ];
}

export const PASSWORD_RULES = passwordRules();

/** Поле нового пароля: довжина в символах і склад, як у сервісі входу. */
export function newPasswordField(min: number = PASSWORD_MIN, max: number = PASSWORD_MAX) {
  return z
    .string()
    .refine((value) => passwordLength(value) >= min, `Щонайменше ${min} символів`)
    .refine((value) => passwordLength(value) <= max, `Не більше ${max} символів`)
    .regex(LETTER, 'Додайте хоча б одну літеру')
    .regex(DIGIT, 'Додайте хоча б одну цифру')
    .regex(SYMBOL, 'Додайте хоча б один символ, наприклад - ! _ або №');
}

const usernameField = z
  .string()
  .trim()
  .min(3, 'Щонайменше 3 символи')
  .max(32, 'Не більше 32 символів')
  .regex(/^[a-z]/, 'Почніть з латинської малої літери')
  .regex(USERNAME_PATTERN, 'Лише латинські малі літери, цифри, крапка, дефіс і підкреслення');

function credentialsSchema(username: z.ZodType<string, string>): z.ZodType<InviteFormValues, InviteFormValues> {
  return z
    .object({ username, password: newPasswordField(), confirm: z.string().min(1, 'Повторіть пароль') })
    .refine((values) => values.password === values.confirm, { path: ['confirm'], error: 'Паролі не збігаються' });
}

export const inviteSchema = credentialsSchema(usernameField);

/** Обліковий запис з e-mail: людина входить за адресою, логін не питаємо (сервер має свій). */
export const passwordOnlySchema = credentialsSchema(z.string());

/** Поля форми; з e-mail `username` лишається порожнім і на сервер не йде. */
export interface InviteFormValues {
  username: string;
  password: string;
  confirm: string;
}
