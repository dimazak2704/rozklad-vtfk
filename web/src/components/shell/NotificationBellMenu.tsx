import { useCallback, useState } from 'react';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { Drawer, DrawerContent } from '../ui/Drawer';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/Popover';
import { Tooltip } from '../ui/Tooltip';
import { BellButton } from './BellButton';
import { bellLabel } from './inbox-model';
import { MarkAllReadButton, NotificationPanel } from './NotificationPanel';

/** Вужче 768 px панель дзвіночка — шторка знизу (як усі діалоги на телефоні, DESIGN §11.5). */
const PHONE = '(max-width: 767.98px)';

export interface NotificationBellMenuProps {
  unread: number;
  inboxPath: string;
  className?: string;
}

/**
 * Дзвіночок із панеллю останніх сповіщень: на ширших екранах — спливна панель під ним, на телефоні — шторка
 * знизу. Окрема частина коду: гостю (більшість відвідувачів сайту) вона не потрібна зовсім.
 */
export function NotificationBellMenu({ unread, inboxPath, className }: NotificationBellMenuProps) {
  const phone = useMediaQuery(PHONE);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  if (phone) {
    // заголовок шторки видимий, «Прочитати все» і ✕ — у тому ж рядку; власний рядок панелі тут зайвий
    return (
      <>
        <BellButton unread={unread} className={className} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)} />
        <Drawer open={open} onOpenChange={setOpen}>
          <DrawerContent title="Сповіщення" actions={open ? <MarkAllReadButton unread={unread} /> : null} aria-describedby={undefined}>
            {open ? <NotificationPanel inboxPath={inboxPath} unread={unread} onClose={close} header={false} /> : null}
          </DrawerContent>
        </Drawer>
      </>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip content={bellLabel(unread)} side="bottom" disabled={open}>
        <PopoverTrigger asChild>
          <BellButton unread={unread} className={className} />
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent width="lg" align="end" aria-label="Сповіщення" className="p-1.5">
        <NotificationPanel inboxPath={inboxPath} unread={unread} onClose={close} />
      </PopoverContent>
    </Popover>
  );
}

export default NotificationBellMenu;
