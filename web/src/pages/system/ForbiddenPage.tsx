import { Link } from 'react-router';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { useSignOut } from '@/auth/useSignOut';
import { useDocumentTitle } from '@/components/public/useDocumentTitle';
import { PublicShell } from '@/components/shell/PublicShell';
import { Button } from '@/components/ui/Button';
import { buttonClass } from '@/components/ui/styles';

/**
 * 403: увійшли, але ролі бракує (наприклад, викладач відкрив адмінку). Оболонка розділу людині не належить, тож
 * навколо — звичайна шапка сайту: з неї є куди піти, крім двох кнопок.
 */
export function ForbiddenPage() {
  const { user, isTeacher } = useCurrentUser();
  const { leave, leaving } = useSignOut();
  // у вкладці — не назва розділу, якого людина так і не побачила
  useDocumentTitle('Немає доступу');
  return (
    <PublicShell>
      <section className="flex max-w-xl flex-col gap-4 py-2 sm:py-8">
        <h1 className="font-display text-[1.5rem] leading-[1.875rem] font-semibold tracking-[-0.02em] text-primary sm:text-headline">
          Цей розділ для диспетчерів
        </h1>
        <p className="text-body text-secondary">
          Ви увійшли як <span className="font-semibold text-primary">{user?.name ?? 'користувач'}</span>, і у вашого облікового
          запису немає доступу сюди. Якщо доступ потрібен для роботи, зверніться до заступника директора з навчальної роботи.
        </p>
        <div className="flex flex-wrap gap-2">
          <Link to={isTeacher ? '/me' : '/'} className={buttonClass({ variant: 'primary' })}>
            {isTeacher ? 'До мого розкладу' : 'На головну'}
          </Link>
          <Button variant="ghost" loading={leaving} onClick={() => void leave()}>
            Увійти іншим обліковим записом
          </Button>
        </div>
      </section>
    </PublicShell>
  );
}
