import { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router';
import { callbackErrorText, hasCallbackParams } from '@/auth/authErrors';
import { openAfterLogin, postLoginPath, returnToFromState } from '@/auth/postLogin';
import { rolesFromAccessToken } from '@/auth/roles';
import { useAuthState } from '@/auth/auth-state';
import { loadAuth } from '@/auth/session';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { BrandMark } from '@/components/shell/Wordmark';
import { Button } from '@/components/ui/Button';
import { AuthTransition } from './AuthTransition';
import { useSlowTransition } from './useSlowTransition';

/**
 * Повернення зі сторінки входу коледжу. Обмін коду на токени робить AuthProvider, а він же веде далі
 * (див. src/app/App.tsx). Тут — мить очікування (знак, рядок і кільце; затягнулося понад 3 с — можна почати
 * вхід знову) і зрозуміла помилка. Стару адресу повернення
 * (кнопка «Назад» після входу) AuthProvider не може обробити вдруге й лишає користувача
 * «невідомим», хоча сесія в цій вкладці є: тоді відкриваємо сторінку за роллю, а не помилку.
 * Адресу без даних входу (`code`/`error` + `state`) AuthProvider не обробляє і помилки не дає:
 * без перевірки нижче сторінка вічно показувала б «Завершуємо вхід…».
 */
export default function AuthCallbackPage() {
  const { status, roles, error, signIn } = useCurrentUser();
  // сторінка, з якої почали вхід: AuthProvider веде туди сам, і ця сторінка не має перебити його своїм маршрутом
  const returnTo = returnToFromState(useAuthState()?.auth?.user?.state);
  const [storedChecked, setStoredChecked] = useState(false);
  const { search, hash } = useLocation();
  // відкрито /login/callback без даних входу (закладка, ручний перехід): завершувати нічого
  const nothingToFinish = status === 'anonymous' && !error && !hasCallbackParams(search, hash);
  const failed = Boolean(error && storedChecked) || nothingToFinish;
  const slow = useSlowTransition(status !== 'authenticated' && !failed);

  useEffect(() => {
    if (!error || status === 'authenticated') return;
    let active = true;
    loadAuth()
      .then(({ userManager }) => userManager.getUser())
      .then((user) => {
        if (!active) return;
        if (user && !user.expired) openAfterLogin(postLoginPath(rolesFromAccessToken(user.access_token)));
        else setStoredChecked(true);
      })
      .catch(() => active && setStoredChecked(true));
    return () => {
      active = false;
    };
  }, [error, status]);

  if (status === 'authenticated') return <Navigate to={postLoginPath(roles, returnTo)} replace />;

  if (failed) {
    const text = error
      ? `${callbackErrorText(error, search)} Почніть вхід ще раз — зазвичай це допомагає.`
      : 'Ця сторінка лише завершує вхід, а даних входу в адресі немає. Почніть вхід ще раз.';
    return (
      <section role="alert" className="mx-auto flex min-h-dvh w-full max-w-sm flex-col items-center justify-center gap-4 px-4 text-center">
        <BrandMark size={40} />
        <h1 className="text-title font-semibold text-primary">Вхід не завершився</h1>
        <p className="text-ui text-balance text-secondary">{text}</p>
        <Button variant="primary" onClick={() => void signIn()}>
          Увійти ще раз
        </Button>
      </section>
    );
  }

  return (
    <AuthTransition
      fullScreen
      text="Завершуємо вхід…"
      slow={
        slow ? (
          <>
            <p className="text-caption text-muted">Вхід завершується довше, ніж зазвичай.</p>
            <Button variant="secondary" size="sm" onClick={() => void signIn()}>
              Почати вхід знову
            </Button>
          </>
        ) : null
      }
    />
  );
}
