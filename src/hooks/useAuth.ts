import { useNavigate } from 'react-router';
import { useMutation } from '@tanstack/react-query';
import { postLogout } from '../api/auth';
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
