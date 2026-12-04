// 在服务器上运行：导出已发布社区帖子的图片相关字段 + 图片预警列表
// 用法：scp 本文件到服务器后 `node /tmp/export-community.cjs`，stdout 输出 JSON
const db = require("/home/ubuntu/wisteria-api/node_modules/better-sqlite3")("/home/ubuntu/wisteria-api/data.db");
const posts = db
  .prepare("SELECT id, title, cover, body, category, published_at FROM posts WHERE status = 'published' ORDER BY published_at DESC")
  .all();
const flags = db.prepare("SELECT url FROM image_flags").all();
console.log(JSON.stringify({ posts, flags: flags.map((f) => f.url) }));
