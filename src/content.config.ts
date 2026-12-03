import { defineCollection, z } from "astro:content";
import { glob } from "astro/loaders";

// 文章集合：字段与 public/admin/config.yml 中 Decap CMS 的字段一一对应
const blog = defineCollection({
  loader: glob({ pattern: "**/*.{md,mdx}", base: "./src/content/blog" }),
  schema: z.object({
    title: z.string(),
    date: z.coerce.date(),
    author: z.string().default("Shiina"),
    cover: z.string().optional(),
    audio: z.string().optional(),
    video: z.string().optional(),
    tags: z.array(z.string()).default([]),
    description: z.string().optional(),
  }),
});

// 更新日志集合：与文章分开，记录网站自身的版本迭代
const updates = defineCollection({
  loader: glob({ pattern: "**/*.md", base: "./src/content/updates" }),
  schema: z.object({
    title: z.string(),
    date: z.coerce.date(),
  }),
});

export const collections = { blog, updates };
