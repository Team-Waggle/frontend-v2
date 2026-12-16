import { describe, expect, it } from 'vitest';
import type { InfiniteData } from '@tanstack/react-query';
import { applyIncomingMessage } from '../../src/utils/conversationCache';
import type {
  ConversationResponse,
  CursorResponse,
  MessageResponse,
} from '../../src/types/api/message';

const conv = (partnerId: string, unreadCount = 0): ConversationResponse => ({
  partner: {
    id: partnerId,
    username: partnerId,
    profileImageUrl: null,
    position: '',
  },
  unreadCount,
  lastReadMessageId: null,
  lastMessage: { id: 1, content: '이전', createdAt: '2026-12-16T00:00:00Z' },
});

const pages = (
  ...ids: string[][]
): InfiniteData<CursorResponse<ConversationResponse>> => ({
  pages: ids.map((page, i) => ({
    data: page.map((id) => conv(id, 1)),
    nextCursor: i < ids.length - 1 ? i + 1 : null,
    hasNext: i < ids.length - 1,
  })),
  pageParams: ids.map((_, i) => (i === 0 ? undefined : i)),
});

const incoming = (from: string): MessageResponse => ({
  id: 500,
  sender: { id: from, username: from, profileImageUrl: null, position: '' },
  receiver: { id: 'me', username: 'me', profileImageUrl: null, position: '' },
  content: '새 메시지',
  createdAt: '2026-12-16T01:00:00Z',
  readAt: null,
});

const order = (data: InfiniteData<CursorResponse<ConversationResponse>>) =>
  data.pages.map((p) => p.data.map((c) => c.partner.id));

describe('applyIncomingMessage', () => {
  it('보낸 사람의 대화를 첫 페이지 맨 앞으로 옮기고 마지막 메시지와 안 읽은 수를 바꾼다', () => {
    const { data, found } = applyIncomingMessage(
      pages(['a', 'b'], ['c', 'd']),
      incoming('c'),
      false,
    );

    expect(found).toBe(true);
    expect(order(data)).toEqual([['c', 'a', 'b'], ['d']]);
    expect(data.pages[0].data[0].lastMessage).toEqual({
      id: 500,
      content: '새 메시지',
      createdAt: '2026-12-16T01:00:00Z',
    });
    expect(data.pages[0].data[0].unreadCount).toBe(2);
  });

  it('열린 대화방의 메시지는 안 읽은 수를 늘리지 않는다', () => {
    const { data } = applyIncomingMessage(
      pages(['a', 'b']),
      incoming('b'),
      true,
    );

    expect(order(data)).toEqual([['b', 'a']]);
    expect(data.pages[0].data[0].unreadCount).toBe(1);
  });

  it('커서와 페이지 정보는 그대로 둔다', () => {
    const old = pages(['a'], ['b']);
    const { data } = applyIncomingMessage(old, incoming('b'), false);

    expect(data.pageParams).toBe(old.pageParams);
    expect(data.pages.map((p) => [p.nextCursor, p.hasNext])).toEqual([
      [1, true],
      [null, false],
    ]);
  });

  it('불러온 페이지에 없는 대화면 found: false이고 캐시를 바꾸지 않는다', () => {
    const old = pages(['a', 'b']);
    const { data, found } = applyIncomingMessage(old, incoming('z'), false);

    expect(found).toBe(false);
    expect(data).toBe(old);
  });
});
