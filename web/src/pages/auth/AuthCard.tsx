import { ChevronLeft } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router';
import campusDay from '@/assets/campus-day.webp';
import campusNight from '@/assets/campus-night.webp';
import { BrandTile } from '@/components/shell/Wordmark';
import { cn } from '@/lib/cn';

/** Той самий малюнок коледжу, що й на сторінці входу сервісу auth (auth-page.css, .auth-column::after). */
const SCENE = { '--auth-scene-day': `url(${campusDay})`, '--auth-scene-night': `url(${campusNight})` } as CSSProperties;

interface AuthCardProps {
  children: ReactNode;
  /** Під карткою: шлях до розкладу, як підвал сторінки входу коледжу. */
  footer?: ReactNode;
  /** Сторінка без оболонки сайту: картка посередині екрана. */
  fullScreen?: boolean;
  className?: string;
}

/**
 * Картка входу — та сама, що на сторінці входу коледжу (/auth/login): смуга з малюнком коледжу, плитка знака
 * на її краї, під нею заголовок, текст і дія, вирівняні за лівим краєм. Помилка входу, затяжний перехід і пароль за
 * посиланням стоять у цій рамці, тож обидві половини входу виглядають як один продукт.
 */
export function AuthCard({ children, footer, fullScreen = false, className }: AuthCardProps) {
  return (
    <div
      className={cn(
        'mx-auto flex w-full max-w-[29rem] flex-col',
        fullScreen ? 'min-h-dvh justify-center px-2.5 py-2.5 sm:py-6' : 'py-2 sm:py-8',
        className,
      )}
    >
      {/* та сама рамка, що й .auth-column серверної сторінки: радіус hero, лінія 1 px, без тіні */}
      <section className="overflow-clip rounded-hero border border-separator bg-surface">
        {/* картина на всю ширину смуги; на низькому екрані — лише тон неба, щоб форма лишалась угорі */}
        <div aria-hidden="true" className="relative h-[clamp(8.5rem,20dvh,11rem)] bg-sky [@media(max-height:48rem)]:h-[4.25rem]">
          <span
            style={SCENE}
            className="absolute inset-0 bg-(image:--auth-scene-day) bg-cover bg-[70%_60%] bg-no-repeat dark:bg-(image:--auth-scene-night) [@media(max-height:48rem)]:hidden"
          />
        </div>
        <div className="flex flex-col px-[clamp(1rem,5vw,2rem)] pb-6">
          {/* плитка знака стоїть на нижньому краї смуги; кільце кольору картки відділяє її від картини */}
          <BrandTile size={44} className="relative -mt-[22px] self-start ring-3 ring-[var(--background-color-surface)]" />
          <div className="flex flex-col pt-5">{children}</div>
        </div>
      </section>
      {footer}
    </div>
  );
}

/** Заголовок картки: Geologica, як «Вхід до розкладу» на сторінці входу коледжу. */
export function AuthTitle({ children }: { children: ReactNode }) {
  return <h1 className="font-display text-title font-semibold tracking-[-0.02em] text-balance text-primary sm:text-headline">{children}</h1>;
}

/** Підвал під карткою: сторінка без шапки сайту, тож шлях назад до розкладу — тут. */
export function AuthFooter() {
  return (
    <footer className="flex flex-col items-center gap-1 px-4 pt-5 pb-3 text-center text-caption text-muted">
      <p>Розклад, заміни й дзвінки відкриті для всіх без входу.</p>
      <Link
        to="/"
        className="inline-flex min-h-9 items-center gap-1 rounded-control px-2 font-semibold text-secondary underline-offset-4 hover-fine:text-primary hover-fine:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:min-h-11"
      >
        <ChevronLeft aria-hidden="true" className="size-4" />
        До розкладу
      </Link>
    </footer>
  );
}
