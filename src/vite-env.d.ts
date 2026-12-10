/// <reference types="vite/client" />
/// <reference types="vite-plugin-svgr/client" />

interface ImportMetaEnv {
  readonly VITE_KAKAO_JS_KEY?: string;
}

// vite.config.ts의 define으로 빌드 때 주입된다
declare const __BUILD_ID__: string;
