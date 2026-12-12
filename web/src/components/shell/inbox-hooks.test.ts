import { describe, expect, it } from 'vitest';
import { INBOX_POLL_MS, inboxKeys } from '@/api/inbox';
import { UNREAD_COUNT_KEY, UNREAD_POLL_MS } from './inbox-hooks';

describe('лічильник оболонки', () => {
  it('ділить кеш і інтервал з useInboxUnreadCount: «прочитано» й inbox.changed оновлюють і дзвіночок', () => {
    expect(UNREAD_COUNT_KEY).toEqual(inboxKeys.unread());
    expect(UNREAD_POLL_MS).toBe(INBOX_POLL_MS);
  });
});
