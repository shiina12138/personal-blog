// 站点信息配置：改这里即可全站生效
export const SITE_TITLE = "紫藤回忆录";
export const SITE_DESCRIPTION = "一个大家可以投稿分享回忆的地方，站长审核后展示";

// 首页 Hero 横幅文案（楷体手写风）
export const HERO_TITLE = "紫藤花下的我们";
export const HERO_SUBTITLE = "每一份回忆都值得被收藏 —— 这里是大家共同书写的地方";
export const HERO_POEM_LINES = [
  "把那些闪闪发光的日子，",
  "一朵一朵，",
  "挂上紫藤花架。",
];

// 侧栏「网站公告」：date 用 MM-DD 格式
export const ANNOUNCEMENTS = [
  { text: "🌸 回忆收录站正式上线！", date: "12-02" },
  { text: "📮 访客投稿通道已开放", date: "12-02" },
  { text: "🖼️ 相册墙支持展示正文照片", date: "12-02" },
];

// 侧栏「站长信息」
export const OWNER = {
  name: "Shiina",
  role: "站长 · 审核与守护回忆",
  bio: "这里是大家的回忆集散地。每一篇投稿我都会认真读过，审核通过后就会出现在首页和相册墙。",
};

// 默认作者（投稿人未署名时展示）
export const DEFAULT_AUTHOR = "匿名回忆人";

// Giscus 评论配置：按 https://giscus.app 生成后填入，repo 填了即自动启用评论区
export const GISCUS = {
  repo: "", // 例："shiina12138/personal-blog"
  repoId: "", // giscus.app 页面生成
  category: "Announcements",
  categoryId: "", // giscus.app 页面生成
};
