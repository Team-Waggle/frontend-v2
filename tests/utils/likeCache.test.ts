import { describe, expect, it } from 'vitest';
import type { InfiniteData } from '@tanstack/react-query';
import { queryClient } from '../../src/lib/queryClient';
import {
  applyLiked,
  setCommentLikedInCache,
  setPostLikedInCache,
} from '../../src/utils/likeCache';
import type {
  CursorResponsePostDetailResponse,
  PostDetailResponse,
} from '../../src/types/api/posts';
import type { CommentResponse } from '../../src/types/api/comment';

const post = (id: number, liked: boolean, likeCount: number) =>
  ({ id, liked, likeCount }) as PostDetailResponse;

const comment = (id: number, liked: boolean, likeCount: number) =>
  ({ id, liked, likeCount }) as CommentResponse;

describe('applyLiked', () => {
  it('좋아요하면 숫자가 1 오르고, 취소하면 1 내려간다', () => {
    expect(applyLiked({ liked: false, likeCount: 3 }, true)).toEqual({
      liked: true,
      likeCount: 4,
    });
    expect(applyLiked({ liked: true, likeCount: 3 }, false)).toEqual({
      liked: false,
      likeCount: 2,
    });
  });

  it('같은 값을 다시 넣으면 숫자가 그대로다', () => {
    const item = { liked: true, likeCount: 3 };
    expect(applyLiked(applyLiked(item, true), true)).toBe(item);
  });

  it('숫자가 0 아래로 내려가지 않는다', () => {
    expect(applyLiked({ liked: true, likeCount: 0 }, false).likeCount).toBe(0);
  });

  it('서버가 준 숫자가 있으면 그 값으로 맞춘다', () => {
    expect(applyLiked({ liked: true, likeCount: 4 }, true, 9)).toEqual({
      liked: true,
      likeCount: 9,
    });
  });
});

describe('setPostLikedInCache', () => {
  it('상세, 홈 목록, 팀 모집글 목록에 함께 반영하고 다른 글은 건드리지 않는다', () => {
    queryClient.setQueryData(['post-detail', 1], post(1, false, 5));
    queryClient.setQueryData<InfiniteData<CursorResponsePostDetailResponse>>(
      ['posts', '', '', '', 'MOST_LIKED'],
      {
        pages: [
          { data: [post(2, false, 0)], nextCursor: 2, hasNext: true },
          { data: [post(1, false, 5)], nextCursor: null, hasNext: false },
        ],
        pageParams: [undefined, 2],
      },
    );
    queryClient.setQueryData(['team-posts', 9], [post(1, false, 5)]);

    setPostLikedInCache(queryClient, 1, true);

    expect(queryClient.getQueryData(['post-detail', 1])).toEqual(
      post(1, true, 6),
    );
    const list = queryClient.getQueryData<
      InfiniteData<CursorResponsePostDetailResponse>
    >(['posts', '', '', '', 'MOST_LIKED']);
    expect(list?.pages[0].data).toEqual([post(2, false, 0)]);
    expect(list?.pages[1].data).toEqual([post(1, true, 6)]);
    expect(queryClient.getQueryData(['team-posts', 9])).toEqual([
      post(1, true, 6),
    ]);
  });

  it('여러 번 불러도 숫자가 한 번만 바뀐다', () => {
    queryClient.setQueryData(['post-detail', 1], post(1, false, 5));

    setPostLikedInCache(queryClient, 1, true);
    setPostLikedInCache(queryClient, 1, true);

    expect(queryClient.getQueryData(['post-detail', 1])).toEqual(
      post(1, true, 6),
    );
  });

  it('캐시에 없는 쿼리는 만들지 않는다', () => {
    setPostLikedInCache(queryClient, 1, true);

    expect(queryClient.getQueryData(['post-detail', 1])).toBeUndefined();
  });
});

describe('setCommentLikedInCache', () => {
  it('해당 글의 댓글 목록에서 그 댓글만 바꾼다', () => {
    queryClient.setQueryData(['comment', 1], {
      data: [comment(10, false, 0), comment(11, false, 2)],
    });

    setCommentLikedInCache(queryClient, 1, 11, true);

    expect(queryClient.getQueryData(['comment', 1])).toEqual({
      data: [comment(10, false, 0), comment(11, true, 3)],
    });
  });
});
