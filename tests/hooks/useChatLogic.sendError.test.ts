/**
 * 전송 실패 판정을 실제 훅과 가짜 서버로 끝까지 돌린다.
 * 최종 결과뿐 아니라 저장된 메시지가 중간에 잠깐이라도 실패로 표시되는지 본다.
 */
import { createElement, useEffect } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Client } from '@stomp/stompjs';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useChatLogic } from '../../src/hooks/useChatLogic';
import { TEMP_ID_BASE, useMessageStore } from '../../src/stores/messageStore';
import { useAuthStore } from '../../src/stores/authStore';
import { handleSendErrorFrame } from '../../src/utils/messageSendError';
import type { MessageResponse } from '../../src/types/api/message';

const ME = 'me';

vi.mock('react-router', () => ({ useLocation: () => ({ state: null }) }));
vi.mock('../../src/hooks/useUser', () => ({
  useGetUserMe: () => ({
    data: { id: 'me', username: 'me', profileImageUrl: null, position: '' },
  }),
  useGetUserDetail: () => ({ data: undefined }),
}));
vi.mock('../../src/api/message', () => ({
  getMessages: vi.fn(),
  getConversations: vi.fn(async () => ({ data: [], nextCursor: null, hasNext: false })),
  readConversation: vi.fn(async () => {}),
  getWsToken: vi.fn(),
}));
const { getMessages } = vi.mocked(await import('../../src/api/message'));


type Fate =
  | { type: 'save'; delay: number }
  | { type: 'reject'; delay: number; code?: string }
  | { type: 'lose' };

const server = {
  saved: [] as MessageResponse[],
  nextId: 1000,
  plan: [] as Fate[],
  // true면 plan 대신 실제 서버의 레이트 리밋 규칙을 쓴다
  rateLimited: false,
  rejectedOrder: [] as number[],
  publishCount: 0,
};

// 실제 서버(StompRateLimitInterceptor)와 같은 규칙: bucket4j refillGreedy
// 10초 30건(초당 3개씩 계속 채움) + 1분 60건(초당 1개씩 계속 채움). 둘 다 남아 있어야 통과
const PAGE_SIZE = 20; // 서버 CursorGetQuery 기본값
const bucket = {
  limits: [
    { capacity: 30, perMs: 30 / 10_000, tokens: 30 },
    { capacity: 60, perMs: 60 / 60_000, tokens: 60 },
  ],
  lastAt: 0,
  reset() {
    this.limits.forEach((l) => (l.tokens = l.capacity));
    this.lastAt = Date.now();
  },
  tryConsume() {
    const now = Date.now();
    this.limits.forEach((l) => {
      l.tokens = Math.min(l.capacity, l.tokens + (now - this.lastAt) * l.perMs);
    });
    this.lastAt = now;
    if (this.limits.some((l) => l.tokens < 1)) return false;
    this.limits.forEach((l) => (l.tokens -= 1));
    return true;
  },
};

const toMessage = (id: number, receiverId: string, content: string): MessageResponse => ({
  id,
  sender: { id: ME, username: ME, profileImageUrl: null, position: '' },
  receiver: { id: receiverId, username: receiverId, profileImageUrl: null, position: '' },
  content,
  createdAt: new Date().toISOString(),
  readAt: null,
});

const fakeStomp = {
  connected: true,
  publish: ({ body }: { body: string }) => {
    const { receiverId, content } = JSON.parse(body) as { receiverId: string; content: string };
    const order = server.publishCount++;
    let fate: Fate;
    if (server.rateLimited) {
      fate = bucket.tryConsume() ? { type: 'save', delay: 50 } : { type: 'reject', delay: 20 };
      if (fate.type === 'reject') server.rejectedOrder.push(order);
    } else {
      fate = server.plan.shift() ?? { type: 'save', delay: 50 };
    }
    if (fate.type === 'save') {
      setTimeout(() => server.saved.push(toMessage(server.nextId++, receiverId, content)), fate.delay);
    } else if (fate.type === 'reject') {
      setTimeout(
        () =>
          handleSendErrorFrame(
            JSON.stringify({ status: 429, code: fate.code ?? 'TOO_MANY_REQUESTS', message: '' }),
          ),
        fate.delay,
      );
    }
  },
};

// 서버와 같이 최신순 20건
getMessages.mockImplementation(async (partnerId: string) => {
  const all = server.saved.filter((m) => m.receiver.id === partnerId).sort((a, b) => b.id - a.id);
  const data = all.slice(0, PAGE_SIZE);
  const hasNext = all.length > PAGE_SIZE;
  return { data, nextCursor: hasNext ? data[data.length - 1].id : null, hasNext };
});


let root: Root;
let queryClient: QueryClient;
const hookRef = { current: null as ReturnType<typeof useChatLogic> | null };

const Probe = ({ partnerId }: { partnerId: string }) => {
  const result = useChatLogic(partnerId);
  useEffect(() => {
    hookRef.current = result;
  });
  return null;
};

