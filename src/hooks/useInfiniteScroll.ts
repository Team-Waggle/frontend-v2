import { useEffect, useRef, useState } from 'react';

interface UseInfiniteScrollOptions {
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  fetchNextPage: () => unknown;
  rootMargin?: string;
}

// 목록 끝의 sentinel이 보이면 다음 페이지를 부른다.
// 다음 페이지 요청이 실패하면 이어서 부르지 않고, 사용자가 목록 끝을 다시 스크롤해 보이게 하면 다시 부른다.
// 목록이 자기 영역 안에서 스크롤되면 rootRef를 그 영역에 단다
export const useInfiniteScroll = ({
  hasNextPage,
  isFetchingNextPage,
  isFetchNextPageError,
  fetchNextPage,
  rootMargin = '200px',
}: UseInfiniteScrollOptions) => {
  const [sentinel, setSentinel] = useState<Element | null>(null);
  const [root, setRoot] = useState<Element | null>(null);
  const observerRef = useRef<IntersectionObserver | null>(null);

  const canFetch = hasNextPage && !isFetchingNextPage;
  const canFetchAutomatically = canFetch && !isFetchNextPageError;
  const latestRef = useRef({ canFetch, fetchNextPage });
  useEffect(() => {
    latestRef.current = { canFetch, fetchNextPage };
  });

  useEffect(() => {
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        if (!latestRef.current.canFetch) return;
        // 다시 그려지기 전에 콜백이 또 와도 두 번 부르지 않게 한다
        latestRef.current.canFetch = false;
        latestRef.current.fetchNextPage();
      },
      { root, rootMargin },
    );
    observer.observe(sentinel);
    observerRef.current = observer;
    return () => {
      observer.disconnect();
      observerRef.current = null;
    };
  }, [sentinel, root, rootMargin]);

  // 관찰을 다시 시작하면 observer가 현재 상태로 콜백을 한 번 부른다.
  // 불러온 페이지가 화면을 못 채워 sentinel이 계속 보여도 다음 페이지를 이어서 부르기 위해서다
  useEffect(() => {
    const observer = observerRef.current;
    if (!canFetchAutomatically || !observer || !sentinel) return;
    observer.unobserve(sentinel);
    observer.observe(sentinel);
  }, [canFetchAutomatically, sentinel]);

  return { sentinelRef: setSentinel, rootRef: setRoot };
};
