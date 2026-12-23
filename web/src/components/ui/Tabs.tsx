import { Tabs as RadixTabs } from 'radix-ui';
import { createContext, useContext, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

/** Активна вкладка — для TabsContent: вміст малюємо самі, у тому ж кадрі, що й зміна вкладки. */
const ActiveTab = createContext<string | undefined>(undefined);

/** Вкладки Radix, які знають своє значення (і кероване через `value`, і власне з `defaultValue`). */
export function Tabs({ value, defaultValue, onValueChange, ...props }: ComponentProps<typeof RadixTabs.Root>) {
  const [own, setOwn] = useState(defaultValue);
  const active = value ?? own;
  return (
    <ActiveTab.Provider value={active}>
      <RadixTabs.Root
        value={active}
        onValueChange={(next) => {
          if (value === undefined) setOwn(next);
          onValueChange?.(next);
        }}
        {...props}
      />
    </ActiveTab.Provider>
  );
}

/**
 * Список вкладок з одним індикатором: смужка 2 px під активною вкладкою їде до нової (200 мс) — як у посилань шапки.
 * Положення пишемо прямо в стиль; стежимо за data-state вкладок, бо значення живе в <Tabs>.
 */
export function TabsList({ className, children, ...props }: ComponentProps<typeof RadixTabs.List>) {
  const list = useRef<HTMLDivElement | null>(null);
  const bar = useRef<HTMLSpanElement | null>(null);

  useLayoutEffect(() => {
    const root = list.current;
    const indicator = bar.current;
    if (!root || !indicator) return;
    const place = () => {
      const active = root.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
      if (!active) {
        indicator.style.opacity = '0';
        return;
      }
      indicator.style.opacity = '1';
      indicator.style.width = `${active.offsetWidth - 16}px`;
      indicator.style.transform = `translateX(${active.offsetLeft + 8}px)`;
    };
    place();
    const frame = requestAnimationFrame(() => indicator.setAttribute('data-ready', ''));
    const mutations = new MutationObserver(place);
    mutations.observe(root, { subtree: true, attributes: true, attributeFilter: ['data-state'] });
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    resize?.observe(root);
    return () => {
      cancelAnimationFrame(frame);
      mutations.disconnect();
      resize?.disconnect();
    };
  }, []);

  return (
    <RadixTabs.List
      ref={list}
      className={cn('scrollbar-none relative flex items-stretch overflow-x-auto border-b border-separator', className)}
      {...props}
    >
      {children}
      <span
        ref={bar}
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute bottom-0 left-0 h-0.5 rounded-full bg-accent opacity-0',
          'data-ready:transition-[transform,width] data-ready:duration-200 data-ready:ease-out motion-reduce:transition-none',
        )}
      />
    </RadixTabs.List>
  );
}

export interface TabsTriggerProps extends ComponentProps<typeof RadixTabs.Trigger> {
  /** Лічильник праворуч: «Очікують 3». */
  count?: number;
  icon?: ReactNode;
}

/** Вкладка: неактивна — звичайна вага, активна — напівжирна з синім індикатором знизу. */
export function TabsTrigger({ className, count, icon, children, ...props }: TabsTriggerProps) {
  return (
    <RadixTabs.Trigger
      className={cn(
        'relative inline-flex h-10 shrink-0 items-center gap-2 px-3 text-ui font-[550] whitespace-nowrap pointer-coarse:h-12',
        'text-secondary transition-[color] duration-150 ease-out hover:text-primary',
        // кільце лише з клавіатури і заокруглене, як у решти контролів (клік мишею рамки не лишає);
        // outline-none у Tailwind v4 обнуляє і стиль рамки, тому на фокусі повертаємо outline-solid
        'rounded-control outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-[-4px] focus-visible:outline-focus',
        'data-[state=active]:font-[650] data-[state=active]:text-primary disabled:text-disabled',
        className,
      )}
      {...props}
    >
      {icon}
      <span className="inline-grid">
        <span className="col-start-1 row-start-1">{children}</span>
        <span aria-hidden="true" className="invisible col-start-1 row-start-1 font-[650]">
          {children}
        </span>
      </span>
      {count !== undefined ? <span className="text-meta font-normal text-muted figures">{count}</span> : null}
    </RadixTabs.Trigger>
  );
}

export interface TabsContentProps extends ComponentProps<typeof RadixTabs.Content> {
  /**
   * Вміст, показаний хоч раз, лишається змонтованим: незбережене у формі не зникає, коли людина глянула в іншу
   * вкладку. Для вкладок лише з переглядом не потрібно.
   */
  keepMounted?: boolean;
}

/**
 * Вміст вкладки. Панелі є в DOM завжди (неактивні — `hidden` і порожні), а вміст активної малюється в тому ж
 * кадрі, що й зміна вкладки. Radix показує його кадром пізніше (Presence), і «Назад» на сторінку з вкладкою в
 * адресі відновлював прокрутку ще на короткій сторінці — людина опинялась нагорі, а не там, звідки пішла.
 * Неактивна вкладка нічого не монтує, тож і її запити не йдуть (виняток — `keepMounted` після першого показу).
 */
export function TabsContent({ className, value, children, keepMounted = false, forceMount: _forceMount, ...props }: TabsContentProps) {
  const shown = useContext(ActiveTab) === value;
  const [opened, setOpened] = useState(shown);
  if (shown && !opened) setOpened(true);
  return (
    <RadixTabs.Content value={value} forceMount hidden={!shown} className={cn('pt-4 focus-visible:outline-none', className)} {...props}>
      {shown || (keepMounted && opened) ? children : null}
    </RadixTabs.Content>
  );
}
