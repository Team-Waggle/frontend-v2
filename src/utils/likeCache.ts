import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import type { CommentResponse } from '../types/api/comment';
import type {
  CursorResponsePostDetailResponse,
  PostDetailResponse,
} from '../types/api/posts';

type Likeable = { liked: boolean; likeCount: number };

// likeCount를 주면(서버 응답) 그 값으로, 없으면 liked가 바뀔 때만 ±1 한다
export const applyLiked = <T extends Likeable>(
  item: T,
  liked: boolean,
  likeCount?: number,
): T => {
  if (likeCount !== undefined) {
    if (item.liked === liked && item.likeCount === likeCount) return item;
    return { ...item, liked, likeCount };
  }

  if (item.liked === liked) return item;

  return {
    ...item,
    liked,
    likeCount: Math.max(0, item.likeCount + (liked ? 1 : -1)),
  };
};

// 목록은 다시 불러오지 않는다. 좋아요순 목록에서 카드 순서가 바뀌지 않게 하기 위해서다
export const setPostLikedInCache = (
  queryClient: QueryClient,
  postId: number,
  liked: boolean,
  likeCount?: number,
) => {
  const applyToPost = (post: PostDetailResponse) =>
    post.id === postId ? applyLiked(post, liked, likeCount) : post;

  queryClient.setQueryData<PostDetailResponse>(
    ['post-detail', postId],
    (prev) => (prev ? applyLiked(prev, liked, likeCount) : prev),
  );

  queryClient.setQueriesData<InfiniteData<CursorResponsePostDetailResponse>>(
    { queryKey: ['posts'] },
    (prev) =>
      prev
        ? {
            ...prev,
            pages: prev.pages.map((page) => ({
              ...page,
              data: page.data.map(applyToPost),
            })),
          }
        : prev,
  );

  queryClient.setQueriesData<PostDetailResponse[]>(
    { queryKey: ['team-posts'] },
    (prev) => prev?.map(applyToPost),
  );
};

type CommentListData = { data: CommentResponse[] };

export const setCommentLikedInCache = (
  queryClient: QueryClient,
  postId: number,
  commentId: number,
  liked: boolean,
  likeCount?: number,
) => {
  queryClient.setQueryData<CommentListData>(['comment', postId], (prev) =>
    prev
      ? {
          ...prev,
          data: prev.data.map((comment) =>
            comment.id === commentId
              ? applyLiked(comment, liked, likeCount)
              : comment,
          ),
        }
      : prev,
  );
};