const render = (partnerId: string) =>
  act(() =>
    root.render(
      createElement(QueryClientProvider, { client: queryClient }, createElement(Probe, { partnerId })),
    ),
  );

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

// 보낸 순서 = 가짜 서버의 처리 순서
const sentTempIds: number[] = [];
const send = async (content: string, gap = 150) => {
  await act(() => hookRef.current!.setInputValue(content));
  await act(() => hookRef.current!.handleSend());
  const temps = useMessageStore.getState().realtimeMessages.filter((m) => m.id >= TEMP_ID_BASE);
  sentTempIds.push(temps[temps.length - 1].id);
  await wait(gap); // 연타 방지(100ms)보다 길게
};

const failedIds = () => [...useMessageStore.getState().failedTempIds].sort();
const pendingTempIds = () =>
  useMessageStore
    .getState()
    .realtimeMessages.filter((m) => m.id >= TEMP_ID_BASE)
    .map((m) => m.id);

let wronglyFailed: number[] = [];
let unsubscribe: () => void;
const watchNoWrongFailure = (savedOrder: number[]) => {
  unsubscribe = useMessageStore.subscribe((state) => {
    savedOrder.forEach((i) => {
      const id = sentTempIds[i];
      if (id !== undefined && state.failedTempIds.includes(id)) wronglyFailed.push(id);
    });
  });
};

beforeEach(async () => {
  vi.useFakeTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  server.saved = [];
  server.nextId = 1000;
  server.plan = [];
  server.rateLimited = false;
  server.rejectedOrder = [];
  server.publishCount = 0;
  sentTempIds.length = 0;
  wronglyFailed = [];
  unsubscribe = () => {};
  getMessages.mockClear();
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  useAuthStore.getState().setAccessToken('token');
  useMessageStore.setState({ stompClient: fakeStomp as unknown as Client });
  root = createRoot(document.createElement('div'));
  await render('partner');
  await wait(0);
});

afterEach(async () => {
  unsubscribe();
  await act(() => root.unmount());
  queryClient.clear();
  vi.useRealTimers();
});

describe('전송 실패 판정 (useChatLogic + 가짜 서버)', () => {
  it('연타 중 레이트 리밋: 거절된 뒤쪽 메시지만 실패, 저장된 앞쪽은 한 번도 실패로 보이지 않는다', async () => {
    server.plan = [
      { type: 'save', delay: 50 },
      { type: 'save', delay: 50 },
      { type: 'save', delay: 50 },
      { type: 'reject', delay: 30 },
      { type: 'reject', delay: 30 },
    ];
    watchNoWrongFailure([0, 1, 2]);

    for (const c of ['a', 'b', 'c', 'd', 'e']) await send(c);
    await wait(10_000);

    expect(failedIds()).toEqual([sentTempIds[3], sentTempIds[4]].sort());
    expect(pendingTempIds().sort()).toEqual([sentTempIds[3], sentTempIds[4]].sort());
    expect(wronglyFailed).toEqual([]);
  });

  it('저장이 느린 메시지는 다른 메시지가 실패해도 잠깐이라도 실패로 보이지 않는다', async () => {
    server.plan = [
      { type: 'save', delay: 2_500 }, // 저장이 느림
      { type: 'reject', delay: 30 },
    ];
    watchNoWrongFailure([0]);

    await send('느린 메시지');
    await send('거절될 메시지');
    await wait(10_000);

    expect(failedIds()).toEqual([sentTempIds[1]]);
    expect(wronglyFailed).toEqual([]);
  });

  it('같은 내용을 3번 보내고 1번 거절되면 정확히 1개만 실패로 표시한다', async () => {
    server.plan = [
      { type: 'save', delay: 50 },
      { type: 'reject', delay: 30 },
      { type: 'save', delay: 50 },
    ];

    for (let i = 0; i < 3; i++) await send('ㅇㅇ');
    await wait(10_000);

    // 내용이 같아 어느 것이 실패로 보이든 화면은 같다. 개수가 맞는지만 본다
    expect(failedIds()).toHaveLength(1);
    expect(pendingTempIds()).toHaveLength(1);
  });

  it('내 메시지와 상관없는 오류(다른 탭 등)가 와도 저장된 메시지를 실패로 표시하지 않는다', async () => {
    watchNoWrongFailure([0]);

    await send('저장될 메시지');
    await act(() =>
      handleSendErrorFrame(JSON.stringify({ status: 429, code: 'TOO_MANY_REQUESTS', message: '' })),
    );
    await wait(10_000);

    expect(failedIds()).toEqual([]);
    expect(pendingTempIds()).toEqual([]); // 정상 확정
    expect(wronglyFailed).toEqual([]);
  });

  it('대화방을 옮긴 직후 이전 방의 오류가 와도 새 방의 느린 메시지를 실패로 표시하지 않는다', async () => {
    server.plan = [
      { type: 'reject', delay: 2_000 }, // 이전 방: 늦게 거절
      { type: 'save', delay: 4_000 }, // 새 방: 저장이 느림
    ];

    await send('이전 방 메시지');
    await render('other'); // 대화방 이동
    await send('새 방 메시지');
    watchNoWrongFailure([1]);
    await wait(10_000);

    expect(wronglyFailed).toEqual([]);
    expect(failedIds()).not.toContain(sentTempIds[1]);
  });

  it('판정할 수 없으면 실패로 표시하지 않고 안내하며, 기록 재조회는 정해진 횟수에서 멈춘다', async () => {
    const toastError = vi.spyOn(toast, 'error');
    server.plan = [
      { type: 'lose' }, // 서버가 오류 없이 잃음 → 빠진 메시지가 오류 수보다 계속 많다
      { type: 'reject', delay: 30 },
    ];

    await send('유실될 메시지');
    await send('거절될 메시지');
    await wait(10_000);
    const callsAfterJudging = getMessages.mock.calls.length;
    await wait(60_000);

    expect(failedIds()).toEqual([]);
    expect(pendingTempIds()).toHaveLength(2); // "전송 중"으로 남는다
    expect(toastError).toHaveBeenCalledWith(expect.stringContaining('확인하지 못했어요'), {
      id: 'message-send-unresolved',
    });
    // 첫 조회 1 + 전송마다 800ms 뒤 재조회 2 + 판정용 재조회 최대 3
    expect(callsAfterJudging).toBeLessThanOrEqual(6);
    expect(getMessages.mock.calls.length).toBe(callsAfterJudging);
  });

  it('판정을 포기한 메시지가 남아 있어도, 그 뒤에 거절된 메시지는 실패로 표시한다', async () => {
    server.plan = [
      { type: 'lose' }, // 서버가 오류 없이 잃음
      { type: 'reject', delay: 30 },
    ];
    await send('유실될 메시지');
    await send('거절될 메시지 1');
    await wait(10_000); // 판정 포기: 둘 다 "전송 중"으로 남는다
    expect(failedIds()).toEqual([]);

    server.plan = [{ type: 'reject', delay: 30 }];
    await send('거절될 메시지 2');
    await wait(10_000);

    expect(failedIds()).toEqual([sentTempIds[2]]);
    expect(pendingTempIds().sort()).toEqual([...sentTempIds].sort());
  });
});

