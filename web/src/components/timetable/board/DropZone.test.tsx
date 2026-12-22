import { DndContext } from '@dnd-kit/core';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { dropTargetId, type DropTarget } from '../model/grid';
import { createDragStore, type TargetCheck } from './dragStore';
import { DropZone } from './DropZone';

const TARGET: DropTarget = { view: 'group', entityId: 'g-1', weekday: 1, pair: 2, parity: 'BOTH' };

function zoneClass(check: TargetCheck, occupied: boolean): string {
  const store = createDragStore();
  store.setState({ checks: new Map([[dropTargetId(TARGET), check]]) });
  const { container, unmount } = render(
    <DndContext>
      <DropZone target={TARGET} isOrigin={false} occupied={occupied} store={store} />
    </DndContext>,
  );
  const value = container.querySelector('.absolute')?.className ?? '';
  unmount();
  return value;
}

describe('DropZone: перевірена клітинка з парою', () => {
  it.each([
    ['blocked', 'danger'],
    ['ok', 'add'],
  ] as const)('%s: стан каже суцільна рамка, а заливка легка, щоб пара читалась', (status, tone) => {
    const check = { source: 'server', status, conflicts: [] } as unknown as TargetCheck;
    const occupied = zoneClass(check, true).split(' ');
    expect(occupied).toEqual(expect.arrayContaining(['border-2', `border-${tone}`, `bg-${tone}-subtle/25`]));
    expect(occupied).not.toContain(`bg-${tone}-subtle`);
    // порожня клітинка — повна заливка, як і була
    expect(zoneClass(check, false).split(' ')).toContain(`bg-${tone}-subtle`);
  });
});
