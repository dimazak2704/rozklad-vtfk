import type { ReactNode } from 'react';

const SERIF = '"Times New Roman", "Liberation Serif", Tinos, "Noto Serif", Times, serif';

/** Розділ налаштувань: назва й опис ліворуч (вужче за 1024 px — над полями), поля чи значення праворуч. */
export function SettingsSection({ title, description, children, id }: { title: string; description: ReactNode; children: ReactNode; id: string }) {
  return (
    // scroll-mt: на телефоні й планшеті під шапкою ще липкий рядок розділів (SettingsNav)
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="grid scroll-mt-16 gap-x-10 gap-y-4 border-t border-separator py-6 first:border-t-0 first:pt-0 md:grid-cols-[17rem_minmax(0,1fr)] xl:scroll-mt-6"
    >
      <div className="flex flex-col gap-1">
        <h2 id={`${id}-title`} className="text-heading font-semibold text-primary focus:outline-none">
          {title}
        </h2>
        <p className="text-ui text-secondary">{description}</p>
      </div>
      <div className="flex max-w-2xl min-w-0 flex-col gap-5">{children}</div>
    </section>
  );
}

/** Підпис унизу розпорядження так, як його надрукують. */
export function SignaturePreview({ position, name }: { position: string; name: string }) {
  return (
    <figure className="flex flex-col gap-1.5">
      <figcaption className="text-caption text-muted">Так виглядатиме підпис</figcaption>
      <div data-theme="light" className="rounded-control border border-default bg-surface px-5 py-4 text-primary" style={{ fontFamily: SERIF }}>
        <p className="flex flex-wrap items-baseline justify-between gap-x-8 gap-y-1 text-body font-bold">
          <span>{position || 'Посада'}</span>
          <span>{name || 'Імʼя ПРІЗВИЩЕ'}</span>
        </p>
      </div>
    </figure>
  );
}
