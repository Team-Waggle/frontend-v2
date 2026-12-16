/**
 * STOMP 연결이 토큰 갱신에 끊기지 않는지, 재연결 때만 놓친 메시지를 다시 불러오는지,
 * 메시지를 받을 때 재조회 없이 캐시만 고치는지 가짜 STOMP 클라이언트로 확인한다.
 */
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { InfiniteData } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useStompClient } from '../../src/hooks/useStompClient';
import { useAuthStore } from '../../src/stores/authStore';
import { useMessageStore } from '../../src/stores/messageStore';
import type {
  ConversationResponse,
  CursorResponse,
  MessageResponse,
} from '../../src/types/api/message';

type Config = {
  brokerURL?: string;
  onConnect?: () => void;
  onWebSocketClose?: () => Promise<void> | void;
  onDisconnect?: () => void;
};

const clients: FakeClient[] = [];

class FakeClient {
  config: Config;
  connected = false;
  subscriptions: Array<{
    destination: string;
    callback: (frame: { body: string }) => void;
  }> = [];
  activateCount = 0;
  deactivateCount = 0;

  constructor(config: Config) {
    this.config = config;
    clients.push(this);
  }
  configure(config: Config) {
    this.config = { ...this.config, ...config };
  }
  activate() {
    this.activateCount++;
  }
  deactivate() {
    this.deactivateCount++;
    this.connected = false;
  }
  subscribe(destination: string, callback: (frame: { body: string }) => void) {
    this.subscriptions.push({ destination, callback });
  }
  publish() {}

  // 서버와 연결이 맺어진 것처럼
  open() {
    this.connected = true;
    this.subscriptions = [];
    this.config.onConnect?.();
  }
  // 네트워크가 끊긴 것처럼
  async drop() {
    this.connected = false;
    await this.config.onWebSocketClose?.();
  }
  receive(msg: MessageResponse) {
    this.subscriptions
      .filter((s) => s.destination === '/user/queue/messages')
      .forEach((s) => s.callback({ body: JSON.stringify(msg) }));
  }
}

// vi.mock은 파일 맨 위로 끌어올려지므로 FakeClient는 생성할 때 찾는다
vi.mock('@stomp/stompjs', () => ({
  Client: class {
    constructor(config: Config) {
      return new FakeClient(config);
    }
  },
}));
vi.mock('../../src/api/message', () => ({
  getWsToken: vi.fn(async () => 'ott'),
}));

const conv = (partnerId: string): ConversationResponse => ({
  partner: {
    id: partnerId,
    username: partnerId,
    profileImageUrl: null,
    position: '',
  },
  unreadCount: 0,
  lastReadMessageId: null,
  lastMessage: { id: 1, content: '이전', createdAt: '2026-12-16T00:00:00Z' },
});

const incoming = (from: string, id = 500): MessageResponse => ({
  id,
  sender: { id: from, username: from, profileImageUrl: null, position: '' },
  receiver: { id: 'me', username: 'me', profileImageUrl: null, position: '' },
  content: `메시지 ${id}`,
  createdAt: '2026-12-16T01:00:00Z',
  readAt: null,
});

let queryClient: QueryClient;
let root: Root;
let container: HTMLDivElement;
let invalidated: unknown[][];

const render = async (partnerId?: string) => {
  const Probe = () => {
    useStompClient(partnerId);
    return null;
  };
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(Probe),
      ),
    );
  });
  // getWsToken 응답을 기다린다
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
};

