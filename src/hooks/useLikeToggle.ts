import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { likePost, unlikePost } from '../api/post';
import { likeComment, unlikeComment } from '../api/comment';
import { useAuthStore } from '../stores/authStore';
import {
  setCommentLikedInCache,
  setPostLikedInCache,
} from '../utils/likeCache';
import { toggleLike } from '../utils/likeSync';

const isLoggedIn = () => Boolean(useAuthStore.getState().accessToken);

// 모집글 좋아요 토글
export const useTogglePostLike = () => {
  const queryClient = useQueryClient();

  return (postId: number, currentLiked: boolean) =>
    toggleLike(`post-${postId}`, currentLiked, {
      write: (liked, likeCount) =>
        setPostLikedInCache(queryClient, postId, liked, likeCount),
      like: () => likePost(postId),
      unlike: () => unlikePost(postId),
      isActive: isLoggedIn,
      onError: () => toast.error('좋아요를 반영하지 못했습니다.'),
    });
};

// 댓글 좋아요 토글
export const useToggleCommentLike = () => {
  const queryClient = useQueryClient();

  return (postId: number, commentId: number, currentLiked: boolean) =>
    toggleLike(`comment-${commentId}`, currentLiked, {
      write: (liked, likeCount) =>
        setCommentLikedInCache(
          queryClient,
          postId,
          commentId,
          liked,
          likeCount,
        ),
      like: () => likeComment(commentId),
      unlike: () => unlikeComment(commentId),
      isActive: isLoggedIn,
      onError: () => toast.error('좋아요를 반영하지 못했습니다.'),
    });
};
