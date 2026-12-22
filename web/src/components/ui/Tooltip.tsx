import { Tooltip as RadixTooltip, Slot } from 'radix-ui';
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ElementType,
  type FocusEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';
import { cn } from '@/lib/cn';
import { KbdCombo } from './Kbd';
import { HOVER_DELAY_MS, isTruncated } from './Tooltip.helpers';

/**
 * Один провайдер на застосунок: підказка зʼявляється через 300 мс, а якщо інша була відкрита
 * менш ніж 300 мс тому — одразу (користувач уже «читає» панель). Для щільної сітки дрібних цілей
 * (коди груп) вкладений провайдер з `skipDelayDuration={0}`: прогін мишею по сітці не блимає підказкою
 * на кожному коді.
 */
export function TooltipProvider({
  children,
  skipDelayDuration = 300,
  deferUntilPainted = false,
}: {
  children: ReactNode;
  skipDelayDuration?: number;
  /** Підказки вмикаються після першого кадру зі сторінкою (провайдер застосунку, див. {@link DeferredTooltips}). */
  deferUntilPainted?: boolean;
}) {
  const provider = (
    <RadixTooltip.Provider delayDuration={HOVER_DELAY_MS} skipDelayDuration={skipDelayDuration}>
      {children}
    </RadixTooltip.Provider>
  );
  return deferUntilPainted ? <DeferredTooltips>{provider}</DeferredTooltips> : provider;
}

/** Чи можна вже ставити підказки Radix на тригери (до першого кадру — ні, див. {@link DeferredTooltips}). */
const TooltipsReady = createContext(true);

/**
 * Підказки першої сторінки (знак у шапці, пошук) вмикаються після першого кадру. Тригер Radix під час
 * коміту записує себе в стан підказки, і цей синхронний перерендер змушує React виконати всі ефекти
 * сторінки (підписки на запити, таймери) у тій самій задачі, ще до малювання: на слабкому телефоні це
 * десятки мілісекунд, на які відкладається перша сторінка. До першого кадру {@link DeferredTrigger} не віддає
 * елементу ні ref, ні обробники Radix: тригер поводиться як звичайний елемент без підказки (навести мишу чи
 * дійти Tab-ом так швидко людина не встигає). Дерево елементів при цьому те саме, тож після першого кадру
 * React лише додає атрибути й обробники тому самому вузлу, а не створює його наново.
 */
function DeferredTooltips({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let timer: number | undefined;
    // кадр зі сторінкою вже на екрані — далі окрема задача, а не той самий кадр
    const frame = window.requestAnimationFrame(() => {
      timer = window.setTimeout(() => setReady(true), 0);
    });
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, []);
  return <TooltipsReady value={ready}>{children}</TooltipsReady>;
}

interface DeferredTriggerProps {
  ref?: Ref<HTMLElement>;
  children: ReactElement;
  onFocus?: (event: FocusEvent<HTMLElement>) => void;
}

/**
 * Проміжна ланка між тригером Radix і елементом. Radix передає сюди ref (через нього тригер і якір
 * записують вузол у свій стан) та обробники; до першого кадру (див. {@link DeferredTooltips}) елемент
 * отримує лише власні props і ref. В обох випадках тут той самий Slot, тож вузол лишається тим самим.
 *
 * Від фокуса підказка відкривається лише тоді, коли його видно, тобто для клавіатури. Після меню чи діалогу фокус
 * повертається на кнопку сам, і без цієї умови підказка лишалася б висіти над сторінкою після дотику чи кліку.
 */
function DeferredTrigger({ ref, children, onFocus, ...triggerProps }: DeferredTriggerProps) {
  const ready = useContext(TooltipsReady);
  const openForKeyboard = (event: FocusEvent<HTMLElement>) => {
    if (event.currentTarget.matches(':focus-visible')) onFocus?.(event);
  };
  return ready ? (
    <Slot.Root ref={ref} {...triggerProps} onFocus={openForKeyboard}>
      {children}
    </Slot.Root>
  ) : (
    <Slot.Root>{children}</Slot.Root>
  );
}

