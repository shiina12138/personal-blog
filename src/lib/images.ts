// 图片与正文工具函数

const PROD = import.meta.env.PROD;

/**
 * 生产环境走 Netlify 图片 CDN（自动缩放 + 转 WebP），开发环境用原图。
 * w 为目标宽度（px）。
 */
export function img(src: string | undefined, w: number): string {
  if (!src) return "";
  if (!PROD) return src;
  const url = /^https?:\/\//.test(src) ? encodeURIComponent(src) : src;
  return `/.netlify/images?url=${url}&w=${w}&fm=webp&q=72`;
}

/**
 * 从 Markdown 正文中提取所有图片地址（含 Markdown 语法与 HTML <img>）。
 */
export function extractImages(body: string | undefined): string[] {
  if (!body) return [];
  const urls: string[] = [];
  const md = /!\[[^\]]*\]\(\s*([^\s)]+)[^)]*\)/g;
  const html = /<img[^>]+src=["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = md.exec(body))) urls.push(m[1]);
  while ((m = html.exec(body))) urls.push(m[1]);
  return urls;
}
