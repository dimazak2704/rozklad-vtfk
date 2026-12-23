import type { ReactNode } from 'react';

const SERIF = '"Times New Roman", "Liberation Serif", Tinos, "Noto Serif", Times, serif';

export function SettingsSection({ title, description, children, id }: { title: string; description?: ReactNode; children: ReactNode; id: string }) {
  return (
    // scroll-mt: на телефоні й планшеті під шапкою ще липкий рядок розділів (SettingsNav)
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="grid min-w-0 scroll-mt-16 grid-cols-1 gap-x-8 gap-y-4 rounded-panel border border-separator bg-surface p-4 sm:p-6 lg:grid-cols-[minmax(11rem,28%)_minmax(0,1fr)] xl:scroll-mt-6"
    >
      <div className="flex flex-col gap-1">
        <h2 id={`${id}-title`} className="text-heading font-bold text-primary focus:outline-none">
          {title}
        </h2>
        {description ? <p className="text-ui text-secondary">{description}</p> : null}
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
        <p className="flex flex-wrap items-baseline justify-between gap-x-8 gap-y-1 wrap-anywhere text-body font-bold">
          <span>{position || 'Посада'}</span>
          <span>{name || 'Імʼя ПРІЗВИЩЕ'}</span>
        </p>
      </div>
    </figure>
  );
}
