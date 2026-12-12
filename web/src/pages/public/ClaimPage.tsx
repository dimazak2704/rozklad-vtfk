import { CircleExclamationPoint } from 'lucide-react';
import { useEffect, useEffectEvent, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { cancelClaim, displayClaimCode, goneState, normaliseClaimCode, startClaim, type ClaimStartDto } from '@/api/claims';
import { isApiError } from '@/api/errors';
import { STUDENT_HOME } from '@/auth/postLogin';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { OpenInBrowser } from '@/components/auth/OpenInBrowser';
import { takeFragmentCode } from '@/components/claims/claim-fragment';
import { GoogleG } from '@/components/claims/GoogleG';
import { BrandMark } from '@/components/shell/Wordmark';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { Input } from '@/components/ui/Input';
import { formatInstant } from '@/lib/date';
import { detectInAppBrowser } from '@/lib/inAppBrowser';

type Step =
  | { kind: 'enter'; error?: string; note?: string }
  | { kind: 'checking' }
  | { kind: 'confirm'; claim: ClaimStartDto }
  | { kind: 'leaving'; claim: ClaimStartDto };

/** Текст відмови сервісу входу; detail сервера вже український, тут — лише уточнення за станом коду. */
function refusalText(error: unknown): string {
  if (!isApiError(error)) return 'Щось пішло не так. Спробуйте ще раз.';
  if (error.kind === 'network' || error.kind === 'timeout') return 'Немає звʼязку із сервером. Перевірте інтернет і спробуйте ще раз.';
  if (error.status === 410) {
    const state = goneState(error);
    if (state === 'USED') return 'Цим кодом уже скористалися. Якщо це були ви, просто увійдіть через Google.';
    if (state === 'EXPIRED') return 'Термін дії коду минув. Попросіть новий у куратора або в навчальній частині.';
    if (state === 'REVOKED') return 'Цей код відкликали. Попросіть новий у куратора або в навчальній частині.';
  }
  return error.message;
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[25rem] flex-col px-4 pt-[max(2.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:justify-center">
      <div className="flex flex-col gap-6">
        <BrandMark size={40} draw />
        {children}
      </div>
      <p className="mt-auto pt-10 text-caption text-muted sm:mt-10">
        <Link to="/" className="underline-offset-4 hover:text-primary hover:underline">
          ← До розкладу
        </Link>
        <span aria-hidden="true"> · </span>
        Вінницький технічний фаховий коледж
      </p>
    </main>
  );
}

/**
 * Перший вхід студента за кодом з листка (ROADMAP 1-3b, DEC-34): `/claim#КОД` з QR-коду або код, набраний вручну.
 * Сервіс входу перевіряє код і запамʼятовує його в сесії цього браузера; студент підтверджує, що листок його
 * («Ви — Прізвище І. з 4КІ1?»), і йде на вхід через Google, після якого відкривається кабінет. Код зникає з адреси
 * одразу після читання.
 */
export default function ClaimPage() {
  const [fromLink] = useState(() => takeFragmentCode());
  const { status, user } = useCurrentUser();
  const [value, setValue] = useState(() => (fromLink ? displayClaimCode(fromLink) : ''));
  const inApp = useMemo(() => detectInAppBrowser(), []);
  const [stayHere, setStayHere] = useState(false);
  // вбудоване вікно Telegram чи Instagram: Google звідти не пускає, тож спершу пропонуємо браузер (ROADMAP §5.6)
  const offerBrowser = inApp.kind !== null && !stayHere;
  const [step, setStep] = useState<Step>(() =>
    normaliseClaimCode(fromLink) && inApp.kind === null ? { kind: 'checking' } : { kind: 'enter' },
  );
  const started = useRef(false);

  const check = async (code: string) => {
    setStep({ kind: 'checking' });
    try {
      const claim = await startClaim(code);
      setStep({ kind: 'confirm', claim });
    } catch (error) {
      setStep({ kind: 'enter', error: refusalText(error) });
    }
  };

  const checkFromLink = useEffectEvent(() => {
    const code = normaliseClaimCode(fromLink);
    if (code) void check(code);
  });

  useEffect(() => {
    // один запит на відкриття (StrictMode у dev викликає ефект двічі); у вбудованому вікні — лише після «Продовжити тут»
    if (started.current || offerBrowser) return;
    started.current = true;
    checkFromLink();
  }, [offerBrowser]);

  const checkNewLink = useEffectEvent(() => {
    const raw = takeFragmentCode();
    if (!raw) return;
    setValue(displayClaimCode(raw));
    const code = normaliseClaimCode(raw);
    if (code) void check(code);
    else setStep({ kind: 'enter', error: 'Код має 10 символів: літери й цифри, наприклад 7KD2M-QX4PA.' });
  });

  useEffect(() => {
    // повторне сканування QR, поки /claim уже відкрита: браузер лише міняє фрагмент, без перезавантаження
    const onHash = () => checkNewLink();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  if (status === 'authenticated') {
    return (
      <Frame>
        <h1 className="text-headline font-semibold text-balance text-primary">Ви вже увійшли</h1>
        <p className="text-body text-secondary">
          Цей браузер уже увійшов як <span className="font-[650] text-primary">{user?.name ?? 'користувач'}</span>. Код з
          листка потрібен лише для першого входу студента. Щоб скористатися ним, спершу вийдіть з облікового запису.
        </p>
        <Link to={STUDENT_HOME} className="self-start text-ui font-[650] text-accent underline-offset-4 hover:underline">
          До кабінету
        </Link>
      </Frame>
    );
  }

  if (offerBrowser) {
    // код уже прибрано з адреси: у посиланні для браузера він знову у фрагменті, який не йде на сервер. Android-intent
    // фрагмент не переносить — тоді студент набере код з листка вручну
    const code = normaliseClaimCode(fromLink);
    const href = `${window.location.origin}/claim${code ? `#${code}` : ''}`;
    return <OpenInBrowser info={inApp} href={href} onContinue={() => setStayHere(true)} title="Вхід за кодом" />;
  }

  if (step.kind === 'confirm' || step.kind === 'leaving') {
    return <Confirm step={step} onDecline={() => {
      void cancelClaim().catch(() => undefined);
      setValue('');
      setStep({ kind: 'enter', note: 'Тоді цей листок не ваш. Поверніть його куратору або в навчальну частину, а свій код введіть тут.' });
    }} onAccept={(claim) => setStep({ kind: 'leaving', claim })} onFail={(claim) => setStep({ kind: 'confirm', claim })} />;
  }

  return (
    <Frame>
      <div className="flex flex-col gap-2">
        <h1 className="text-headline font-semibold text-balance text-primary">Вхід за кодом</h1>
        <p className="text-body text-secondary">Код надруковано на листку від куратора. Після нього ви ввійдете через Google і побачите свій розклад, оцінки й пропуски.</p>
      </div>
      <CodeForm
        value={value}
        onChange={setValue}
        busy={step.kind === 'checking'}
        error={step.kind === 'enter' ? step.error : undefined}
        note={step.kind === 'enter' ? step.note : undefined}
        onSubmit={(code) => void check(code)}
      />
    </Frame>
  );
}

interface CodeFormProps {
  value: string;
  onChange: (value: string) => void;
  busy: boolean;
  error?: string;
  note?: string;
  onSubmit: (code: string) => void;
}

function CodeForm({ value, onChange, busy, error, note, onSubmit }: CodeFormProps) {
  const noteId = useId();
  const [localError, setLocalError] = useState<string | null>(null);
  const shown = localError ?? error;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const code = normaliseClaimCode(value);
    if (!code) {
      setLocalError('Код має 10 символів: літери й цифри, наприклад 7KD2M-QX4PA.');
      return;
    }
    setLocalError(null);
    onSubmit(code);
  };

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4" aria-busy={busy}>
      {note ? (
        <p id={noteId} role="status" className="text-ui text-secondary">
          {note}
        </p>
      ) : null}
      <Field label="Код з листка" hint="10 літер і цифр, як надруковано" error={shown}>
        <Input
          value={value}
          onChange={(event) => {
            setLocalError(null);
            onChange(displayClaimCode(event.target.value));
          }}
          // вставлений код з пробілами чи в нижньому регістрі приводимо до вигляду листка
          onPaste={(event) => {
            const pasted = event.clipboardData.getData('text');
            if (!pasted) return;
            event.preventDefault();
            setLocalError(null);
            onChange(displayClaimCode(pasted.replace(/\s/g, '')));
          }}
          inputMode="text"
          autoCapitalize="characters"
          autoComplete="one-time-code"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          maxLength={11}
          size="lg"
          className="figures h-14 text-center text-[1.5rem] tracking-[0.14em] uppercase"
          aria-describedby={note ? noteId : undefined}
        />
      </Field>
      <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy} loadingText="Перевіряємо код…">
        Далі
      </Button>
    </form>
  );
}

interface ConfirmProps {
  step: { kind: 'confirm' | 'leaving'; claim: ClaimStartDto };
  onAccept: (claim: ClaimStartDto) => void;
  onFail: (claim: ClaimStartDto) => void;
  onDecline: () => void;
}

function Confirm({ step, onAccept, onFail, onDecline }: ConfirmProps) {
  const { signIn } = useCurrentUser();
  const [failure, setFailure] = useState<string | null>(null);
  const { claim } = step;

  const accept = () => {
    setFailure(null);
    onAccept(claim);
    signIn(STUDENT_HOME).catch(() => {
      setFailure('Сторінка входу не відкрилася. Перевірте інтернет і спробуйте ще раз.');
      onFail(claim);
    });
  };

  return (
    <Frame>
      <div className="flex flex-col gap-3">
        <p className="text-body text-secondary">Код правильний. Перевірте, чи це ваш листок:</p>
        <h1 className="text-headline font-semibold text-balance text-primary">
          Ви — <span className="whitespace-nowrap">{claim.studentHint}</span>
          {claim.groupCode ? (
            <>
              {' '}з <span className="figures whitespace-nowrap">{claim.groupCode}</span>
            </>
          ) : null}
          ?
        </h1>
        <p className="text-caption text-muted">
          Код діє до <span className="figures">{formatInstant(claim.expiresAt)}</span> і спрацює лише один раз.
        </p>
      </div>
      <div className="flex flex-col gap-3">
        <Button
          variant="primary"
          size="lg"
          className="h-12 w-full"
          iconStart={<GoogleG />}
          loading={step.kind === 'leaving'}
          loadingText="Відкриваємо Google…"
          onClick={accept}
        >
          Так, увійти через Google
        </Button>
        <p className="text-caption text-muted">Увійдіть корпоративною поштою коледжу.</p>
        {failure ? (
          <p role="alert" className="flex items-start gap-2 text-ui text-danger">
            <CircleExclamationPoint aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {failure}
          </p>
        ) : null}
        <Button variant="ghost" size="lg" className="w-full" disabled={step.kind === 'leaving'} onClick={onDecline}>
          Ні, це не я
        </Button>
      </div>
    </Frame>
  );
}