const last = () => clients[clients.length - 1];

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0);
  clients.length = 0;
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  invalidated = [];
  const original = queryClient.invalidateQueries.bind(queryClient);
  queryClient.invalidateQueries = ((filters, options) => {
    if (filters?.refetchType !== 'none')
      invalidated.push([...(filters?.queryKey ?? [])]);
    return original(filters, options);
  }) as typeof queryClient.invalidateQueries;
  useAuthStore.setState({ accessToken: 'token-1' });
  useMessageStore.getState().clearRealtimeMessages();
  container = document.createElement('div');
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useStompClient 연결 유지', () => {
  it('액세스 토큰이 갱신돼도 연결을 끊거나 새로 맺지 않는다', async () => {
    await render();
    last().open();
    expect(clients).toHaveLength(1);

    await act(async () => {
      useAuthStore.setState({ accessToken: 'token-2' });
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(clients).toHaveLength(1);
    expect(clients[0].deactivateCount).toBe(0);
    expect(clients[0].connected).toBe(true);
  });

  it('첫 연결에서는 다시 불러오지 않고, 재연결 때 대화 목록과 열린 대화방을 다시 불러온다', async () => {
    await render('partner');
    last().open();
    expect(invalidated).toEqual([]);

    await act(async () => {
      const dropping = last().drop();
      await vi.advanceTimersByTimeAsync(1000);
      await dropping;
    });
    expect(last().activateCount).toBe(2);
    last().open();

    expect(invalidated).toEqual([['conversations'], ['messages', 'partner']]);
  });

  it('토큰이 갱신된 뒤에 끊겨도 재연결로 보고 놓친 메시지를 다시 불러온다', async () => {
    await render('partner');
    last().open();
    await act(async () => {
      useAuthStore.setState({ accessToken: 'token-2' });
      await vi.advanceTimersByTimeAsync(0);
    });

    await act(async () => {
      const dropping = last().drop();
      await vi.advanceTimersByTimeAsync(1000);
      await dropping;
    });
    last().open();

    expect(invalidated).toEqual([['conversations'], ['messages', 'partner']]);
  });

  it('재연결하면 메시지와 오류 큐를 다시 구독한다', async () => {
    await render();
    last().open();
    await act(async () => {
      const dropping = last().drop();
      await vi.advanceTimersByTimeAsync(1000);
      await dropping;
    });
    last().open();

    expect(
      last()
        .subscriptions.map((s) => s.destination)
        .sort(),
    ).toEqual(['/user/queue/errors', '/user/queue/messages']);
  });

  it('로그아웃 뒤 다시 로그인한 첫 연결은 재연결로 보지 않는다', async () => {
    await render('partner');
    last().open();

    await act(async () => {
      useAuthStore.setState({ accessToken: null });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(clients[0].deactivateCount).toBe(1);

    await act(async () => {
      useAuthStore.setState({ accessToken: 'token-2' });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(clients).toHaveLength(2);
    last().open();

    expect(invalidated).toEqual([]);
  });
});

describe('useStompClient 메시지 수신', () => {
  const seedList = (...ids: string[]) =>
    queryClient.setQueryData<
      InfiniteData<CursorResponse<ConversationResponse>>
    >(['conversations', undefined], {
      pages: [{ data: ids.map(conv), nextCursor: null, hasNext: false }],
      pageParams: [undefined],
    });
  const listOrder = () =>
    queryClient
      .getQueryData<
        InfiniteData<CursorResponse<ConversationResponse>>
      >(['conversations', undefined])
      ?.pages[0].data.map((c) => c.partner.id);

  it('목록에 있는 대화면 캐시를 바로 고치고, 그 자리에서는 다시 불러오지 않는다', async () => {
    seedList('a', 'b');
    await render('b');
    last().open();

    act(() => last().receive(incoming('b')));

    expect(invalidated).toEqual([]);
    expect(listOrder()).toEqual(['b', 'a']);
    expect(
      useMessageStore.getState().realtimeMessages.map((m) => m.id),
    ).toEqual([500]);
  });

  it('잠시 동안 온 메시지를 모아 대화 목록을 한 번만 서버 값으로 다시 맞춘다', async () => {
    seedList('a', 'b', 'c');
    await render();
    last().open();

    act(() => {
      last().receive(incoming('a', 501));
      last().receive(incoming('b', 502));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    act(() => last().receive(incoming('c', 503)));
    expect(invalidated).toEqual([]);
    expect(listOrder()).toEqual(['c', 'b', 'a']);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(invalidated).toEqual([['conversations', undefined]]);

    // 다시 맞춘 뒤에 온 메시지는 새로 모은다
    act(() => last().receive(incoming('a', 504)));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(invalidated).toEqual([
      ['conversations', undefined],
      ['conversations', undefined],
    ]);
  });

  it('로그아웃하면 예약한 다시 맞추기를 취소한다', async () => {
    seedList('a');
    await render();
    last().open();
    act(() => last().receive(incoming('a')));

    await act(async () => {
      useAuthStore.setState({ accessToken: null });
      await vi.advanceTimersByTimeAsync(3_000);
    });

    expect(invalidated).toEqual([]);
  });

  it('목록에 없는 대화면 대화 목록만 다시 불러온다', async () => {
    seedList('a');
    await render();
    last().open();

    act(() => last().receive(incoming('a')));
    act(() => last().receive(incoming('z')));
    expect(invalidated).toEqual([['conversations', undefined]]);

    // 바로 다시 불러왔으므로 앞서 예약한 다시 맞추기는 하지 않는다
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(invalidated).toEqual([['conversations', undefined]]);
  });

  it('검색 결과는 바로 다시 부르지 않고 오래된 것으로만 표시한다', async () => {
    seedList('a');
    queryClient.setQueryData(['conversations', 'a'], {
      pages: [{ data: [conv('a')], nextCursor: null, hasNext: false }],
      pageParams: [undefined],
    });
    await render();
    last().open();

    act(() => last().receive(incoming('a')));

    expect(invalidated).toEqual([]);
    expect(
      queryClient.getQueryState(['conversations', 'a'])?.isInvalidated,
    ).toBe(true);
    expect(
      queryClient.getQueryState(['conversations', undefined])?.isInvalidated,
    ).toBe(false);
  });
});
