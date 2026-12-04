// 构建前从服务器拉取社区帖子的图片数据，供相册墙合并展示。
// 失败时降级：沿用上次拉取的缓存（src/data/community-gallery.json），保证构建不中断。
import { execSync } from "node:child_process";
import { writeFileSync, readFileSync, mkdirSync } from "node:fs";

const OUT = new URL("../src/data/community-gallery.json", import.meta.url);
mkdirSync(new URL("../src/data/", import.meta.url), { recursive: true });

try {
  const out = execSync(
    `scp -q scripts/export-community.cjs ubuntu@43.142.240.13:/tmp/export-community.cjs && ` +
      `ssh -o BatchMode=yes -o ConnectTimeout=10 ubuntu@43.142.240.13 "node /tmp/export-community.cjs && rm /tmp/export-community.cjs"`,
    { encoding: "utf8", timeout: 45000 }
  );
  const data = JSON.parse(out.trim());
  writeFileSync(OUT, JSON.stringify(data));
  console.log(`[gallery] 社区相册数据已更新：${data.posts.length} 篇已发布帖子`);
} catch (err) {
  try {
    JSON.parse(readFileSync(OUT, "utf8"));
    console.warn("[gallery] 服务器不可达，沿用本地缓存的社区相册数据继续构建");
  } catch {
    writeFileSync(OUT, JSON.stringify({ posts: [], flags: [] }));
    console.warn("[gallery] 服务器不可达且无缓存，相册墙将只包含博客文章");
  }
}
