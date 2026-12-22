import { Search } from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { useDocumentTitle } from '@/components/public/useDocumentTitle';
import { Button } from '@/components/ui/Button';
import { BackLink } from '@/components/ui/PageHeader';
import { buttonClass } from '@/components/ui/styles';
import { canonicalGroupCode } from '@/lib/search';
import { safeDecode } from '@/lib/url';
import { useCommandStore } from '@/stores/commands';

/**
 * Куди веде «‹ …»: на головну свого розділу — панелі диспетчера, кабінету чи публічного розкладу. У панелі й кабінеті
 * людина шукала радше сторінку розділу, ніж розклад групи: палітра там показує саме сторінки, тож і кнопка про них.
 */
function homeOf(pathname: string): { to: string; label: string; search: string; hint: string } {
  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    return { to: '/admin', label: 'Сьогодні', search: 'Знайти сторінку', hint: ' Знайдіть потрібну сторінку пошуком.' };
  }
  if (pathname === '/me' || pathname.startsWith('/me/')) {
    return { to: '/me', label: 'Мій розклад', search: 'Знайти сторінку', hint: ' Знайдіть потрібну сторінку пошуком.' };
  }
  return { to: '/', label: 'Розклад', search: 'Знайти розклад', hint: ' Знайдіть потрібний розклад пошуком.' };
}

/**
 * 404 — одне речення і шлях далі, без велетенського «404». Людина, найімовірніше, шукала розклад:
 * даємо пошук, а якщо в адресі схоже на код групи — пряме посилання на неї. Шлях додому один — на
 * головну свого розділу («‹ Розклад», у панелі — «‹ Сьогодні», у кабінеті — «‹ Мій розклад»).
 */
export default function NotFoundPage() {
  const location = useLocation();
  const home = homeOf(location.pathname);
  const openSearch = useCommandStore((state) => state.setOpen);
  const lastSegment = safeDecode(location.pathname.split('/').filter(Boolean).pop() ?? '');
  const guessedGroup = canonicalGroupCode(lastSegment);
  // і там, де сторінку закриває можливість сервера (FeatureGate): у вкладці — не назва сторінки, якої немає
  useDocumentTitle('Сторінку не знайдено');

  return (
    <section className="flex max-w-xl flex-col gap-4 py-2 sm:py-8">
      <BackLink to={home.to} label={home.label} />
      <h1 className="font-display text-[1.5rem] leading-[1.875rem] font-semibold tracking-[-0.02em] text-primary sm:text-headline">
        Такої сторінки немає
      </h1>
      <p className="text-body text-secondary">
        Можливо, посилання застаріло або в ньому одруківка.
        {guessedGroup ? ` Схоже, ви шукали групу ${guessedGroup}.` : home.hint}
      </p>
      <div className="flex flex-wrap gap-2">
        {guessedGroup ? (
          <Link to={`/g/${encodeURIComponent(guessedGroup)}`} className={buttonClass({ variant: 'primary' })}>
            Розклад групи {guessedGroup}
          </Link>
        ) : null}
        <Button
          variant={guessedGroup ? 'secondary' : 'primary'}
          iconStart={<Search aria-hidden="true" className="size-4" />}
          onClick={(event) => {
            // Safari не фокусує кнопку при натисканні: фокус після закриття пошуку має повернутися сюди
            event.currentTarget.focus({ preventScroll: true });
            openSearch(true, guessedGroup ?? '');
          }}
        >
          {guessedGroup ? 'Знайти розклад' : home.search}
        </Button>
      </div>
    </section>
  );
}
