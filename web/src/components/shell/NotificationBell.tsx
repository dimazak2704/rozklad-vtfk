import { useEffect, useState, type ComponentType } from 'react';
import { useNavigate } from 'react-router';
import { BellButton } from './BellButton';
import { useUnreadInbox } from './inbox-hooks';
import type { NotificationBellMenuProps } from './NotificationBellMenu';

const loadMenu = () => import('./NotificationBellMenu');

/**
 * Дзвіночок у шапці кабінетів і верхній панелі адмінки (P-04): лічильник непрочитаних і панель з останніми
 * сповіщеннями. Гостю дзвіночка немає. Панель (спливна чи шторка) довантажується, лише коли людина увійшла;
 * доки вона вантажиться (чи якщо не завантажилась), той самий дзвіночок з лічильником веде на «Вхідні» — шапка
 * не зсувається, а людина не впирається в мертву кнопку.
 */
export function NotificationBell({ className }: { className?: string }) {
  const { unread, inboxPath } = useUnreadInbox();
  const [Menu, setMenu] = useState<ComponentType<NotificationBellMenuProps> | null>(null);
  const signedIn = inboxPath !== null;
  const navigate = useNavigate();

  useEffect(() => {
    if (!signedIn) return;
    let current = true;
    loadMenu()
      .then((module) => {
        if (current) setMenu(() => module.NotificationBellMenu);
      })
      // без панелі (немає мережі, сайт оновили) лишається лічильник; наступне відкриття сторінки спробує знову
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [signedIn]);

  if (!inboxPath) return null;
  if (Menu) return <Menu unread={unread} inboxPath={inboxPath} className={className} />;
  // панель ще вантажиться або не завантажилась: дзвіночок веде просто на сторінку «Вхідні»
  return <BellButton unread={unread} className={className} onClick={() => void navigate(inboxPath)} />;
}
