import { useNavigate } from 'react-router';
import { useMutation } from '@tanstack/react-query';
import { postLogout, postRefresh } from '../api/auth';
import { useAuthStore } from '../stores/authStore';
import { signOut } from '../utils/signOut';

// 로그아웃
export const usePostLogout = () => {
  const navigate = useNavigate();
  return useMutation({
    mutationFn: postLogout,
    onSuccess: () => {
      signOut();
      navigate('/');
    },
    onError: (error) => {
      console.log(error);
    },
  });
};

// 액세스 토큰 재발급
export const usePostRefresh = () => {
  const setAccessToken = useAuthStore((state) => state.setAccessToken);
  return useMutation({
    mutationFn: postRefresh,
    onSuccess: (data) => {
      const { accessToken } = data;
      setAccessToken(accessToken);
    },
    onError: (error) => {
      console.log(error);
    },
  });
};
