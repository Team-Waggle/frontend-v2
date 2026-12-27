// 글, 댓글 좋아요 PUT/DELETE 응답 (서버 처리 후 값)
export type LikeResponse = {
  liked: boolean;
  likeCount: number;
};
