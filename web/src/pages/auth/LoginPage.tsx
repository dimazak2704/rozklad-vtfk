import { LogIn } from 'lucide-react';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { isSilentRenewError, loginErrorText } from '@/auth/authErrors';
import { isSafeReturnPath, postLoginPath } from '@/auth/postLogin';
import { clearRejectedToken } from '@/auth/rejectedToken';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { Button } from '@/components/ui/Button';
import { AuthCard, AuthFooter, AuthTitle } from './AuthCard';
import { AuthTransition } from './AuthTransition';
import { useSlowTransition } from './useSlowTransition';

/**
 * Вхід для викладачів і диспетчерів (UI.md: «/login → сервіс входу»). Сторінка лише готує PKCE і одразу веде
 * на сторінку входу коледжу /auth/login, тож показує мить переходу в тій самій картці, що й сторінка входу коледжу.
 * Якщо перехід затягнувся (понад 3 с) — пропонує спробувати ще раз; якщо сервер входу недоступний — пояснює.
 * Після повернення диспетчер потрапляє в /admin, викладач — у /me, або на сторінку, з якої прийшли.
 */
export default function LoginPage() {
  const { status, roles, signIn, error } = useCurrentUser();
  const [params] = useSearchParams();
  const returnTo = params.get('returnTo');
  const safeReturn = isSafeReturnPath(returnTo) ? returnTo : undefined;
  // сервер двічі поспіль не прийняв вхід: не відкриваємо сторінку входу по колу, а пояснюємо і чекаємо кнопки
  const rejected = params.get('rejected') === '1';
  const [failure, setFailure] = useState<string | null>(
    rejected ? 'Сервер не прийняв ваш вхід навіть після повторного входу. Можливо, змінилися налаштування входу коледжу.' : null,
  );
  // після такої відмови «увійшов» — лише памʼять вкладки: назад у розділ не ведемо, бо він знову поверне сюди
  const signedIn = status === 'authenticated' && !rejected;
  const [attempt, setAttempt] = useState(0);
  const started = useRef(rejected ? 0 : -1);

  // поки сторінка входу не відкрилася, а помилки немає — чекаємо; затягнулося — пропонуємо ще раз
  const slow = useSlowTransition(!failure && !signedIn, attempt);

  const begin = useEffectEvent(() => {
    signIn(safeReturn).catch((cause: unknown) => setFailure(loginErrorText(cause)));
  });

  useEffect(() => {
    // один запуск на спробу (StrictMode у dev викликає ефект двічі)
    if (status === 'loading' || signedIn || started.current === attempt) return;
    started.current = attempt;
    begin();
  }, [status, signedIn, attempt]);

  if (signedIn) return <Navigate to={postLoginPath(roles, safeReturn)} replace />;

  // збій фонового тихого оновлення — не причина показувати помилку на сторінці входу
  const problem = failure ?? (error && !isSilentRenewError(error) ? loginErrorText(error) : null);
  const retry = () => {
    clearRejectedToken();
    setFailure(null);
    setAttempt((value) => value + 1);
  };

  if (!problem) {
    return (
      <AuthTransition
        fullScreen
        text="Відкриваємо сторінку входу…"
        slow={
          slow ? (
            <>
              <p className="text-ui text-secondary">Сторінка входу відкривається довше, ніж зазвичай.</p>
              <Button variant="secondary" size="sm" iconStart={<LogIn aria-hidden="true" className="size-4" />} onClick={retry}>
                Спробувати ще раз
              </Button>
            </>
          ) : null
        }
      />
    );
  }

  return (
    <AuthCard fullScreen footer={<AuthFooter />}>
      <AuthTitle>Сторінка входу не відкрилася</AuthTitle>
      <p role="alert" className="mt-2 text-ui text-pretty text-secondary">
        {problem} Перевірте, чи працює сервер входу, і спробуйте ще раз.
      </p>
      <Button variant="primary" size="lg" className="mt-6 w-full" iconStart={<LogIn aria-hidden="true" className="size-4" />} onClick={retry}>
        Спробувати ще раз
      </Button>
    </AuthCard>
  );
}
