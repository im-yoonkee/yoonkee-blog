import fs from "node:fs";
import path from "node:path";

const slug = process.argv[2];
if (!slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
  console.error("用法: pnpm new <slug>");
  console.error("示例: pnpm new my-first-note");
  console.error("slug 只用小写字母、数字和连字符。");
  process.exit(1);
}

const file = path.join("src/content/posts", `${slug}.md`);
if (fs.existsSync(file)) {
  console.error(`已存在：${file}`);
  process.exit(1);
}

const today = new Date().toISOString().slice(0, 10);
const body = `---
title: 在这里写标题
description: 用一两句说清这篇在讲什么。
date: ${today}
category: notes
tags:
  - 笔记
draft: true
---

开头先用几句讲清你遇到了什么问题。这篇现在是草稿，写完后把 draft 改成 false，或者删掉这一行。

## 第一节

写你实际做了什么。需要行号时在语言后面加上 ln：

\`\`\`ts ln
const answer = 42;
\`\`\`

图片放在 public/，写上宽高。title 会变成图注：

![替代文本](/images/agent-loop.svg "图注写在这里。")

脚注这样写[^1]。

[^1]: 脚注正文。
`;

fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, body);
console.log(`已创建 ${file}`);
