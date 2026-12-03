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
`);

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// ---------- 会话工具 ----------
const sessions = {
  create: db.prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, datetime('now', '+30 days'))"),
  get: db.prepare("SELECT s.*, u.username, u.nickname, u.is_admin FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > datetime('now')"),
  del: db.prepare("DELETE FROM sessions WHERE token = ?"),
};

function getUser(req) {
  const sid = (req.headers.cookie || "").match(/(?:^|;\s*)sid=([A-Za-z0-9]+)/);
  if (!sid) return null;
  const row = sessions.get.get(sid[1]);
  return row ? { id: row.user_id, username: row.username, nickname: row.nickname, isAdmin: !!row.is_admin } : null;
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

// ---------- 应用 ----------
const app = express();
app.use(express.json({ limit: "256kb" }));

app.post("/api/register", (req, res) => {
  const { username, password, nickname } = req.body || {};
  if (!username || !/^[A-Za-z0-9_\u4e00-\u9fa5]{2,20}$/.test(username))
    return res.status(400).json({ error: "用户名需 2-20 位（中文/字母/数字/下划线）" });
  if (!password || password.length < 6 || password.length > 64)
    return res.status(400).json({ error: "密码需 6-64 位" });
  const nick = (nickname || username).slice(0, 20);
  const count = db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
  const hash = bcrypt.hashSync(password, 10);
  try {
    const info = db.prepare("INSERT INTO users (username, nickname, pass_hash, is_admin) VALUES (?, ?, ?, ?)")
      .run(username, nick, hash, count === 0 ? 1 : 0);
    res.json({ ok: true, isAdmin: count === 0 });
  } catch (e) {
    res.status(400).json({ error: String(e.message).includes("UNIQUE") ? "用户名已被占用" : "注册失败" });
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
  res.json({ user: u || null });
});

// ---------- 帖子 ----------
app.get("/api/posts", (req, res) => {
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const size = Math.min(20, parseInt(req.query.size) || 10);
  const total = db.prepare("SELECT COUNT(*) AS n FROM posts WHERE status='published'").get().n;
  const rows = db.prepare(`
    SELECT p.id, p.title, p.cover, p.created_at, p.published_at, u.nickname AS author,
      (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments
    FROM posts p JOIN users u ON u.id = p.user_id
    WHERE p.status='published'
    ORDER BY p.published_at DESC LIMIT ? OFFSET ?`).all(size, (page - 1) * size);
  res.json({ total, page, size, posts: rows });
});

app.get("/api/posts/:id", (req, res) => {
  const u = getUser(req);
  const p = db.prepare(`
    SELECT p.*, u.nickname AS author FROM posts p JOIN users u ON u.id = p.user_id WHERE p.id = ?`).get(req.params.id);
  if (!p) return res.status(404).json({ error: "帖子不存在" });
  if (p.status !== "published" && (!u || (u.id !== p.user_id && !u.isAdmin)))
    return res.status(403).json({ error: "帖子未通过审核" });
  res.json({ post: p });
});

app.post("/api/posts", requireAuth, (req, res) => {
  const { title, body, cover } = req.body || {};
  if (!title || title.trim().length < 1 || title.length > 80)
    return res.status(400).json({ error: "标题需 1-80 字" });
  if (!body || body.trim().length < 1 || body.length > 20000)
    return res.status(400).json({ error: "正文需 1-20000 字" });
  const info = db.prepare("INSERT INTO posts (user_id, title, body, cover) VALUES (?, ?, ?, ?)")
    .run(req.user.id, title.trim(), body.trim(), cover || null);
  res.json({ ok: true, id: info.lastInsertRowid, status: "待审核" });
});

app.get("/api/mine", requireAuth, (req, res) => {
  const rows = db.prepare("SELECT id, title, status, created_at FROM posts WHERE user_id = ? ORDER BY id DESC").all(req.user.id);
  res.json({ posts: rows });
});

app.get("/api/posts/:id/comments", (req, res) => {
  const rows = db.prepare(`
    SELECT c.id, c.body, c.created_at, u.nickname AS author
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
    const urls = [];
    for (const f of req.files || []) {
      if (cosClient) {
        // 推到 COS，成功后删除本地临时文件；失败则回退本地 /media/
        try {
          await new Promise((resolve, reject) => {
            cosClient.uploadFile(
              {
                Bucket: COS_BUCKET,
                Region: COS_REGION,
                Key: `media/${f.filename}`,
                FilePath: f.path,
                onProgress: () => {},
              },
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
    res.json({ ok: true, urls });
  } catch (e) {
    res.status(500).json({ error: "上传失败" });
  }
});

app.listen(PORT, "127.0.0.1", () => console.log(`wisteria-api on :${PORT}`));
