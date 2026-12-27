import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LIKE_QUIET_MS,
  toggleLike,
  type LikeSyncHandlers,
} from '../../src/utils/likeSync';
import type { LikeResponse } from '../../src/types/api/like';

// 응답 시점을 테스트가 정하는 가짜 서버. settle이 가장 오래된 요청을 끝낸다
const createFakeServer = (initialLiked: boolean) => {
  const calls: Array<'like' | 'unlike'> = [];
  const pending: Array<{
    kind: 'like' | 'unlike';
    resolve: (r: LikeResponse) => void;
    reject: (e: unknown) => void;
  }> = [];
  let shown = initialLiked;
  let shownCount: number | undefined;
  let active = true;

  const request = (kind: 'like' | 'unlike') => () => {
    calls.push(kind);
    return new Promise<LikeResponse>((resolve, reject) =>
      pending.push({ kind, resolve, reject }),
    );
  };

  const handlers: LikeSyncHandlers = {
    write: (liked, likeCount) => {
      shown = liked;
      shownCount = likeCount;
    },
    like: request('like'),
    unlike: request('unlike'),
    isActive: () => active,
    onError: vi.fn(),
  };

  return {
    calls,
    handlers,
    settle: async (ok = true, likeCount = 0) => {
      const next = pending.shift();
      if (!next) throw new Error('진행 중인 요청이 없음');
      if (ok) next.resolve({ liked: next.kind === 'like', likeCount });
      else next.reject(new Error('server error'));
      await vi.advanceTimersByTimeAsync(0);
    },
    click: (key: string) => toggleLike(key, shown, handlers),
    get shown() {
      return shown;
    },
    get shownCount() {
      return shownCount;
    },
    get inFlight() {
      return pending.length;
    },
    logout: () => {
      active = false;
    },
  };
};

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

