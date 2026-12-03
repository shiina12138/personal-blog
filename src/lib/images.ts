// 图片与正文工具函数

const PROD = import.meta.env.PROD;
const COS_BASE = "https://ziteng-img-1548659532.cos.ap-shanghai.myqcloud.com";

/**
 * 生产环境：图片全部走腾讯云 COS 直链（不占服务器带宽）；
 * 本地开发用原图。w 参数保留兼容旧调用。
 */
export function img(src: string | undefined, w: number): string {
  if (!src) return "";
  if (!PROD) return src;
  if (/^https?:\/\//.test(src)) return src;
  if (src.startsWith("/images/")) return COS_BASE + src;
  return src;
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
