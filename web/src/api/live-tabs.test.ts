import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { whenAnotherTabIsViewed } from './live-tabs';

/** Канал інших вкладок: усе, що вкладка каже, чують решта вкладок, а не вона сама. */
class FakeChannel {
  static open: FakeChannel[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  readonly name: string;
  constructor(name: string) {
    this.name = name;
    FakeChannel.open.push(this);
  }
  postMessage(data: unknown) {
    for (const other of FakeChannel.open) if (other !== this && other.name === this.name) other.onmessage?.({ data });
  }
  close() {
    FakeChannel.open = FakeChannel.open.filter((channel) => channel !== this);
  }
}

/** Інша вкладка сайту: чує все й відповідає, лише коли на неї дивляться. */
function otherTab() {
  const heard: unknown[] = [];
  const channel = new FakeChannel('rozklad.live-tabs');
  const tab = { viewed: false, heard, show: () => channel.postMessage('viewed') };
  channel.onmessage = ({ data }) => {
    heard.push(data);
    if (data === 'anyone-viewed' && tab.viewed) channel.postMessage('viewed');
  };
  return tab;
}

const view = (state: DocumentVisibilityState) => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('whenAnotherTabIsViewed', () => {
  let stop: () => void = () => undefined;
  const watch = (release: () => void) => {
    stop = whenAnotherTabIsViewed(release);
  };

  beforeEach(() => {
    FakeChannel.open = [];
    vi.stubGlobal('BroadcastChannel', FakeChannel);
    view('visible');
  });
  afterEach(() => {
    stop();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('прихована вкладка віддає потік, щойно подивилися на іншу; видима — ні', () => {
    const other = otherTab();
    const release = vi.fn();
    watch(release);
    other.show();
    expect(release).not.toHaveBeenCalled();

    view('hidden');
    expect(release).not.toHaveBeenCalled();
    other.show();
    expect(release).toHaveBeenCalledOnce();
  });

  it('інша вкладка сказала про себе раніше, ніж цю приховано, — на запитання вона відповість', () => {
    const other = otherTab();
    const release = vi.fn();
    watch(release);
    other.viewed = true;
    other.show();
    expect(release).not.toHaveBeenCalled();
    view('hidden');
    expect(release).toHaveBeenCalledOnce();
  });

  it('людина пішла на інший сайт: видимих вкладок немає, і потік лишається', () => {
    const other = otherTab();
    const release = vi.fn();
    watch(release);
    view('hidden');
    expect(other.heard).toEqual(['viewed', 'anyone-viewed']);
    expect(release).not.toHaveBeenCalled();
  });

  it('після відписки мовчить і не слухає; без BroadcastChannel нічого не робить', () => {
    const other = otherTab();
    const release = vi.fn();
    watch(release);
    stop();
    view('hidden');
    other.show();
    expect(release).not.toHaveBeenCalled();
    expect(other.heard).toEqual(['viewed']);

    vi.stubGlobal('BroadcastChannel', undefined);
    expect(() => whenAnotherTabIsViewed(release)()).not.toThrow();
  });
});
