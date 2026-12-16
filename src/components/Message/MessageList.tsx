import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';

import { useGetConversations } from '../../hooks/useMessage';
import { useInfiniteScroll } from '../../hooks/useInfiniteScroll';

import MessageListItem from './MessageListItem';
import MessageSearchBox from './MessageSearchBox';

const MessageList = () => {
  const navigate = useNavigate();
  const { partnerId } = useParams<{ partnerId: string }>();
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), 400);
    return () => clearTimeout(timer);
  }, [query]);

  const {
    data,
    isLoading,
    isError,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
  } = useGetConversations(debouncedQuery || undefined);
  const { sentinelRef, rootRef } = useInfiniteScroll({
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
  });

  const conversations = data?.pages.flatMap((page) => page.data) ?? [];
  // 다음 페이지만 실패해도 isError가 true가 되므로, 받은 목록은 그대로 보여 준다
  const isListError = isError && !data;

  const handleClickConversation = (userId: string, messageId: number) => {
    if (debouncedQuery) {
      navigate(`/message/${userId}?highlight=${messageId}`);
    } else {
      navigate(`/message/${userId}`);
    }
  };

  return (
    <div className="flex h-full w-[38rem] min-w-0 flex-shrink-0 flex-col items-start gap-[1.7rem] border-r border-solid border-black-20 bg-black-5 p-[2.2rem] max-sm:w-full max-sm:border-0">
      <h1 className="text-[1.6rem] font-[600] leading-[1.5] tracking-[-0.032rem] text-black-100">
        메시지
      </h1>
      <MessageSearchBox value={query} onChange={setQuery} />
      {isLoading && (
        <div className="flex w-full flex-1 items-center justify-center">
          <span className="text-[1.4rem] font-[500] text-black-60">
            불러오는 중...
          </span>
        </div>
      )}
      {!isLoading && isListError && (
        <div className="flex w-full flex-1 flex-col items-center justify-center self-stretch">
          <span className="text-[1.4rem] font-[500] leading-[1.5] tracking-[-0.028rem] text-black-60">
            검색 중 오류가 발생했습니다.
          </span>
        </div>
      )}
      {!isLoading && !isListError && conversations.length === 0 && (
        <div className="flex w-full flex-1 flex-col items-center justify-center self-stretch">
          <span className="text-[1.6rem] font-[500] leading-[1.5] tracking-[-0.032rem] text-black-60">
            {debouncedQuery
              ? '검색 결과가 없습니다.'
              : '대화 중인 메시지가 없습니다.'}
          </span>
        </div>
      )}
      {!isLoading && !isListError && conversations.length > 0 && (
        <div ref={rootRef} className="flex w-full flex-col overflow-y-auto">
          <ul>
            {conversations.map((conversation) => (
              <MessageListItem
                key={conversation?.partner.id}
                conversation={conversation}
                isSelected={partnerId === conversation?.partner.id}
                onClick={() =>
                  handleClickConversation(
                    conversation.partner.id,
                    conversation.lastMessage.id,
                  )
                }
              />
            ))}
          </ul>
          <div ref={sentinelRef} />
          {isFetchingNextPage && (
            <div className="flex w-full justify-center py-[1rem]">
              <span className="text-[1.2rem] font-[500] text-black-60">
                불러오는 중...
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default MessageList;