interface TooltipProps {
  content: ReactNode;
  /** Комбінація клавіш, що показується поруч: `mod+k`. */
  shortcut?: string;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  /**
   * Відстань від тригера, px. Коли ціль більша за видимий текст (44 px заради дотику, а код групи — пігулка
   * 32 px усередині), від'ємний відступ ставить підказку біля видимого тексту, а не біля краю цілі.
   */
  sideOffset?: number;
  children: ReactElement;
  /** Не показувати (наприклад, коли підпис уже видно поруч). */
  disabled?: boolean;
  /**
   * Підказка не ловить мишу: зникає, щойно курсор зійшов із тригера, і не перекриває сусідні цілі під собою.
   * Для посилань у картці деталей: підказка праворуч від посилання; біля краю екрана Radix перекидає її
   * на сусідній підпис — курсор має пройти крізь неї, а картка лишається відкритою. Крізь обгортку Radix миша теж проходить (interaction.css).
   */
  passThrough?: boolean;
  className?: string;
}

/** Підказка при наведенні та фокусі. Тригер має бути елементом, що приймає ref (кнопка, посилання). */
export function Tooltip({ content, shortcut, side = 'top', align = 'center', sideOffset = 6, children, disabled, passThrough = false, className }: TooltipProps) {
  if (disabled || (!content && !shortcut)) return children;
  return (
    <RadixTooltip.Root disableHoverableContent={passThrough || undefined}>
      <RadixTooltip.Trigger asChild>
        <DeferredTrigger>{children}</DeferredTrigger>
      </RadixTooltip.Trigger>
      <RadixTooltip.Portal>
        <RadixTooltip.Content
          side={side}
          align={align}
          sideOffset={sideOffset}
          collisionPadding={8}
          data-pass-through={passThrough || undefined}
          className={cn(
            'z-50 flex max-w-72 items-center gap-2 rounded-control bg-raised px-2 py-1 text-meta text-secondary shadow-lift',
            'anim-tooltip origin-(--radix-tooltip-content-transform-origin)',
            className,
          )}
        >
          {/* лише клавіша — без порожнього тексту, інакше відступ між ними зсуває її з центру */}
          {content ? <span>{content}</span> : null}
          {shortcut ? <KbdCombo keys={shortcut} /> : null}
        </RadixTooltip.Content>
      </RadixTooltip.Portal>
    </RadixTooltip.Root>
  );
}

interface TruncatedTextProps {
  children: ReactNode;
  /** Повне значення для підказки; за замовчуванням — сам текст. */
  full?: ReactNode;
  /** Класи обрізання (`truncate`, `line-clamp-2`) і типографіка — на самому елементі. */
  className?: string;
  as?: ElementType;
  side?: 'top' | 'right' | 'bottom' | 'left';
}

/**
 * Текст, що може обрізатися: при наведенні мишею показує повне значення, але лише коли його справді обрізано.
 * Читач екрана й так чує весь текст (обрізання лише візуальне), тож фокус елемента не потрібен.
 */
export function TruncatedText({ children, full, className, as: Tag = 'span', side = 'top' }: TruncatedTextProps) {
  const ref = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <RadixTooltip.Root open={open} onOpenChange={(next) => setOpen(next && isTruncated(ref.current))}>
      <RadixTooltip.Trigger asChild>
        <Tag ref={ref} className={className}>
          {children}
        </Tag>
      </RadixTooltip.Trigger>
      <RadixTooltip.Portal>
        <RadixTooltip.Content
          side={side}
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="anim-tooltip z-50 max-w-80 origin-(--radix-tooltip-content-transform-origin) rounded-control bg-raised px-2 py-1 text-meta text-secondary shadow-lift"
        >
          {full ?? children}
        </RadixTooltip.Content>
      </RadixTooltip.Portal>
    </RadixTooltip.Root>
  );
}
