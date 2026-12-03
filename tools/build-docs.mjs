// 把主文档 markdown 渲染成可直接在浏览器打开的 HTML，输出到 docs/。
//
// 为什么必须有这一步：仓库根有 .nojekyll，GitHub Pages 会原样以
// text/markdown 返回 .md，Chrome 不认这个 MIME，点了就是下载框 ——
// 「老师能直接打开」就等于没做到。所以主文档要另出一份 HTML。
//
// 链接重写：md 之间互相引用（见 08-缺陷登记.md）在这里统一改成 .html，
// 因为所有产物平铺在 docs/ 下，按 basename 对齐即可。

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { marked } from "marked";

const ROOT = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const OUT = path.join(ROOT, "docs");
fs.mkdirSync(OUT, { recursive: true });

// [源文件, 输出文件名, 页面标题, 分组]
const DOCS = [
  ["01-需求确认清单.md", "01-需求确认清单.html", "01 需求确认清单", "策划文档"],
  ["02-产品形态说明书.md", "02-产品形态说明书.html", "02 产品形态说明书", "策划文档"],
  ["03-竞品分析报告.md", "03-竞品分析报告.html", "03 竞品分析报告", "策划文档"],
  ["04-PRD.md", "04-PRD.html", "04 产品需求文档 PRD", "策划文档"],
  ["06-试用脚本.md", "06-试用脚本.html", "06 试用脚本", "策划文档"],
  ["07-开发计划.md", "07-开发计划.html", "07 开发计划", "开发"],
  ["08-缺陷登记.md", "08-缺陷登记.html", "08 缺陷登记", "开发"],
  ["tests/report.md", "测试报告.html", "测试报告", "开发"],
  ["成果文档/2026210522-杜诗雪-缺口挖掘助手/06-MVP/README.md", "06-MVP-README.html", "06-MVP 说明", "提交包"],
  // 下面两份是 2026-12-03 为回答「05 到底几个版本」「06 公网链接填哪个」而写的说明。
  // 必须是 md + 渲成 HTML 两份：只留 md 的话，Pages 会当文件下载（DEF-030 同类）。
  ["成果文档/2026210522-杜诗雪-缺口挖掘助手/05-原型/README.md", "05-原型-版本说明.html", "05-原型 版本说明（哪个才是现行版）", "提交包"],
  ["成果文档/2026210522-杜诗雪-缺口挖掘助手/06-MVP/成果数据摘要.md", "成果数据摘要.html", "成果数据摘要（人可读版）", "提交包"],
  ["成果文档/2026210522-杜诗雪-缺口挖掘助手/06-MVP/公网访问链接.md", "06-MVP-公网访问链接.html", "06-MVP 公网访问链接（提交用）", "提交包"],
  ["成果文档/2026210522-杜诗雪-缺口挖掘助手/04-PRD（含所有版本）.md", "04-PRD-全版本.html", "04 产品需求文档（v0.3 / v0.2 / v0.1 全版本）", "提交包"],
  ["成果文档/README.md", "提交包-README.html", "提交包总说明", "提交包"],
  ["成果文档/2026210522-杜诗雪-缺口挖掘助手/过程证据/README.md", "过程证据-README.html", "过程证据说明", "提交包"],
  ["dialog.md", "dialog.html", "对话决策台账", "留痕"],
  ["CHANGELOG.md", "CHANGELOG.html", "变更日志", "留痕"],
  ["README.md", "README.html", "仓库导航 README", "留痕"],
];

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function rewrite(html) {
  return html
    // md 互链 → 同目录 html（丢掉锚点，平铺后锚点无意义）
    .replace(/href="([^"]*?)\.md(#([^"]*))?"/g, (m, base, _a, _b) => {
      const name = base.split("/").pop();
      const target = DOCS.find((d) => path.basename(d[0], ".md") === name);
      return target ? `href="${target[1]}"` : m;
    })
    // 图片相对路径：docs/ 在仓库根下一层
    .replace(/src="screenshots\//g, 'src="../screenshots/')
    .replace(/src="界面截图\//g, 'src="../成果文档/2026210522-杜诗雪-缺口挖掘助手/过程证据/界面截图/');
}

function page(title, group, body) {
  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="light">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · 文献缺口挖掘工具</title>
<style>
:root{
  --purple:#660874; --purple-2:#8a1a9b; --purple-soft:rgba(102,8,116,.08);
  --bg:#ffffff; --bg-2:#f7f6f8; --panel:#ffffff;
  --ink:#161216; --ink-2:#5d5663; --ink-3:#8b8493;
  --line:#d9d4dd; --line-2:#ece9ef;
}
html[data-theme="dark"]{
  --purple:#b06ac0; --purple-2:#cf9bdc; --purple-soft:rgba(176,106,192,.14);
  --bg:#0e0c10; --bg-2:#15121a; --panel:#141117;
  --ink:#f3f0f5; --ink-2:#aca5b6; --ink-3:#7d7688;
  --line:#342d3c; --line-2:#241f2a;
}
*{box-sizing:border-box;border-radius:0}
body{margin:0;background:var(--bg-2);color:var(--ink);
  font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei","PingFang SC",sans-serif;
  font-size:14px;line-height:1.72;-webkit-font-smoothing:antialiased}
a{color:var(--purple);text-decoration:none}
a:hover{text-decoration:underline}
.topbar{height:52px;display:flex;align-items:center;gap:12px;padding:0 20px;
  border-bottom:1px solid var(--line);background:var(--panel);position:sticky;top:0;z-index:10}
.brand-mark{width:26px;height:26px;background:var(--purple);color:#fff;display:grid;place-items:center;
  font-size:12px;font-weight:700;flex:none}
.brand-name{font-weight:700;font-size:13px}
.grp{font-size:11px;color:var(--ink-2);border-left:1px solid var(--line);padding-left:12px}
.spacer{flex:1}
.tbtn{border:1px solid var(--line);background:transparent;color:var(--ink-2);font-size:12px;
  padding:5px 10px;cursor:pointer;font-family:inherit}
.tbtn:hover{border-color:var(--purple);color:var(--purple)}
.wrap{max-width:900px;margin:0 auto;padding:30px 22px 70px}
.doc{border:1px solid var(--line);background:var(--panel);padding:34px 40px}
.doc > *:first-child{margin-top:0}
h1,h2,h3,h4{line-height:1.35;letter-spacing:-.01em}
h1{font-size:23px;margin:0 0 18px;padding-bottom:12px;border-bottom:1px solid var(--line)}
h2{font-size:17px;margin:32px 0 12px;padding-bottom:7px;border-bottom:1px solid var(--line-2)}
h3{font-size:14.5px;margin:24px 0 8px;color:var(--purple)}
h4{font-size:13.5px;margin:18px 0 6px}
p{margin:0 0 12px}
ul,ol{margin:0 0 13px;padding-left:22px}
li{margin-bottom:4px}
li > ul,li > ol{margin-top:4px;margin-bottom:4px}
strong{font-weight:700}
hr{border:0;border-top:1px solid var(--line);margin:26px 0}
blockquote{margin:14px 0;padding:11px 16px;border-left:3px solid var(--purple);
  background:var(--bg-2);color:var(--ink-2);font-size:13px}
blockquote p:last-child{margin-bottom:0}
code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px;
  background:var(--bg-2);border:1px solid var(--line-2);padding:1px 4px;color:var(--ink)}
pre{margin:12px 0;padding:12px 14px;background:var(--bg-2);border:1px solid var(--line-2);
  overflow-x:auto;line-height:1.62}
pre code{background:none;border:0;padding:0;font-size:12px}
table{border-collapse:collapse;width:100%;margin:14px 0;font-size:12.5px;display:block;overflow-x:auto}
th,td{border:1px solid var(--line);padding:7px 10px;text-align:left;vertical-align:top}
th{background:var(--bg-2);font-weight:700;white-space:nowrap}
tbody tr:nth-child(even){background:rgba(0,0,0,.015)}
html[data-theme="dark"] tbody tr:nth-child(even){background:rgba(255,255,255,.022)}
img{max-width:100%;border:1px solid var(--line);margin:8px 0}
.foot{border-top:1px solid var(--line);margin-top:22px;padding-top:13px;font-size:11.5px;
  color:var(--ink-3);display:flex;flex-wrap:wrap;gap:14px}
@media (max-width:720px){ .doc{padding:24px 18px} h1{font-size:20px} .grp{display:none} }
</style>
</head>
<body>
<div class="topbar">
  <div class="brand-mark">缺</div>
  <div class="brand-name">${esc(title)}</div>
  <div class="grp">${esc(group)}</div>
  <div class="spacer"></div>
  <a class="tbtn" href="../index.html">← 成果索引</a>
  <button class="tbtn" id="themeBtn">深色</button>
</div>
<div class="wrap">
  <div class="doc">${body}</div>
  <div class="foot">
    <span>清华大学 MEM · 论文方法课程项目 · 杜诗雪</span>
    <span>·</span>
    <a href="../index.html">成果索引</a>
  </div>
</div>
<script>
(function(){
  var btn=document.getElementById("themeBtn");
  function apply(t){document.documentElement.setAttribute("data-theme",t);
    btn.textContent = t==="dark"?"浅色":"深色"; try{localStorage.setItem("idx-theme",t)}catch(e){}}
  var s="light";
  try{s=localStorage.getItem("idx-theme")|| (window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light")}catch(e){}
  apply(s);
  btn.addEventListener("click",function(){
    apply(document.documentElement.getAttribute("data-theme")==="dark"?"light":"dark");});
})();
</script>
</body>
</html>`;
}

marked.setOptions({ gfm: true, breaks: false });

const built = [];
for (const [src, out, title, group] of DOCS) {
  const p = path.join(ROOT, src);
  if (!fs.existsSync(p)) { console.log(`跳过（不存在）：${src}`); continue; }
  const md = fs.readFileSync(p, "utf8");
  const html = rewrite(marked.parse(md));
  const file = path.join(OUT, out);
  fs.writeFileSync(file, page(title, group, html), "utf8");
  const kb = fs.statSync(file).size / 1024;
  console.log(`✓ ${src} → docs/${out}  ${kb.toFixed(0)} KB`);
  built.push({ out, title, group, kb, src });
}

// docs/ 目录本身在 Pages 上会 404（没有 index.html）。生成一页总目录，
// 顺带给出体积与源文件路径，方便按需直接取用。
const GROUPS = ["策划文档", "开发", "提交包", "留痕"];
const rows = GROUPS.map((g) => {
  const items = built.filter((b) => b.group === g);
  if (!items.length) return "";
  return `<h2>${esc(g)}</h2><table><thead><tr><th>文档</th><th>体积</th><th>源文件</th></tr></thead><tbody>
${items.map((b) => `<tr><td><a href="${b.out}">${esc(b.title)}</a></td><td class="num">${b.kb.toFixed(0)} KB</td><td><code>${esc(b.src || (DOCS.find((d) => d[1] === b.out) || [""])[0])}</code></td></tr>`).join("\n")}
</tbody></table>`;
}).join("\n");

const idxBody = `<h1>文档总目录</h1>
<p>共 ${built.length} 份 HTML，全部由 <code>tools/build-docs.mjs</code> 从仓库根的同名 Markdown 渲染而来。仓库根有 <code>.nojekyll</code>，Pages 会把 <code>.md</code> 以 <code>text/markdown</code> 原样返回，浏览器点击即下载——所以每份文档都另出了一份 HTML。</p>
<p>需要原始 Markdown 提交或引用，点表中「源文件」列的路径，回仓库根取同名文件。</p>
${rows}
<p style="margin-top:26px;font-size:12.5px;color:var(--ink-3)">返回 <a href="../index.html">成果索引</a></p>`;

fs.writeFileSync(path.join(OUT, "index.html"), page("文档总目录", "全部", idxBody), "utf8");
console.log(`\n共 ${built.length} 份文档已渲染到 docs/（含总目录 docs/index.html）`);
