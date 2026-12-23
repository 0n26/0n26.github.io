import { describe, expect, it, vi } from 'vitest';
import {
  emitDataChange, shouldWake, subscribeDataChange,
} from '../src/app/data-events';
import { mergeFeedRefresh, type FeedEvent } from '../src/app/community';

function event(id: string, likes = 0): FeedEvent {
  return {
    id, type: 'score', actor: { id: 'u1', username: 'demo' } as FeedEvent['actor'],
    isOwn: false, titleId: 1, titleName: null, posterUrl: null,
    payload: {}, createdAt: null, likes: { count: likes, likedByMe: false },
  };
}

describe('shouldWake', () => {
  it('видимая вкладка с сетью после троттлинга обновляется', () => {
    expect(shouldWake(0, 60_000, true, true, 60_000)).toBe(true);
  });
  it('скрытая вкладка, офлайн и пачка событий запросов не делают', () => {
    expect(shouldWake(0, 60_000, false, true, 60_000)).toBe(false);
    expect(shouldWake(0, 60_000, true, false, 60_000)).toBe(false);
    expect(shouldWake(50_000, 60_000, true, true, 60_000)).toBe(false);
  });
});

describe('шина инвалидации', () => {
  it('доставляет только подписанные темы и отписывается', () => {
    vi.stubGlobal('window', new EventTarget());
    const cb = vi.fn();
    const off = subscribeDataChange(['feed', 'lists'], cb);
    emitDataChange(['economy']);
    expect(cb).not.toHaveBeenCalled();
    emitDataChange(['economy', 'feed']);
    expect(cb).toHaveBeenCalledWith(['feed']);
    off();
    emitDataChange(['feed']);
    expect(cb).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});

describe('mergeFeedRefresh', () => {
  it('новые события сверху, видимые обновляются, подгруженные не теряются', () => {
    const existing = [event('b', 1), event('a', 0), event('old', 5)];
    const fresh = [event('c'), event('b', 3), event('a', 2)];
    const merged = mergeFeedRefresh(existing, fresh);
    expect(merged.map((item) => item.id)).toEqual(['c', 'b', 'a', 'old']);
    expect(merged[1].likes.count).toBe(3);
    expect(merged[3].likes.count).toBe(5);
  });
  it('без новых событий порядок и состав сохраняются', () => {
    const existing = [event('b'), event('a')];
    expect(mergeFeedRefresh(existing, [event('b'), event('a')])
      .map((item) => item.id)).toEqual(['b', 'a']);
  });
});
