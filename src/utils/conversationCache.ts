import type { InfiniteData } from '@tanstack/react-query';
import type {
  ConversationResponse,
  CursorResponse,
  MessageResponse,
} from '../types/api/message';

type ConversationPages = InfiniteData<CursorResponse<ConversationResponse>>;

// 받은 메시지를 대화 목록 캐시에 반영하고 그 대화를 맨 앞으로 옮긴다 (서버도 최근 메시지 순).
// 불러온 페이지에 그 대화가 없으면 found: false를 돌려준다
export const applyIncomingMessage = (
  old: ConversationPages,
  msg: MessageResponse,
  isOpen: boolean,
): { data: ConversationPages; found: boolean } => {
  const senderId = String(msg.sender.id);
  let target: ConversationResponse | undefined;

  const pages = old.pages.map((page) => {
    const index = page.data.findIndex((c) => String(c.partner.id) === senderId);
    if (index === -1) return page;
    target = page.data[index];
    return { ...page, data: page.data.filter((_, i) => i !== index) };
  });

  if (!target || pages.length === 0) return { data: old, found: false };

  const updated: ConversationResponse = {
    ...target,
    lastMessage: { id: msg.id, content: msg.content, createdAt: msg.createdAt },
    // 열린 대화방의 메시지는 바로 보고 있으므로 안 읽은 수를 늘리지 않는다
    unreadCount: isOpen ? target.unreadCount : target.unreadCount + 1,
  };
  pages[0] = { ...pages[0], data: [updated, ...pages[0].data] };

  return { data: { ...old, pages }, found: true };
};
