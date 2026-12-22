import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react';
import { useEffect, type CSSProperties } from 'react';
import { Toaster as Sonner, toast } from 'sonner';
import { useResolvedTheme } from '@/hooks/useResolvedTheme';
import { Spinner } from './Spinner';
import { attachToaster } from './toast';
import { TOAST_CLEARANCE_VAR, TOAST_MODAL_VAR, toastReserveRef } from './toastClearance';

/**
 * Сповіщення (sonner) у кольорах системи. Один екземпляр у корені застосунку: його довантажує ToasterHost на
 * перше сповіщення. Показувати через `notify` з `@/components/ui/toast`: щойно Toaster змонтувався, він
 * показує чергу ранніх сповіщень. Над липкою панеллю дій унизу сторінки
 * (`toastClearanceRef`) сповіщення піднімаються, щоб не накривати її кнопки; так само над кнопками відкритого діалогу (`toastModalRef`). Поки сповіщення видно,
 * `--toast-reserve` каже сторінкам, скільки місця знизу вони займають (`toastReserveRef`).
 */
export function Toaster() {
  const theme = useResolvedTheme();
  // ефект батька — після ефекту Sonner, який підписується на сповіщення: черга не загубиться
  useEffect(() => attachToaster(toast), []);
  return (
    <Sonner
      ref={toastReserveRef}
      // модальний шар вимикає вказівник поза собою; без цього дотик до сповіщення над шторкою проходив
      // на її кнопки, а «Скасувати» не працювало (див. toasterLayer.ts)
      className="pointer-events-auto"
      theme={theme}
      position="bottom-right"
      offset={{ bottom: `calc(max(var(${TOAST_CLEARANCE_VAR}, 0px), var(${TOAST_MODAL_VAR}, 0px)) + 16px)`, right: 16, left: 16, top: 16 }}
      mobileOffset={{ bottom: `calc(max(var(--tabbar-height) + var(${TOAST_CLEARANCE_VAR}, 0px), var(${TOAST_MODAL_VAR}, 0px)) + 12px)`, left: 12, right: 12 }}
      // один рядок тексту з «Скасувати» поруч (DESIGN §11.6): 416 px вміщують «Підтверджено: 4КІ2, завтра 1 пара»
      // Sonner задає списку системний шрифт — повертаємо шрифт сайту
      style={{ '--width': '26rem', fontFamily: 'inherit' } as CSSProperties}
      visibleToasts={2}
      duration={4000}
      closeButton={false}
      containerAriaLabel="Сповіщення"
      icons={{
        success: <CircleCheck aria-hidden="true" className="size-4 text-add" />,
        error: <CircleAlert aria-hidden="true" className="size-4 text-danger" />,
        warning: <TriangleAlert aria-hidden="true" className="size-4 text-change" />,
        info: <Info aria-hidden="true" className="size-4 text-muted" />,
        loading: <Spinner size="sm" className="text-muted" />,
      }}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast:
            'group flex w-full items-start gap-3 rounded-popover border border-default bg-raised px-4 py-3 text-primary shadow-popover sm:w-(--width)',
          title: 'text-ui font-[550]',
          description: 'mt-0.5 text-caption text-secondary',
          icon: 'mt-0.5 flex size-4 shrink-0 items-center justify-center',
          content: 'flex min-w-0 flex-1 flex-col',
          actionButton:
            'ms-auto inline-flex h-8 shrink-0 items-center self-center rounded-control px-3 text-ui font-semibold text-accent hover:bg-hover active:bg-active focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
          cancelButton:
            'inline-flex h-8 shrink-0 items-center self-center rounded-control px-3 text-ui font-semibold text-secondary hover:bg-hover active:bg-active',
        },
      }}
    />
  );
}
