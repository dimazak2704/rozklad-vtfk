import { describe, expect, it } from 'vitest';
import type { PublicRoomDto } from '@/api/types';
import { roomItems } from './finder-items';

const room = (name: string, type: PublicRoomDto['type'], building: string | null = null): PublicRoomDto => ({
  id: `room-${name}`,
  name,
  type,
  capacity: null,
  building,
  maxParallel: 1,
});

describe('roomItems', () => {
  it('звичайна аудиторія — без підпису «Аудиторія»: вид результату праворуч уже каже «аудиторія»', () => {
    const [item] = roomItems([room('301', 'CLASSROOM')]);
    expect(item).toMatchObject({ label: 'ауд. 301', sublabel: null });
  });

  it('інший тип і корпус лишаються в підписі', () => {
    const [lab, hall] = roomItems([room('14', 'COMPUTER_LAB'), room('205', 'CLASSROOM', 'Корпус 2')]);
    expect(lab?.sublabel).toBe('Компʼютерний клас');
    expect(hall?.sublabel).toBe('Корпус 2');
  });

  it('аудиторію й далі можна знайти за типом', () => {
    expect(roomItems([room('301', 'CLASSROOM')])[0]?.texts).toContain('аудиторія');
  });
});