let keySeq = 0;
const nextKey = () => `test-${++keySeq}`;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('toggleLike', () => {
  it('누르면 화면은 바로 바뀌고, 요청은 대기 시간이 지난 뒤 1번 나간다', async () => {
    const server = createFakeServer(false);
    const key = nextKey();

    server.click(key);

    expect(server.shown).toBe(true);
    await wait(LIKE_QUIET_MS - 1);
    expect(server.calls).toEqual([]);

    await wait(1);
    expect(server.calls).toEqual(['like']);
  });

  it('연타하는 동안은 기다리고, 마지막 클릭 뒤 대기 시간이 지나면 1번만 보낸다', async () => {
    const server = createFakeServer(false);
    const key = nextKey();

    server.click(key);
    await wait(150);
    server.click(key);
    await wait(150);
    server.click(key);

    await wait(LIKE_QUIET_MS - 1);
    expect(server.calls).toEqual([]);

    await wait(1);
    expect(server.calls).toEqual(['like']);
    expect(server.shown).toBe(true);
  });

  it('짝수 번 눌러 원래대로 돌아오면 요청을 보내지 않는다', async () => {
    const server = createFakeServer(false);
    const key = nextKey();

    for (let i = 0; i < 4; i += 1) {
      server.click(key);
      await wait(100);
    }
    await wait(LIKE_QUIET_MS * 2);

    expect(server.calls).toEqual([]);
    expect(server.shown).toBe(false);
  });

  it('요청 중에 누르면 요청이 끝나고 대기 시간이 지난 뒤 반대 요청을 1번 보낸다', async () => {
    const server = createFakeServer(false);
    const key = nextKey();

    server.click(key);
    await wait(LIKE_QUIET_MS);
    expect(server.calls).toEqual(['like']);

    server.click(key); // 요청 중: unlike 원함
    expect(server.shown).toBe(false);

    await server.settle(true, 6);
    expect(server.calls).toEqual(['like']);

    await wait(LIKE_QUIET_MS);
    expect(server.calls).toEqual(['like', 'unlike']);

    await server.settle(true, 5);
    expect(server.inFlight).toBe(0);
    expect(server.shown).toBe(false);
    expect(server.shownCount).toBe(5);
  });

  it('요청 중에 두 번 더 눌러 원래대로 돌아오면 추가 요청이 없다', async () => {
    const server = createFakeServer(false);
    const key = nextKey();

    server.click(key);
    await wait(LIKE_QUIET_MS);
    server.click(key);
    server.click(key);

    await server.settle(true, 6);
    await wait(LIKE_QUIET_MS * 2);

    expect(server.calls).toEqual(['like']);
    expect(server.shown).toBe(true);
  });

  it('빠른 서버에서 사람 속도로 눌러도 요청이 클릭마다 나가지 않는다', async () => {
    const server = createFakeServer(false);
    const key = nextKey();

    for (let i = 0; i < 5; i += 1) {
      server.click(key);
      await wait(120);
      while (server.inFlight > 0) await server.settle(true, 6);
    }
    await wait(LIKE_QUIET_MS);
    while (server.inFlight > 0) await server.settle(true, 6);

    expect(server.calls).toEqual(['like']);
    expect(server.shown).toBe(true);
  });

  it('마지막 요청의 응답으로 숫자를 서버 값에 맞춘다', async () => {
    const server = createFakeServer(false);
    const key = nextKey();

    server.click(key);
    expect(server.shownCount).toBeUndefined(); // 누른 즉시는 +1만 한다

    await wait(LIKE_QUIET_MS);
    // 그사이 다른 사람도 좋아요를 눌러 서버 값이 기대보다 크다
    await server.settle(true, 7);

    expect(server.shown).toBe(true);
    expect(server.shownCount).toBe(7);
  });

  it('요청이 실패하면 서버가 확인한 값으로 되돌리고, 요청 중에 누른 클릭의 요청은 보내지 않는다', async () => {
    const server = createFakeServer(false);
    const key = nextKey();

    server.click(key);
    await wait(LIKE_QUIET_MS);
    server.click(key); // 요청 중: unlike 원함

    await server.settle(false);
    await wait(LIKE_QUIET_MS * 2);

    expect(server.calls).toEqual(['like']);
    expect(server.shown).toBe(false);
    expect(server.handlers.onError).toHaveBeenCalledTimes(1);
  });

  it('두 번째 요청이 실패하면 첫 요청이 반영된 값으로 되돌린다', async () => {
    const server = createFakeServer(false);
    const key = nextKey();

    server.click(key);
    await wait(LIKE_QUIET_MS);
    server.click(key);

    await server.settle(true, 6); // like 성공
    await wait(LIKE_QUIET_MS);
    await server.settle(false); // unlike 실패

    expect(server.calls).toEqual(['like', 'unlike']);
    expect(server.shown).toBe(true);
  });

  it('끝난 뒤 다시 누르면 그때 화면 값에서 새로 시작한다', async () => {
    const server = createFakeServer(false);
    const key = nextKey();

    server.click(key);
    await wait(LIKE_QUIET_MS);
    await server.settle(true, 6);

    server.click(key);
    await wait(LIKE_QUIET_MS);

    expect(server.calls).toEqual(['like', 'unlike']);
    expect(server.shown).toBe(false);
  });

  it('대상이 다르면 서로 기다리지 않는다', async () => {
    const a = createFakeServer(false);
    const b = createFakeServer(true);

    a.click(nextKey());
    b.click(nextKey());
    await wait(LIKE_QUIET_MS);

    expect(a.calls).toEqual(['like']);
    expect(b.calls).toEqual(['unlike']);
  });

  it('대기 중에 로그아웃하면 요청을 보내지 않는다', async () => {
    const server = createFakeServer(false);

    server.click(nextKey());
    server.logout();
    await wait(LIKE_QUIET_MS);

    expect(server.calls).toEqual([]);
  });

  it('요청 중에 로그아웃하면 남은 요청을 보내지 않고, 실패해도 알리지 않는다', async () => {
    const server = createFakeServer(false);
    const key = nextKey();

    server.click(key);
    await wait(LIKE_QUIET_MS);
    server.click(key);

    server.logout();
    await server.settle(false);
    await wait(LIKE_QUIET_MS);

    expect(server.calls).toEqual(['like']);
    expect(server.handlers.onError).not.toHaveBeenCalled();
  });

  it('로그인하지 않았으면 화면도 바꾸지 않고 요청도 보내지 않는다', async () => {
    const server = createFakeServer(false);
    server.logout();

    server.click(nextKey());
    await wait(LIKE_QUIET_MS);

    expect(server.shown).toBe(false);
    expect(server.calls).toEqual([]);
  });
});
