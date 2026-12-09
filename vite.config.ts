import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import svgr from 'vite-plugin-svgr';

// https://vite.dev/config/
export default defineConfig({
  server: { open: true },
  plugins: [react(), svgr()],
  define: {
    // 쿼리 캐시 영속화의 buster. 배포(GitHub Actions)에서는 커밋 SHA, 로컬에서는 빌드 시각
    __BUILD_ID__: JSON.stringify(process.env.GITHUB_SHA ?? String(Date.now())),
  },
});
