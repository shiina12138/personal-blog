// @ts-check
import { defineConfig } from "astro/config";

// https://astro.build/config
export default defineConfig({
  site: "https://your-site.netlify.app", // 部署到 Netlify 后替换为实际域名
  vite: {
    // 仅本地开发用：/api 与 /media 转发给本地后端（线上由 Nginx 反代，不影响构建产物）
    server: {
      proxy: {
        "/api": "http://127.0.0.1:3000",
        "/media": "http://127.0.0.1:3000",
      },
    },
  },
});
