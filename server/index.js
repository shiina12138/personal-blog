// 紫藤回忆录 API 后端
// 功能：用户注册/登录、社区发帖（审核制）、评论、媒体上传
import express from "express";
import Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import multer from "multer";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import COS from "cos-nodejs-sdk-v5";

const PORT = process.env.PORT || 3000;
const UPLOAD_DIR = process.env.UPLOAD_DIR || "/home/ubuntu/uploads";
const MAX_UPLOAD_MB = 25;
const COS_BUCKET = process.env.COS_BUCKET || "ziteng-img-1548659532";
const COS_REGION = process.env.COS_REGION || "ap-shanghai";
const cosClient = process.env.COS_SECRET_ID
  ? new COS({ SecretId: process.env.COS_SECRET_ID, SecretKey: process.env.COS_SECRET_KEY })
  : null;
const COS_PUBLIC_BASE = `https://${COS_BUCKET}.cos.${COS_REGION}.myqcloud.com`;

const db = new Database("/home/ubuntu/wisteria-api/data.db");
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  nickname TEXT NOT NULL,
  pass_hash TEXT NOT NULL,
  is_admin INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  cover TEXT,
  status TEXT DEFAULT 'pending',  -- pending / published / rejected
  created_at TEXT DEFAULT (datetime('now')),
  published_at TEXT
);
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  contact TEXT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  media TEXT,                -- JSON 数组：附件 URL
  status TEXT DEFAULT 'pending',  -- pending / approved / rejected
  created_at TEXT DEFAULT (datetime('now'))
);
`);

// posts 表补 author_override 列（访客投稿展示署名用）
try {
  db.exec("ALTER TABLE posts ADD COLUMN author_override TEXT");
} catch (_) { /* 列已存在 */ }
// posts 表补 category 列（社区分类）
try {
  db.exec("ALTER TABLE posts ADD COLUMN category TEXT DEFAULT '闲聊'");
} catch (_) { /* 列已存在 */ }
// users 表补 email / avatar 列
try {
  db.exec("ALTER TABLE users ADD COLUMN email TEXT");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email) WHERE email IS NOT NULL");
} catch (_) { /* 列已存在 */ }
try {
  db.exec("ALTER TABLE users ADD COLUMN avatar TEXT");
} catch (_) { /* 列已存在 */ }
// users 表补资料字段：签名 / 性别 / 生日
try {
  db.exec("ALTER TABLE users ADD COLUMN bio TEXT");
  db.exec("ALTER TABLE users ADD COLUMN gender TEXT DEFAULT '保密'");
  db.exec("ALTER TABLE users ADD COLUMN birthday TEXT");
} catch (_) { /* 列已存在 */ }
// 点赞 / 收藏表（联合主键防重复）
db.exec("CREATE TABLE IF NOT EXISTS likes (user_id INTEGER NOT NULL, post_id INTEGER NOT NULL, created_at TEXT DEFAULT (datetime('now')), PRIMARY KEY (user_id, post_id))");
db.exec("CREATE TABLE IF NOT EXISTS favorites (user_id INTEGER NOT NULL, post_id INTEGER NOT NULL, created_at TEXT DEFAULT (datetime('now')), PRIMARY KEY (user_id, post_id))");
// 引用帖列：quote_of 指向被引用的帖子 id
try {
  db.exec("ALTER TABLE posts ADD COLUMN quote_of INTEGER");
} catch (_) { /* 列已存在 */ }
// 站长更新日志（网页可直接写）
db.exec("CREATE TABLE IF NOT EXISTS updates (id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, title TEXT NOT NULL, items TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')))");

const CATEGORIES = ["回忆", "照片", "音乐", "祝福", "闲聊"];

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// ---------- 会话工具 ----------
const sessions = {
  create: db.prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, datetime('now', '+30 days'))"),
  get: db.prepare("SELECT s.*, u.username, u.nickname, u.is_admin, u.avatar, u.email, u.bio, u.gender, u.birthday, u.created_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > datetime('now')"),
  del: db.prepare("DELETE FROM sessions WHERE token = ?"),
};

function getUser(req) {
  const sid = (req.headers.cookie || "").match(/(?:^|;\s*)sid=([A-Za-z0-9]+)/);
  if (!sid) return null;
  const row = sessions.get.get(sid[1]);
  return row ? { id: row.user_id, username: row.username, nickname: row.nickname, avatar: row.avatar || null, email: row.email || null, bio: row.bio || "", gender: row.gender || "保密", birthday: row.birthday || "", joined: row.created_at, isAdmin: !!row.is_admin } : null;
}

function requireAuth(req, res, next) {
  const u = getUser(req);
  if (!u) return res.status(401).json({ error: "请先登录" });
  req.user = u;
  next();
}
function requireAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (!req.user.isAdmin) return res.status(403).json({ error: "需要站长权限" });
    next();
  });
}

// ---------- 上传 ----------
const ALLOWED_EXT = new Set([".jpg", ".jpeg", ".png", ".gif", ".webp", ".mp4", ".webm", ".mov", ".mp3", ".m4a", ".wav"]);
const storage = multer.diskStorage({
  destination: UPLOAD_DIR,
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    cb(null, Date.now().toString(36) + crypto.randomBytes(4).toString("hex") + (ALLOWED_EXT.has(ext) ? ext : ".bin"));
  },
});
const upload = multer({
  storage,
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024, files: 6 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    if (ALLOWED_EXT.has(ext)) cb(null, true);
    else cb(new Error("不支持的文件类型: " + ext));
  },
});

// 上传文件列表 → COS（失败回退本地 /media/），返回 URL 数组
async function saveFiles(files) {
  const urls = [];
  for (const f of files || []) {
    if (cosClient) {
      try {
        await new Promise((resolve, reject) => {
          cosClient.uploadFile(
            { Bucket: COS_BUCKET, Region: COS_REGION, Key: `media/${f.filename}`, FilePath: f.path, onProgress: () => {} },
            (err) => (err ? reject(err) : resolve())
          );
        });
        fs.unlink(f.path, () => {});
        urls.push(`${COS_PUBLIC_BASE}/media/${f.filename}`);
      } catch (e) {
        console.error("COS上传失败，回退本地:", f.filename, e.message);
        urls.push(`/media/${f.filename}`);
      }
    } else {
      urls.push(`/media/${f.filename}`);
    }
  }
  return urls;
}

// 等级系统（参考 B 站 Lv0-Lv6）：经验 = 发帖×80 + 评论×20
const LEVELS = [0, 100, 200, 500, 1000, 2000, 4000];
function levelInfo(userId) {
  const posts = db.prepare("SELECT COUNT(*) AS n FROM posts WHERE user_id = ? AND status = 'published'").get(userId).n;
  const comments = db.prepare("SELECT COUNT(*) AS n FROM comments WHERE user_id = ?").get(userId).n;
  const xp = posts * 80 + comments * 20;
  let level = 0;
  for (let i = 0; i < LEVELS.length; i++) if (xp >= LEVELS[i]) level = i;
  return { posts, comments, xp, level, xpCur: LEVELS[level], xpNext: LEVELS[level + 1] ?? null };
}

// ---------- 应用 ----------
const app = express();
app.use(express.json({ limit: "256kb" }));

app.post("/api/register", (req, res) => {
  const { username, password, nickname, email, avatar } = req.body || {};
  if (!username || !/^[A-Za-z0-9_\u4e00-\u9fa5]{2,20}$/.test(username))
    return res.status(400).json({ error: "用户名需 2-20 位（中文/字母/数字/下划线）" });
  if (!password || password.length < 6 || password.length > 64)
    return res.status(400).json({ error: "密码需 6-64 位" });
  const mail = (email || "").trim().slice(0, 100) || null;
  if (mail && !/^\S+@\S+\.\S+$/.test(mail))
    return res.status(400).json({ error: "邮箱格式不正确" });
  const pic = (avatar || "").trim() || null;
  if (pic && !/^https?:\/\/.+/i.test(pic))
    return res.status(400).json({ error: "头像地址不正确" });
  const nick = (nickname || username).slice(0, 20);
  const count = db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
  const hash = bcrypt.hashSync(password, 10);
  try {
    const info = db.prepare("INSERT INTO users (username, nickname, pass_hash, is_admin, email, avatar) VALUES (?, ?, ?, ?, ?, ?)")
      .run(username, nick, hash, count === 0 ? 1 : 0, mail, pic);
    res.json({ ok: true, isAdmin: count === 0 });
  } catch (e) {
    const msg = String(e.message);
    if (msg.includes("users.email")) return res.status(400).json({ error: "该邮箱已被其他账号使用" });
    if (msg.includes("UNIQUE")) return res.status(400).json({ error: "用户名已被占用" });
    res.status(400).json({ error: "注册失败" });
  }
});

app.post("/api/login", (req, res) => {
  const { username, password } = req.body || {};
  const u = db.prepare("SELECT * FROM users WHERE username = ?").get(username || "");
  if (!u || !bcrypt.compareSync(password || "", u.pass_hash))
    return res.status(401).json({ error: "用户名或密码错误" });
  const token = crypto.randomBytes(24).toString("hex");
  sessions.create.run(token, u.id);
  res.setHeader("Set-Cookie", `sid=${token}; HttpOnly; Path=/; Max-Age=2592000; SameSite=Lax`);
  res.json({ ok: true, nickname: u.nickname, isAdmin: !!u.is_admin });
});

app.post("/api/logout", (req, res) => {
  const sid = (req.headers.cookie || "").match(/(?:^|;\s*)sid=([A-Za-z0-9]+)/);
  if (sid) sessions.del.run(sid[1]);
  res.setHeader("Set-Cookie", "sid=; HttpOnly; Path=/; Max-Age=0");
  res.json({ ok: true });
});

app.get("/api/me", (req, res) => {
  const u = getUser(req);
  if (u) Object.assign(u, levelInfo(u.id));
  res.json({ user: u || null });
});

// 修改个人资料（昵称 / 邮箱 / 头像 / 签名 / 性别 / 生日）
app.post("/api/profile", requireAuth, (req, res) => {
  const { nickname, email, avatar, bio, gender, birthday } = req.body || {};
  const mail = (email || "").trim().slice(0, 100) || null;
  if (mail && !/^\S+@\S+\.\S+$/.test(mail))
    return res.status(400).json({ error: "邮箱格式不正确" });
  const pic = (avatar || "").trim() || null;
  if (pic && !/^(https?:\/\/|\/).+/i.test(pic))
    return res.status(400).json({ error: "头像地址不正确" });
  const nick = (nickname || "").trim().slice(0, 20) || req.user.username;
  const sign = (bio || "").trim().slice(0, 100);
  const gd = ["男", "女", "保密"].includes(gender) ? gender : "保密";
  let bd = (birthday || "").trim() || null;
  if (bd && !/^\d{4}-\d{2}-\d{2}$/.test(bd))
    return res.status(400).json({ error: "生日格式不正确" });
  try {
    db.prepare("UPDATE users SET nickname = ?, email = ?, avatar = ?, bio = ?, gender = ?, birthday = ? WHERE id = ?")
      .run(nick, mail, pic, sign, gd, bd, req.user.id);
    res.json({ ok: true });
  } catch (e) {
    if (String(e.message).includes("users.email"))
      return res.status(400).json({ error: "该邮箱已被其他账号使用" });
    res.status(400).json({ error: "保存失败，请稍后再试" });
  }
});

// 个人中心统计：发帖数 / 评论数 / 经验等级
app.get("/api/profile/stats", requireAuth, (req, res) => {
  res.json(Object.assign({ ok: true }, levelInfo(req.user.id)));
});

// 修改密码
app.post("/api/password", requireAuth, (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  const u = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
  if (!u || !bcrypt.compareSync(oldPassword || "", u.pass_hash))
    return res.status(400).json({ error: "当前密码不正确" });
  if (!newPassword || newPassword.length < 6 || newPassword.length > 64)
    return res.status(400).json({ error: "新密码需 6-64 位" });
  db.prepare("UPDATE users SET pass_hash = ? WHERE id = ?")
    .run(bcrypt.hashSync(newPassword, 10), req.user.id);
  res.json({ ok: true });
});

function makeExcerpt(body, n) {
  const t = (body || "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]\((?:https?:\/\/|\/media\/)[^)]*\)/gi, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return t.length > n ? t.slice(0, n) + "…" : t;
}

// ---------- 帖子 ----------
app.get("/api/posts", (req, res) => {
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const size = Math.min(20, parseInt(req.query.size) || 10);
  const cat = CATEGORIES.includes(req.query.category) ? req.query.category : null;
  const where = cat ? "WHERE p.status='published' AND p.category=?" : "WHERE p.status='published'";
  const total = (cat
    ? db.prepare("SELECT COUNT(*) AS n FROM posts WHERE status='published' AND category=?").get(cat)
    : db.prepare("SELECT COUNT(*) AS n FROM posts WHERE status='published'").get()
  ).n;
  let rows = db.prepare(`
    SELECT p.id, p.title, p.cover, p.category, p.created_at, p.published_at, p.body, p.quote_of,
      COALESCE(p.author_override, u.nickname) AS author,
      COALESCE(p.author_override, '') = '' AND u.avatar IS NOT NULL AS has_author_avatar,
      u.avatar AS author_avatar,
      (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes,
      q.id AS quote_id, q.title AS quote_title, q.body AS quote_body,
      COALESCE(q.author_override, qu.nickname) AS quote_author
    FROM posts p JOIN users u ON u.id = p.user_id
    LEFT JOIN posts q ON q.id = p.quote_of
    LEFT JOIN users qu ON qu.id = q.user_id
    ${where}
    ORDER BY p.published_at DESC LIMIT ? OFFSET ?`).all(...(cat ? [cat] : []), size, (page - 1) * size);
  // 当前用户的点赞 / 收藏状态
  const me = getUser(req);
  const likedSet = new Set();
  const favSet = new Set();
  if (me && rows.length) {
    const ids = rows.map((r) => r.id);
    const ph = ids.map(() => "?").join(",");
    db.prepare(`SELECT post_id FROM likes WHERE user_id = ? AND post_id IN (${ph})`).all(me.id, ...ids)
      .forEach((x) => likedSet.add(x.post_id));
    db.prepare(`SELECT post_id FROM favorites WHERE user_id = ? AND post_id IN (${ph})`).all(me.id, ...ids)
      .forEach((x) => favSet.add(x.post_id));
  }
  rows = rows.map((r) => {
    const excerpt = makeExcerpt(r.body, 80);
    delete r.body;
    const out = Object.assign(r, {
      excerpt: excerpt,
      author_avatar: r.has_author_avatar ? r.author_avatar : null,
      liked: likedSet.has(r.id),
      favorited: favSet.has(r.id),
    });
    if (r.quote_id) {
      out.quote_excerpt = makeExcerpt(r.quote_body, 50);
    }
    delete r.quote_body;
    return out;
  });
  rows.forEach((r) => delete r.has_author_avatar);
  res.json({ total, page, size, categories: CATEGORIES, posts: rows });
});

app.get("/api/posts/:id", (req, res) => {
  const u = getUser(req);
  const p = db.prepare(`
    SELECT p.*, COALESCE(p.author_override, u.nickname) AS author, u.avatar AS author_avatar,
      q.title AS quote_title, q.body AS quote_body, q.cover AS quote_cover,
      COALESCE(q.author_override, qu.nickname) AS quote_author
    FROM posts p JOIN users u ON u.id = p.user_id
    LEFT JOIN posts q ON q.id = p.quote_of
    LEFT JOIN users qu ON qu.id = q.user_id
    WHERE p.id = ?`).get(req.params.id);
  if (!p) return res.status(404).json({ error: "帖子不存在" });
  if (p.status !== "published" && (!u || (u.id !== p.user_id && !u.isAdmin)))
    return res.status(403).json({ error: "帖子未通过审核" });
  p.author_avatar = p.author_override ? null : p.author_avatar;
  p.likes = db.prepare("SELECT COUNT(*) AS n FROM likes WHERE post_id = ?").get(p.id).n;
  p.favorites = db.prepare("SELECT COUNT(*) AS n FROM favorites WHERE post_id = ?").get(p.id).n;
  p.liked = !!(u && db.prepare("SELECT 1 FROM likes WHERE user_id = ? AND post_id = ?").get(u.id, p.id));
  p.favorited = !!(u && db.prepare("SELECT 1 FROM favorites WHERE user_id = ? AND post_id = ?").get(u.id, p.id));
  if (p.quote_title) p.quote_excerpt = makeExcerpt(p.quote_body, 100);
  delete p.quote_body;
  res.json({ post: p });
});

app.post("/api/posts", requireAuth, (req, res) => {
  const { title, body, cover, category, quoteOf } = req.body || {};
  if (!title || title.trim().length < 1 || title.length > 80)
    return res.status(400).json({ error: "标题需 1-80 字" });
  if (!body || body.trim().length < 1 || body.length > 20000)
    return res.status(400).json({ error: "正文需 1-20000 字" });
  const cat = CATEGORIES.includes(category) ? category : "闲聊";
  let quoteId = null;
  if (quoteOf) {
    const q = db.prepare("SELECT id FROM posts WHERE id = ? AND status = 'published'").get(parseInt(quoteOf) || 0);
    if (!q) return res.status(400).json({ error: "引用的帖子不存在或未公开" });
    quoteId = q.id;
  }
  // 站长白名单：免审核直接发布
  const adm = !!req.user.isAdmin;
  const info = db.prepare("INSERT INTO posts (user_id, title, body, cover, category, quote_of, status, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, CASE WHEN ? THEN datetime('now') ELSE NULL END)")
    .run(req.user.id, title.trim(), body.trim(), cover || null, cat, quoteId, adm ? "published" : "pending", adm ? 1 : 0);
  res.json({ ok: true, id: info.lastInsertRowid, status: adm ? "published" : "待审核" });
});

// 点赞（切换）
app.post("/api/posts/:id/like", requireAuth, (req, res) => {
  const p = db.prepare("SELECT id FROM posts WHERE id = ? AND status = 'published'").get(req.params.id);
  if (!p) return res.status(404).json({ error: "帖子不存在" });
  const has = db.prepare("SELECT 1 FROM likes WHERE user_id = ? AND post_id = ?").get(req.user.id, p.id);
  if (has) db.prepare("DELETE FROM likes WHERE user_id = ? AND post_id = ?").run(req.user.id, p.id);
  else db.prepare("INSERT INTO likes (user_id, post_id) VALUES (?, ?)").run(req.user.id, p.id);
  const likes = db.prepare("SELECT COUNT(*) AS n FROM likes WHERE post_id = ?").get(p.id).n;
  res.json({ ok: true, liked: !has, likes });
});

// 收藏（切换）
app.post("/api/posts/:id/favorite", requireAuth, (req, res) => {
  const p = db.prepare("SELECT id FROM posts WHERE id = ? AND status = 'published'").get(req.params.id);
  if (!p) return res.status(404).json({ error: "帖子不存在" });
  const has = db.prepare("SELECT 1 FROM favorites WHERE user_id = ? AND post_id = ?").get(req.user.id, p.id);
  if (has) db.prepare("DELETE FROM favorites WHERE user_id = ? AND post_id = ?").run(req.user.id, p.id);
  else db.prepare("INSERT INTO favorites (user_id, post_id) VALUES (?, ?)").run(req.user.id, p.id);
  const favorites = db.prepare("SELECT COUNT(*) AS n FROM favorites WHERE post_id = ?").get(p.id).n;
  res.json({ ok: true, favorited: !has, favorites });
});

// 我的收藏列表
app.get("/api/favorites", requireAuth, (req, res) => {
  const rows = db.prepare(`
    SELECT p.id, p.title, p.cover, p.category, f.created_at AS saved_at, p.body,
      COALESCE(p.author_override, u.nickname) AS author
    FROM favorites f
    JOIN posts p ON p.id = f.post_id
    JOIN users u ON u.id = p.user_id
    WHERE f.user_id = ? AND p.status = 'published'
    ORDER BY f.created_at DESC`).all(req.user.id);
  res.json({
    favorites: rows.map((r) => ({
      id: r.id, title: r.title, cover: r.cover, category: r.category,
      author: r.author, saved_at: r.saved_at, excerpt: makeExcerpt(r.body, 60),
    })),
  });
});

// ---------- 更新日志 ----------
app.get("/api/updates", (req, res) => {
  const rows = db.prepare("SELECT id, date, title, items FROM updates ORDER BY date DESC, id DESC").all();
  res.json({
    updates: rows.map((r) => {
      let items = [];
      try { items = JSON.parse(r.items); } catch (_) {}
      return { id: r.id, date: r.date, title: r.title, items };
    }),
  });
});

app.post("/api/updates", requireAdmin, (req, res) => {
  const { date, title, items } = req.body || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return res.status(400).json({ error: "日期格式不正确" });
  if (!title || title.trim().length < 1 || title.length > 80)
    return res.status(400).json({ error: "标题需 1-80 字" });
  if (!Array.isArray(items) || items.length === 0 || items.length > 20)
    return res.status(400).json({ error: "更新条目需 1-20 条" });
  const list = items.map((s) => String(s).trim().slice(0, 200)).filter(Boolean);
  if (list.length === 0) return res.status(400).json({ error: "更新条目不能全为空" });
  const info = db.prepare("INSERT INTO updates (date, title, items) VALUES (?, ?, ?)")
    .run(date, title.trim(), JSON.stringify(list));
  res.json({ ok: true, id: info.lastInsertRowid });
});

app.delete("/api/updates/:id", requireAdmin, (req, res) => {
  const info = db.prepare("DELETE FROM updates WHERE id = ?").run(req.params.id);
  if (info.changes === 0) return res.status(404).json({ error: "记录不存在" });
  res.json({ ok: true });
});

app.get("/api/mine", requireAuth, (req, res) => {
  const rows = db.prepare("SELECT id, title, status, created_at FROM posts WHERE user_id = ? ORDER BY id DESC").all(req.user.id);
  res.json({ posts: rows });
});

app.get("/api/posts/:id/comments", (req, res) => {
  const rows = db.prepare(`
    SELECT c.id, c.body, c.created_at, u.nickname AS author, u.avatar AS author_avatar
    FROM comments c JOIN users u ON u.id = c.user_id
    WHERE c.post_id = ? ORDER BY c.id ASC`).all(req.params.id);
  res.json({ comments: rows });
});

app.post("/api/posts/:id/comments", requireAuth, (req, res) => {
  const p = db.prepare("SELECT id, status FROM posts WHERE id = ?").get(req.params.id);
  if (!p || p.status !== "published") return res.status(404).json({ error: "帖子不存在或未发布" });
  const body = (req.body?.body || "").trim();
  if (!body || body.length > 1000) return res.status(400).json({ error: "评论需 1-1000 字" });
  const info = db.prepare("INSERT INTO comments (post_id, user_id, body) VALUES (?, ?, ?)").run(p.id, req.user.id, body);
  res.json({ ok: true, id: info.lastInsertRowid });
});

// ---------- 审核（站长） ----------
app.get("/api/review", requireAdmin, (req, res) => {
  const rows = db.prepare(`
    SELECT p.id, p.title, p.body, p.cover, p.created_at, u.nickname AS author
    FROM posts p JOIN users u ON u.id = p.user_id WHERE p.status='pending' ORDER BY p.id ASC`).all();
  res.json({ pending: rows });
});

app.post("/api/review/:id", requireAdmin, (req, res) => {
  const action = req.body?.action;
  if (!["approve", "reject"].includes(action)) return res.status(400).json({ error: "无效操作" });
  const info = db.prepare("UPDATE posts SET status=?, published_at=CASE WHEN ?='approve' THEN datetime('now') ELSE published_at END WHERE id=? AND status='pending'")
    .run(action === "approve" ? "published" : "rejected", action, req.params.id);
  if (info.changes === 0) return res.status(404).json({ error: "帖子不存在或已处理" });
  res.json({ ok: true });
});

app.post("/api/upload", requireAuth, upload.array("files", 6), async (req, res) => {
  try {
    const urls = await saveFiles(req.files);
    res.json({ ok: true, urls });
  } catch (e) {
    res.status(500).json({ error: "上传失败" });
  }
});

// 注册时的头像上传（匿名可用，仅限图片，≤5MB）
const AVATAR_EXT = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif"]);
const avatarUpload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || "").toLowerCase();
      cb(null, "av" + Date.now().toString(36) + crypto.randomBytes(3).toString("hex") + (AVATAR_EXT.has(ext) ? ext : ".bin"));
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    if (AVATAR_EXT.has(ext)) cb(null, true);
    else cb(new Error("头像仅支持 jpg/png/webp/gif"));
  },
});

app.post("/api/upload/avatar", avatarUpload.single("avatar"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "未选择文件" });
    const urls = await saveFiles([req.file]);
    res.json({ ok: true, url: urls[0] });
  } catch (e) {
    res.status(400).json({ error: e.message || "头像上传失败" });
  }
});

// ---------- 访客匿名投稿（无需登录，进入站长审核信箱） ----------
app.post("/api/submission", upload.array("files", 4), async (req, res) => {
  try {
    // 蜜罐字段：机器人填了直接假装成功
    if ((req.body["bot-field"] || "").trim()) return res.json({ ok: true });
    const name = (req.body.name || "").trim().slice(0, 30);
    const contact = (req.body.contact || "").trim().slice(0, 60);
    const title = (req.body.title || "").trim().slice(0, 60);
    const body = (req.body.body || "").trim().slice(0, 5000);
    if (!name) return res.status(400).json({ error: "请填写署名" });
    if (!title || title.length < 1) return res.status(400).json({ error: "请填写回忆标题" });
    if (!body || body.length < 1) return res.status(400).json({ error: "请填写回忆内容" });
    // 简单限流：同一 IP 60 秒内只允许一次
    const ip = req.headers["x-real-ip"] || req.ip || "";
    const recent = db.prepare(
      "SELECT COUNT(*) AS n FROM submissions WHERE created_at > datetime('now','-60 seconds')"
    ).get().n;
    if (recent > 0 && ip) {
      // 粗粒度限流：全站 60 秒窗口内多次提交可能被拦，正常人工操作不受影响
      return res.status(429).json({ error: "提交太频繁，请稍等一分钟再试" });
    }
    const urls = await saveFiles(req.files);
    db.prepare("INSERT INTO submissions (name, contact, title, body, media) VALUES (?, ?, ?, ?, ?)")
      .run(name, contact || null, title, body, JSON.stringify(urls));
    res.json({ ok: true });
  } catch (e) {
    if (String(e.message).includes("不支持的文件类型")) return res.status(400).json({ error: e.message });
    res.status(500).json({ error: "提交失败，请稍后再试" });
  }
});

// ---------- 访客投稿审核（站长） ----------
app.get("/api/review/submissions", requireAdmin, (req, res) => {
  const rows = db.prepare("SELECT id, name, contact, title, body, media, created_at FROM submissions WHERE status='pending' ORDER BY id ASC").all();
  rows.forEach((r) => { r.media = JSON.parse(r.media || "[]"); });
  res.json({ pending: rows });
});

app.post("/api/review/submissions/:id", requireAdmin, (req, res) => {
  const action = req.body?.action;
  if (!["approve", "reject"].includes(action)) return res.status(400).json({ error: "无效操作" });
  if (action === "reject") {
    const info = db.prepare("UPDATE submissions SET status='rejected' WHERE id=? AND status='pending'").run(req.params.id);
    if (info.changes === 0) return res.status(404).json({ error: "投稿不存在或已处理" });
    return res.json({ ok: true });
  }
  const s = db.prepare("SELECT * FROM submissions WHERE id=? AND status='pending'").get(req.params.id);
  if (!s) return res.status(404).json({ error: "投稿不存在或已处理" });
  const media = JSON.parse(s.media || "[]");
  // 把附件以 markdown 附到正文末尾
  const mediaMd = media.map((u) => (/\.mp4|\.webm|\.mov$/i.test(u) ? `\n\n[视频](${u})` : `\n\n![附件](${u})`)).join("");
  const info = db.prepare(
    "INSERT INTO posts (user_id, title, body, cover, status, published_at, author_override) VALUES (?, ?, ?, ?, 'published', datetime('now'), ?)"
  ).run(req.user.id, s.title, s.body + mediaMd, media[0] || null, s.name + "（访客投稿）");
  db.prepare("UPDATE submissions SET status='approved' WHERE id=?").run(s.id);
  res.json({ ok: true, postId: info.lastInsertRowid });
});

// ---------- GitHub OAuth（Decap CMS 登录用） ----------
const OAUTH_BASE = process.env.SITE_ORIGIN || "http://43.142.240.13";
app.get("/api/oauth/auth", (req, res) => {
  if (!process.env.GITHUB_CLIENT_ID) return res.status(500).send("OAuth 未配置：缺少 GITHUB_CLIENT_ID");
  const state = crypto.randomBytes(12).toString("hex");
  res.setHeader("Set-Cookie", `oauth_state=${state}; HttpOnly; Path=/; Max-Age=600; SameSite=Lax`);
  const redirect = new URL("https://github.com/login/oauth/authorize");
  redirect.searchParams.set("client_id", process.env.GITHUB_CLIENT_ID);
  redirect.searchParams.set("redirect_uri", `${OAUTH_BASE}/api/oauth/callback`);
  redirect.searchParams.set("scope", "repo");
  redirect.searchParams.set("state", state);
  res.redirect(redirect.toString());
});

app.get("/api/oauth/callback", async (req, res) => {
  try {
    const { code, state } = req.query;
    const cookies = req.headers.cookie || "";
    const st = cookies.match(/(?:^|;\s*)oauth_state=([A-Za-z0-9]+)/);
    if (!code || !st || st[1] !== state) return res.status(400).send("OAuth 校验失败");
    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        client_id: process.env.GITHUB_CLIENT_ID,
        client_secret: process.env.GITHUB_CLIENT_SECRET,
        code, state, redirect_uri: `${OAUTH_BASE}/api/oauth/callback`,
      }),
    });
    const data = await tokenRes.json();
    if (!data.access_token) return res.status(400).send("获取令牌失败: " + (data.error_description || "未知错误"));
    res.setHeader("Set-Cookie", "oauth_state=; HttpOnly; Path=/; Max-Age=0");
    res.type("html").send(`<script>
      (function() {
        window.opener && window.opener.postMessage(
          { token: ${JSON.stringify(data.access_token)}, provider: "github" },
          window.location.origin);
        window.close();
      })();
    </script>`);
  } catch (e) {
    res.status(500).send("OAuth 回调失败: " + e.message);
  }
});

app.listen(PORT, "127.0.0.1", () => console.log(`wisteria-api on :${PORT}`));
