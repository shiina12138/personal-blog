// 站点信息配置：改这里即可全站生效
export const SITE_TITLE = "紫藤回忆录";
export const SITE_DESCRIPTION = "一个收藏照片与回忆的个人相册";

// 首页 Hero 横幅文案（楷体手写风）
export const HERO_TITLE = "紫藤花下的我们";
export const HERO_SUBTITLE = "每一份回忆都值得被收藏 —— 这里是照片栖息的地方";
export const HERO_POEM_LINES = [
  "把那些闪闪发光的日子，",
  "一朵一朵，",
  "挂上紫藤花架。",
];

// 侧栏「网站公告」：date 用 MM-DD 格式
export const ANNOUNCEMENTS = [
  { text: "🌸 回忆收录站正式上线！", date: "12-02" },
  { text: "🖼️ 相册墙支持展示正文照片", date: "12-02" },
];

// 侧栏「站长信息」
export const OWNER = {
  name: "Shiina",
  role: "相册的主人",
  bio: "这里是我的回忆集散地。照片一张一张整理好，挂上紫藤花架，欢迎常来翻看。",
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
