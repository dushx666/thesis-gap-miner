// 全量链接自检：把两个入口页里所有本地 href/src 逐条判定文件是否存在。
//
// 为什么要单写一个脚本：DEF-031 的教训是「看起来有链接、实际全断」是静默失败，
// 眼睛扫不出来。批量改动链接后必须机器核一遍，不能靠抽查。
//
// 判定口径：
//   - http(s):// 开头 → 跳过（外链不在本工具职责内）
//   - # 开头 → 跳过（页内锚点）
//   - 其余按页面所在目录解析为绝对路径，existsSync 判定
//   - decodeURIComponent 处理中文与百分号编码

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const PAGES = ["index.html", "docs/index.html", "成果文档/index.html", "2026-杜诗雪-文献缺口挖掘与研究选题.html"];

let total = 0;
const bad = [];

for (const rel of PAGES) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) {
    bad.push({ page: rel, href: "(页面本身不存在)" });
    continue;
  }
  const html = fs.readFileSync(abs, "utf8");
  const dir = path.dirname(abs);
  const re = /(?:href|src)="([^"]+)"/g;
  let m;
  while ((m = re.exec(html))) {
    const raw = m[1];
    if (/^(https?:|mailto:|data:|#|javascript:)/i.test(raw)) continue;
    const clean = raw.split("#")[0];
    if (!clean) continue;
    total++;
    let decoded;
    try { decoded = decodeURIComponent(clean); } catch { decoded = clean; }
    const target = path.resolve(dir, decoded);
    if (!fs.existsSync(target)) bad.push({ page: rel, href: raw });
  }
}

console.log(`扫描 ${PAGES.length} 个页面，本地链接 ${total} 条`);
if (bad.length === 0) {
  console.log("✓ 全部指向真实文件，无断链");
} else {
  console.log(`✗ ${bad.length} 条断链：`);
  for (const b of bad) console.log(`  ${b.page}  →  ${b.href}`);
  process.exitCode = 1;
}
