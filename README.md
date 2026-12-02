# personal-blog · 个人博客社区

> 创建日期：2026-12-01
> 目录名：project-001-personal-blog
> 状态：框架已搭建，尚未接入 GitHub / Netlify

## 这是什么

个人作者单人发帖、访客浏览与评论的轻量博客社区。技术方案见 `docs/交接文档.md`：
**Astro（静态生成）+ Decap CMS（可视化后台）+ GitHub（内容仓库）+ Netlify（托管）+ Giscus（评论）**。

## 快速开始

```bash
# 安装依赖
npm install

# 本地开发（http://localhost:4321）
npm run dev

# 构建静态页面（输出到 dist/）
npm run build
```

## 目录结构

```
project-001-personal-blog/
├── public/
│   ├── admin/
│   │   ├── index.html        # 内容后台入口（/admin/）
│   │   └── config.yml        # Decap CMS 配置（核心文件）
│   └── images/               # 文章配图（CMS 上传到仓库）
├── src/
│   ├── content.config.ts     # 文章字段定义（与 admin/config.yml 对应）
│   ├── content/blog/         # 文章存放目录（Markdown）
│   ├── components/
│   │   └── Comment.astro     # Giscus 评论组件（待填配置）
│   ├── layouts/
│   │   └── BaseLayout.astro  # 全局布局
│   └── pages/
│       ├── index.astro       # 首页（文章列表）
│       └── blog/[...slug].astro  # 文章详情页
├── docs/
│   └── 交接文档.md           # 完整方案与操作手册
├── astro.config.mjs          # Astro 配置
├── netlify.toml              # Netlify 构建配置
├── knowledge-base/           # 知识库
└── scripts/                  # 工具脚本
```

## 环境变量

本项目目前不需要任何环境变量（`.env.example` 仅为占位说明）。

## 下一步（对应交接文档步骤）

1. 在 GitHub 创建仓库并推送本项目代码
2. Netlify 导入仓库部署（Build command: `npm run build`，Publish directory: `dist`）
3. Netlify Identity 设为 **Invite only**，只邀请自己的邮箱
4. 访问 `/admin/` 试发第一篇文章
5. 按 `src/components/Comment.astro` 内注释接入 Giscus 评论

## 更新记录

- 2026-12-01 按交接文档搭建项目框架
