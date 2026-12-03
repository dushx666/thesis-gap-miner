# tools/ — 交付与核查工具

五个独立脚本，都不参与 MVP 运行，只负责「把成果变成别人能打开、能核对的东西」。

```bash
cd tools && npm i     # 只为 build-docs.mjs 装一个 marked
```

| 脚本 | 作用 | 用法 |
|---|---|---|
| `build-docs.mjs` | 把 17 份主文档 markdown 渲染成可直接在浏览器打开的 HTML，输出到 `docs/` | `node build-docs.mjs` |
| `check-links.mjs` | 全量链接自检：把三个入口页的所有本地 `href`/`src` 逐条判定文件是否存在 | `node check-links.mjs` |
| `make-summary.mjs` | 从 `data/<项目>/` 的产物生成**脱敏**成果摘要 `成果数据摘要.json` | `node make-summary.mjs [项目id]` |
| `test-pdf.mjs` | 「点回原文」端点自测：200 / 206 / 416 / 404 四类状态码与字节数 | 先起服务，再 `node test-pdf.mjs` |
| `push-api.mjs` | 在 `github.com` 主站不可达、`api.github.com` 可达的半通网络下，用 Git Data API 完成提交 | 先 `git commit`，再 `node push-api.mjs` |

交付前一次跑全套：`npm run check`（自检 → 渲染 → 再自检，因为渲染会新增产出）。

## 为什么需要 build-docs

仓库根有 `.nojekyll`，GitHub Pages 会原样以 `text/markdown` 返回 `.md`，Chrome 不认这个 MIME —— 老师点开文档得到的是下载框而不是内容。所以主文档必须另出一份 HTML。这一步不是美化，是「能不能打开」的问题。

## 为什么需要 check-links

**「看起来有链接、实际全断」是静默失败**，眼睛扫不出来。本项目已有一次事故（DEF-031）：批量改写链接时短模式先于长模式生效，生成了一批形如 `成果文档/index.html学号-…/docs/README.html` 的路径，本地点击 404、Pages 上也是 404，但页面上看不出任何异常。

所以批量改动链接后必须机器核一遍。脚本口径：外链与页内锚点跳过，其余按页面所在目录解析、`decodeURIComponent` 后判定存在性，有任一缺失即以退出码 1 失败。

## 为什么需要 make-summary

仓库是公开的，`data/` 下是 58 篇他人已发表论文的全文拆片与摘句，推上去等于二次分发，已整目录排除。但「成果可核查」不能因此落空，所以用一份只含计数、比率、类型分布与布尔判定的摘要来承担核验职能。

脚本末尾带脱敏自查：遍历语料文件名与所有抽取字段值，逐条比对输出文件，命中即报错退出（退出码 2）。**不要绕过这个自查。**

## push-api 的适用条件

只在 `git push` 报 `Empty reply from server` 或 `CONNECT tunnel failed, response 502`、但 `curl https://api.github.com` 返回 200 时使用。它把改动拆成 blob → tree → commit → 移动 ref 四步，走 `api.github.com` 而非 `github.com`。

需要环境变量 `GH_TOKEN`（repo 权限）。
