import { HoverCard as RadixHoverCard, Popover as RadixPopover } from 'radix-ui';
import { useEffect, useRef, type ComponentProps, type MouseEvent, type PointerEvent, type ReactElement, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { useHoverIntent } from './hover-intent';
import { HOVER_CARD_CLOSE_DELAY_MS, HOVER_CARD_DELAY_MS } from './Tooltip.helpers';

const CARD =
  'z-50 max-w-[min(22rem,calc(100vw-1rem))] rounded-popover border border-default bg-raised p-3.5 text-primary shadow-popover ' +
  'focus-visible:outline-none';

export const HoverCard = RadixHoverCard.Root;
export const HoverCardTrigger = RadixHoverCard.Trigger;

/** Поверхня картки при наведенні (лише миша). Готові варіанти: HoverPeek, а з клавіатурою — HoverDetails. */
export function HoverCardContent({
  className,
  sideOffset = 6,
  collisionPadding = 8,
  instant = false,
  peek = false,
  ...props
}: ComponentProps<typeof RadixHoverCard.Content> & {
  /** Перемикання з картки на картку (`useHoverIntent`): без анімації появи й зникнення. */
  instant?: boolean;
  /**
   * Картка лише для читання, без дій: миша проходить крізь неї до клітинок під нею (interaction.css,
   * `[data-hover-peek]`), тож картка не стає пасткою, коли курсор іде до сусідньої клітинки.
   */
  peek?: boolean;
}) {
  return (
    <RadixHoverCard.Portal>
      <RadixHoverCard.Content
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        data-hover-peek={peek || undefined}
        data-hover-instant={instant || undefined}
        className={cn(!instant && 'anim-pop', CARD, className)}
        {...props}
      />
    </RadixHoverCard.Portal>
  );
}

export interface HoverPeekProps {
  /** Елемент зі своєю дією чи рядок документа (приймає ref і обробники миші). */
  children: ReactElement;
  content: ReactNode;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  openDelay?: number;
  closeDelay?: number;
  /** Картка без посилань: миша проходить крізь неї до сусіднього рядка. */
  peek?: boolean;
  contentClassName?: string;
}

/**
 * Деталі лише для миші над елементом, чий клік робить своє (рядок списку) або не робить нічого (рядок
 * документа). З клавіатури ті самі відомості мають бути поруч на сторінці. Намір наведення — як у HoverDetails;
 * Radix тут лише розміщує картку й закриває її по Escape.
 */
export function HoverPeek({
  children,
  content,
  side = 'bottom',
  align = 'start',
  openDelay = HOVER_CARD_DELAY_MS,
  closeDelay = HOVER_CARD_CLOSE_DELAY_MS,
  peek = false,
  contentClassName,
}: HoverPeekProps) {
  const card = useRef<HTMLDivElement>(null);
  const intent = useHoverIntent({ openDelay, closeDelay, safeArea: peek ? undefined : () => card.current });
  // preventDefault: власні таймери Radix не втручаються в намір
  const own = (handler: (event: PointerEvent) => void) => (event: PointerEvent) => {
    event.preventDefault();
    handler(event);
  };
  return (
    <HoverCard
      open={intent.open}
      onOpenChange={(open) => {
        if (!open) intent.close();
      }}
    >
      <HoverCardTrigger
        asChild
        onPointerEnter={(event) => event.preventDefault()}
        onPointerMove={intent.trigger.onPointerMove}
        onPointerLeave={own(intent.trigger.onPointerLeave)}
        // клік робить своє (обирає рядок) і вже показує подробиці поруч: картка не наздоганяє його й не накриває
        // сусідню колонку. Наступна — коли миша піде з рядка й повернеться
        onPointerDown={(event) => {
          intent.trigger.onPointerDown(event);
          intent.close(true);
        }}
      >
        {children}
      </HoverCardTrigger>
      <HoverCardContent
        ref={card}
        side={side}
        align={align}
        peek={peek}
        instant={intent.instant}
        className={contentClassName}
        onPointerEnter={own((event) => {
          if (event.pointerType === 'mouse') intent.enter();
        })}
        onPointerLeave={own((event) => {
          if (event.pointerType === 'mouse') intent.leave();
        })}
      >
        {content}
      </HoverCardContent>
    </HoverCard>
  );
}

export interface HoverDetailsProps {
  /** Елемент-тригер (кнопка або посилання, що приймає ref). */
  children: ReactElement;
  content: ReactNode;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  openDelay?: number;
  closeDelay?: number;
  /** Підпис діалогу для читача екрана. */
  label?: string;
  contentClassName?: string;
  /**
   * Клік по тригеру «закріплює» картку, відкриту наведенням (за замовчуванням). false — для тригера, чий клік
   * робить щось своє (відкриває форму): тоді картка закривається, а не висить над діалогом.
   */
  pinOnClick?: boolean;
}

/**
 * Деталі, доступні всім: мишею — при наведенні (550 мс; поки інша картка відкрита чи щойно закрилась —
 * одразу, а та зникає), з клавіатури й на дотик — по Enter/тапу. Так влаштована картка заняття: повна назва,
 * викладач, аудиторія, що змінилося і чому. У картці є посилання, тож на неї можна перейти мишею: дорогою
 * курсор у безпечному трикутнику до картки, і сусідній тригер на цьому шляху картку не перехоплює.
 */
export function HoverDetails({
  children,
  content,
  side = 'bottom',
  align = 'start',
  openDelay = HOVER_CARD_DELAY_MS,
  closeDelay = HOVER_CARD_CLOSE_DELAY_MS,
  label,
  contentClassName,
  pinOnClick = true,
}: HoverDetailsProps) {
  const card = useRef<HTMLDivElement>(null);
  // у картці є посилання: курсор має дійти до неї, навіть якщо дорогою перетне сусідній тригер
  const intent = useHoverIntent({ openDelay, closeDelay, safeArea: () => card.current });
  // картку відкрило наведення мишею: при закритті фокус на тригер не повертаємо, інакше Radix
  // ставить його скриптом і :focus-visible малює кільце на клітинці, якої ніхто не натискав
  const openedByHover = useRef(false);
  useEffect(() => {
    if (intent.open) openedByHover.current = intent.byHover;
  }, [intent.open, intent.byHover]);

  const cardHover = {
    onPointerEnter: (event: PointerEvent) => {
      if (event.pointerType === 'mouse') intent.enter();
    },
    onPointerLeave: (event: PointerEvent) => {
      if (event.pointerType === 'mouse') intent.leave();
    },
  };

  return (
    <RadixPopover.Root
      open={intent.open}
      onOpenChange={(next) => {
        // Enter, тап чи клік: фокус після закриття повертається на тригер, як годиться діалогу
        if (next) intent.show();
        else intent.close();
      }}
    >
      <RadixPopover.Trigger
        asChild
        {...intent.trigger}
        onClick={(event: MouseEvent<HTMLElement>) => {
          if (!pinOnClick) {
            // і ту, що ще тільки мала спливти: інакше вона з'явиться над щойно відкритою формою
            intent.close(true);
            return;
          }
          // картку вже відкрило наведення (з «розігрітої» сітки — одразу): клік по кнопці означає «відкрий»,
          // а не «закрий», тож лишаємо її відкритою, тепер як діалог (фокус потім повернеться на тригер).
          // Посилання не чіпаємо: клік по ньому — перехід.
          if (intent.open && intent.byHover && !event.currentTarget.closest('a[href]')) {
            event.preventDefault();
            intent.show();
          }
        }}
      >
        {children}
      </RadixPopover.Trigger>
      <RadixPopover.Portal>
        <RadixPopover.Content
          ref={card}
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          aria-label={label}
          data-hover-instant={intent.instant || undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            // відкрито з клавіатури чи тапом: фокус — на саму картку (читач екрана читає її, наступний Tab —
            // перше посилання в ній; картка в порталі, тож інакше Tab пішов би до сусідньої клітинки).
            // Від наведення фокус лишається, де був.
            if (!intent.byHover) card.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => {
            if (openedByHover.current) event.preventDefault();
            openedByHover.current = false;
          }}
          className={cn(
            !intent.instant && 'anim-pop',
            CARD,
            // низьке вікно (200 % масштабу): картка не тікає за край, а гортається сама
            'max-h-(--radix-popover-content-available-height) overflow-y-auto overscroll-contain',
            contentClassName,
          )}
          {...cardHover}
          onClick={(event: MouseEvent<HTMLElement>) => {
            // перехід за посиланням у картці: картка зникає одразу (не висить над новою сторінкою, поки та
            // вантажиться), і фокус не повертається на тригер, який от-от зникне
            // (Ctrl/Cmd-клік відкриває нову вкладку — тут картка лишається)
            if (event.ctrlKey || event.metaKey || event.shiftKey || !(event.target as Element).closest('a[href]')) return;
            openedByHover.current = true;
            intent.navigate();
          }}
        >
          {content}
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
}