describe('실제 서버 레이트 리밋 규칙으로 연타 (그리디 리필, 기록 페이지 20건)', () => {
  const burst = async (count: number, gap: number) => {
    server.rateLimited = true;
    bucket.reset();
    const savedOrder = Array.from({ length: count }, (_, i) => i);
    // 어떤 메시지가 거절될지는 끝나야 알 수 있어 기록해 두고 나중에 검사한다
    const failedHistory: number[][] = [];
    unsubscribe = useMessageStore.subscribe((s) => failedHistory.push([...s.failedTempIds]));

    for (let i = 0; i < count; i++) await send(`테스트 ${i + 1}`, gap);
    await wait(15_000);

    const rejectedTempIds = server.rejectedOrder.map((i) => sentTempIds[i]).sort();
    const savedTempIds = savedOrder
      .filter((i) => !server.rejectedOrder.includes(i))
      .map((i) => sentTempIds[i]);
    const everWronglyFailed = failedHistory.flat().filter((id) => savedTempIds.includes(id));
    return { rejectedTempIds, everWronglyFailed };
  };

  it('브라우저에서 해 본 속도(35건, 0.17초 간격)로는 한도에 닿지 않아 모두 저장된다', async () => {
    const { rejectedTempIds } = await burst(35, 170);

    expect(rejectedTempIds).toEqual([]);
    expect(failedIds()).toEqual([]);
    expect(pendingTempIds()).toEqual([]); // 35건 모두 확정
  });

  it('60건을 0.12초 간격으로 보내면, 거절된 메시지만 정확히 실패로 표시되고 저장된 메시지는 한 번도 실패로 보이지 않는다', async () => {
    const toastError = vi.spyOn(toast, 'error');

    const { rejectedTempIds, everWronglyFailed } = await burst(60, 120);

    // 그리디 리필이라 버킷이 빈 뒤에도 일부는 통과해 거절과 저장이 섞인다
    expect(rejectedTempIds.length).toBeGreaterThan(0);
    const firstRejected = Math.min(...server.rejectedOrder);
    expect(server.rejectedOrder.length).toBeLessThan(60 - firstRejected);

    expect(failedIds()).toEqual(rejectedTempIds);
    expect(everWronglyFailed).toEqual([]);
    expect(pendingTempIds().sort()).toEqual(rejectedTempIds); // 저장된 것은 모두 확정
    expect(toastError).toHaveBeenCalledWith(expect.stringContaining('잠시 뒤'), {
      id: 'message-send-error-TOO_MANY_REQUESTS',
    });
  });
});
