// 站点信息配置：改这里即可全站生效
export const SITE_TITLE = "Shiina's Blog";
export const SITE_DESCRIPTION = "记录、思考与分享";

// 首页 Hero 横幅文案（楷体手写风）
export const HERO_TITLE = "Shiina 的时光手记";
export const HERO_SUBTITLE = "记录不是结束，而是另一段回忆的开始 ——";
export const HERO_POEM_LINES = [
  "那些平凡的日子，",
  "都在这里，",
  "酿成了值得回味的句子。",
];

// 侧栏「网站公告」：date 用 MM-DD 格式
export const ANNOUNCEMENTS = [
  { text: "🌸 博客正式上线啦！", date: "12-02" },
  { text: "💜 全新紫藤夜色主题上线", date: "12-02" },
  { text: "📝 后台写作功能已就绪", date: "12-01" },
];

// 侧栏「站长信息」
export const OWNER = {
  name: "Shiina",
  role: "站长 · 记录青春，珍藏回忆",
  bio: "用文字收藏日子，用代码搭建小站。愿多年后再回来翻看，一切都还鲜活。",
};

// 默认作者（后续开放多人发文时的预留字段）
export const DEFAULT_AUTHOR = "Shiina";

// Giscus 评论配置：按 https://giscus.app 生成后填入，repo 填了即自动启用评论区
export const GISCUS = {
  repo: "", // 例："shiina12138/personal-blog"
  repoId: "", // giscus.app 页面生成
  category: "Announcements",
  categoryId: "", // giscus.app 页面生成
};
