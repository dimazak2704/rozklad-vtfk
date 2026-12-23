import { useLocation, useNavigate } from 'react-router';
import { useServerEvent } from '@/api/live';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { notify } from '@/components/ui/toast';
import { completionNotice, failureNotice } from './completion';

const PAGE = '/admin/generation';

/**
 * Генерація триває хвилини, і при запуску ми кажемо, що сторінку можна закрити. Тож про завершення сповіщає макет
 * панелі, на будь-якій її сторінці: одне сповіщення, а поза генератором — з «Відкрити», що веде до цього результату.
 * Про невдалу задачу — теж, але лише поза генератором: на його сторінці помилку показує панель задачі.
 */
export function useCompletionNotice(): void {
  const { isOffice } = useCurrentUser();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  useServerEvent('generation.completed', (job) => {
    if (!isOffice) return;
    const away = pathname !== PAGE;
    // з жорсткими конфліктами — попередження, а не зелена галочка (genfix B6)
    const notice = completionNotice(job) ?? (away ? failureNotice(job) : null);
    if (!notice) return;
    const options = {
      // той самий id, що й «запущено» / «зупиняємо»: сповіщення заміняє їх, а не стає в стос над результатом
      id: notice.id,
      description: notice.description,
      ...(away
        ? { duration: 8000, action: { label: 'Відкрити', onClick: () => void navigate(`${PAGE}?job=${encodeURIComponent(job.id)}`) } }
        : {}),
    };
    if (notice.level === 'error') notify.error(notice.title, undefined, options);
    else notify[notice.level](notice.title, options);
  });
}
