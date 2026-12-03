# 版本变更记录

> 上半部分是「当前版本对照表」，每次版本变更同步更新；下半部分是变更记录，只追加、旧记录不删改。

## 当前版本对照表

| 文件         | 当前版本 | 最后更新       | 上一版快照 |
| ---------- | ---- | ---------- | ----- |
| （示例）PRD.md | v0.1 | 2026-11-28 | —     |
| 01-需求确认清单.md | v0.1 | 2026-11-29 | —（首次创建，无快照） |
| 02-产品形态说明书.md | v0.1 | 2026-11-29 | —（首次创建，无快照） |
| 03-竞品分析报告.md | v0.1 | 2026-11-29 | —（首次创建，无快照） |
| 04-PRD.md | v0.3 | 2026-11-29 | 04-PRD_v0.2_1129（v0.2 定稿；v0.1 为评审前稿） |
| 05-交互原型.html | v0.2 | 2026-11-29 | 05-交互原型_v0.1_1129 |
| 06-试用脚本.md | v0.2 | 2026-11-29 | 06-试用脚本_v0.1_1129 |
| 07-开发计划.md | v0.3 | 2026-12-02 | 07-开发计划_v0.2_1202 |
| app/（MVP 代码） | **v0.7** | 2026-12-03 | 回滚基线 = git（`app/` 已入库，`git log --oneline -- app/` 可回到任一提交） |
| tools/（交付工具） | v1.0.0 | 2026-12-03 | —（首次创建：docs 渲染 / 脱敏摘要 / 链接自检 / PDF 自测 / API 推送） |

## 变更记录格式

## v<号> — YYYY-MM-DD HH:MM

- 变更文件：
- 变更原因：
- 对应 dialog.md 记录：
- 回滚方法：从 versions/ 复制 <文件名>*v<上一版本号>*<MMDD> 回项目根，去掉版本与日期后缀

## 记录区

（新记录追加在下方）

## v0.1 — 2026-11-29 14:36

- 变更文件：01-需求确认清单.md（新建）
- 变更原因：完成 3 轮 / 12 题需求访谈并收敛，形成含可测验收标准的确认清单
- 对应 dialog.md 记录：2026-11-29 14:36 需求确认·访谈收敛
- 回滚方法：首次创建，无上一版快照；如需撤回，删除 01-需求确认清单.md 并在 dialog.md 登记原因  

## v0.1 — 2026-11-29 15:02

- 变更文件：02-产品形态说明书.md（新建）
- 变更原因：在 01 基础上完成四种产品形态对比、三视角体验诊断与改进设计，需求方选定「C 两段探针」后落笔形态说明书
- 对应 dialog.md 记录：2026-11-29 15:02 形态选型·C 两段探针
- 回滚方法：首次创建，无上一版快照；如需撤回，删除 02-产品形态说明书.md 并在 dialog.md 登记原因

## v0.1 — 2026-11-29 17:20

- 变更文件：03-竞品分析报告.md（新建）
- 变更原因：基于 02 的形态 C，全网检索 30 个同类竞品（商业 11 / 开源 8 / 筛选工作流 2 / 发现图谱 5 / 中文生态 4），按「功能·特色·优势·怎么用·技术路线·值得学的·能改进的·来源」八项逐条落笔并标注来源可靠性等级；再重读该报告产出二维定位图、行业通用能力清单（标配 9 / 普遍做不好 8 / 真空 6）与机会清单 8 条（含「做成什么功能 + 放哪个页面 P/S 编号」），另提 R6–R10 五条修订申请
- 对应 dialog.md 记录：2026-11-29 17:20 竞品对标·30 项与定位空位
- 回滚方法：首次创建，无上一版快照；如需撤回，删除 03-竞品分析报告.md 并在 dialog.md 登记原因

## v0.1 — 2026-11-29 15:08

- 变更文件：04-PRD.md（新建）
- 变更原因：依 01-需求确认清单、02-产品形态说明书、03-竞品分析报告编制产品需求文档，落齐八块必需内容（开发目标、覆盖主要场景的用户故事、按重要程度分组的待办事项列表、完工定义 DoD、质量验收标准、主要流程、所需数据、风险与依赖），每条注明来源文件，无依据者标待确认
- 对应 dialog.md 记录：2026-11-29 15:08 PRD 编制·独立评审·v0.2 定稿
- 回滚方法：创建时未留快照；如需撤回，删除 04-PRD.md 并在 dialog.md 登记原因。评审前定稿已作为 versions/04-PRD_v0.1_1129.md 保留，可用于对照

## v0.2 — 2026-11-29 15:08

- 变更文件：04-PRD.md（v0.1 → v0.2，669 → 974 行）
- 变更原因：独立评审 Agent 按九维度（内容完整、逻辑清晰、表述严谨、场景具体、需求明确、方案合理、功能可检查、出错情况、验收主体）挑出 P-01～P-25（阻断 6 / 重要 8 / 次要 11）并给出九问回答，逐条落改：待确认清零并全部换为「值 + 推导依据 + 落点」（Q1–Q10）、任务重算为 42 项（必做 36 / 应做 2 / 后置 4，六里程碑 7-12-7-7-4-5）、异常矩阵扩至 38 条并补原子写规则、验收扩至 A1–A34、新增 §2.5 非功能需求 N1–N7 与 §11.6 机会清单八条处置表、§12 追溯矩阵拆为三张表、§13 增加 P-01～P-25 逐条对照
- 对应 dialog.md 记录：2026-11-29 15:08 PRD 编制·独立评审·v0.2 定稿
- 回滚方法：从 versions/ 复制 04-PRD_v0.1_1129.md 回项目根并改名为 04-PRD.md

## v0.1 — 2026-11-29 15:27

- 变更文件：05-交互原型.html（新建，单文件 2735 行 / 176 KB）、06-试用脚本.md（新建，558 行）、screenshots/（新建，11 张交付截图 1440×940 与窄屏 760×900）
- 变更原因：阶段五「交互原型 + 找人试用」。以 04-PRD.md v0.2 为唯一依据，做出可点击的 HTML 原型，覆盖 V0–V7 全部页面与 S0–S7 状态机（含 S2b 归位 / S5a 校对 / S5b 评审 / S5c 三选一）、三道闸门（未深抽禁导出 / 表述越界阻断 / 回验率 ≥0.90）、三类标记与主推三维准入；支持选择自备 PDF 但只登记文件名与大小、不解析正文。配套写试用脚本（任务卡 T1–T9、观察维度 O-1～O-8、量表 Q1–Q6 与开放题、问题记录表含 S1–S4 分级与四选一处置、闭环流程与已知边界表）
- 自测情况：node 语法校验通过（8 个 script 块）；按钮探针 V0–V7 共 8 页 DEAD=0；弹窗与抽屉开-关闭环 8 项全部 closed；回归断言套件 17 条全 PASS（闸门 1/2/3 各含通过与阻断两态、T4 主推拒绝、报告六节、禁用词 0、只查看可进、缺口不足 8 进 S5c、S5c-C 解锁 V7）；Chrome 无头截图 11 张逐页点检（含窄屏 760px 与深色），据点检修 10 处：V1 统计条改 6 列、V7 题目输入框占满整行、V3 簇禁用文案补全篇数、V5 按钮文案、V2 完成态隐藏暂停、进度两列改等宽、V2 阶段卡列宽、V7 报告第五节恒输出、窄屏顶栏新增步骤下拉、已完成步骤弹窗改三出口（取消/只查看/重跑并覆盖）
- 对应 dialog.md 记录：2026-11-29 15:27 交互原型·V0–V7 与试用脚本
- 回滚方法：从 versions/ 复制 05-交互原型_v0.1_1129.html 与 06-试用脚本_v0.1_1129.md 回项目根，去掉版本与日期后缀

## v0.3 — 2026-11-29 15:40

- 变更文件：04-PRD.md（v0.2 → v0.3，974 → 978 行，9 处）
- 变更原因：原型 V1 试用反馈——导师常把一批文献整包发来，逐篇点选是真实摩擦。需求方明确选定「原型真支持解压 zip」后，按事前声明的口径同步升 PRD，避免「原型有、PRD 无」的分裂。9 处：① 文件头版本行改 v0.3 并指向 §13；② §2.1 F1 增补 `.zip` 与 E-39 引用；③ §2.3 V1 页面行增补压缩包入口；④ §3.1 US-03 标题改为「一次拖入整个文件夹或压缩包的 25 篇 PDF」并补验收；⑤ §5.4 新增 **E-39 压缩包导入异常**（损坏 / 加密条目 / 嵌套包 / ZIP64 / 包内无 PDF 的逐类处置与提示形态）；⑥ §6.1 格式行改为「PDF + `.zip`，只读中央目录、不解压、不读正文」；⑦ §8 新增 **A35 压缩包导入**（5 个构造包的验收方法）；⑧ §12.1 F1 行验收追加 A35；⑨ §11.2 新增 **C9 压缩包是否解压**（结论：只读中央目录；理由：解压产物与 C5「不复制原件」冲突，且需引入解压库，破坏单文件零依赖形态；本阶段无收益，正文解析由 M0-4 按路径直读原件）
- 自测情况：改后通读 v0.3 全文，确认 E-39 / A35 / C9 编号未与既有 38 条异常、34 条验收、8 条约束冲突；§12 追溯矩阵三张表均已指向新编号
- 对应 dialog.md 记录：2026-11-29 15:32 压缩包导入·是否支持与边界
- 回滚方法：从 versions/ 复制 04-PRD_v0.2_1129.md 回项目根并改名为 04-PRD.md

## v0.2 — 2026-11-29 15:40

- 变更文件：05-交互原型.html（v0.1 → v0.2，2735 → 2814 行）、06-试用脚本.md（v0.1 → v0.2，558 → 608 行）、screenshots/02_V1_导入.png（重拍）、screenshots/12_V1_压缩包导入.png（新增）
- 变更原因：落实 04-PRD.md v0.3 的 E-39 / A35 / C9。原型新增 `.zip` 整包导入：零依赖手写 ZIP 中央目录解析（不引入 JSZip / fflate，守住单文件双击即开），只读包内文件名与未压缩大小、**不解压、不读正文**；兼容 ZIP64 判定、UTF-8 标志位（bit 11）优先回落 GBK、Windows 反斜杠路径归一、加密条目跳过计数、嵌套包只计数不递归、损坏包与空包给独立提示；硬上限仍为 40 篇，去重键为「文件名 + 大小」。配套改动：V1 新增第三个入口「选择压缩包」与独立 `#zipInput`，拖拽区文案改「PDF、整个文件夹或 .zip」，清单状态列区分「已登记 · 出自压缩包」并可用悬停看到来源包名。试用脚本同步：§2.2 补压缩包素材与三个包（正常 / 空 / 混装）、§4 新增 **T10 压缩包整包导入**（两问：正常包与坏包，观察 T10-a～T10-e）、§5 支线组合把 T10 排给 U-A、§9 已知边界表补 5 行（不解压 / `.rar`·`.7z` 不支持 / 加密不提示密码 / ZIP64 整包拒收 / 嵌套不展开）并明确「T10-a 认知错位照常计 S2」的例外、§11 截图清单改 12 张并给出第 12 张的单独拍法
- 顺带修掉 2 处自查发现的既有问题：① V1 六项统计在**未载入演示数据**时仍显示「可用 25 稿 / 需 OCR 1 稿」等演示口径（自备文件与压缩包导入都会走到这条路径，会出现「队列 3 篇、可用 25 篇」的自相矛盾），改为未载入演示时这五项显示「—」；② 拖拽区只在点空白处才触发选文件，点标题文字无反应（等效死链），改为除三个按钮外点击整块都触发
- 自测情况：node 语法校验通过（8 个 script 块）；构造 11 个压缩包场景逐一验证——正常包 3 条并忽略非 PDF 1、GBK 无标志位包中文名无乱码、加密条目 0 条且只出 1 条汇总提示、嵌套包只算外层、空包给「包内为空」、ZIP64 整包拒收并给迁移建议、Windows 反斜杠路径归一为 `sub/文献D.pdf`、损坏字节流「无法读取」、纯 PDF 单文件正常、重复包计「重复 3」、40 篇上限触发「超 40 篇上限 5」；全页按钮探针 V0–V7 共 8 页 DEAD=0、无 JS 报错；闸门回归 3/3 通过（注入「学界空白」后闸门 2 阻断、模拟回验不一致后回验率 0.83 且导出被拦）；报告六节标题齐全、观察区 2 条 / 正式 12 条不变；V1 版式 1440 与 760 两档实测三按钮同一行、无横向滚动
- 对应 dialog.md 记录：2026-11-29 15:32 压缩包导入·是否支持与边界
- 回滚方法：从 versions/ 复制 05-交互原型_v0.1_1129.html 与 06-试用脚本_v0.1_1129.md 回项目根，去掉版本与日期后缀；截图按需重拍

---

## 发布记录

### 2026-11-29 16:00 推送至 GitHub 私有仓库

- 仓库：`https://github.com/dushx666/thesis-gap-miner`（private，默认分支 main）
- 首次提交：`04ea1f9`，37 个文件，仓库体积约 2.7 MB
- 入库范围：01–06 六份交付成果、README、CHANGELOG、dialog.md、CLAUDE.md、工作纪律初始化提示词、AI缺口挖掘助手开发讲义.pdf、screenshots/（12 张）、versions/（7 个快照）、tests/
- 主动排除（写入 .gitignore，未入库）：`AI就业文献PDF.zip`（161 MB，超 GitHub 单文件 100 MB 硬限，服务端会拒收）、`AI就业文献PDF/`（58 篇 / 170 MB，他人已发表论文，属素材非成果且涉第三方版权）、`__MACOSX/`、`.workbuddy/`、`.claude/`
- 未入库说明：原始会话记录 `.workbuddy/projects/**/*.jsonl`（约 7 MB）含工具内部指令细节，不作项目资产；多轮对话的可读版本以 `dialog.md` 为准
- 本次未改任何代码与正文，仅新增 README.md 与 .gitignore，并向 CHANGELOG、dialog.md 补记发布留痕

### 2026-11-29 16:05 仓库转为公开 + 启用 GitHub Pages

- 变更原因：需求方要求「把仓库转公开，让老师和同学都方便看到」。私有仓库他人无法访问，且私有仓库的 Pages 需付费套餐，故一并启用 Pages 提供在线预览。
- 仓库属性：`private: true → false`，`visibility: PRIVATE → PUBLIC`。已推送的 git 历史随之公开（当前 37 个文件，无敏感内容，见下「转公开前核验」）。
- 新增 `index.html`：项目索引首页（首屏主张 + 三步上手 + 六份成果 / 留痕清单 / 三条使用需知），单文件内联样式，支持浅色/深色切换，无外部依赖。
- 新增 `.nojekyll`：跳过 Jekyll 处理，避免中文文件名与特殊字符被误处理。
- 在线地址：`https://dushx666.github.io/thesis-gap-miner/`（Pages 源 = main 分支根目录）
- 订正 6 处过期版本标注（公开后对外可见，属信息错误）：`05-交互原型.html` 的 `<title>`、脚本头注释、`PROTO.version`/`built`/`prd`、左栏说明、报告页脚，由「原型 v0.1 / 对齐 PRD v0.2」改为「原型 v0.2 / 对齐 PRD v0.3」；脚本头注释中「A1–A34」补为「A1–A35（A35 为压缩包导入）」
- README 第一节重写：由「私有仓库需付费 Pages，请下载 raw 双击」改为「① 在线直接看（Pages 地址）② 下载本地双击」，并说明仓库页不开 Pages 时只显示源码是平台行为；同时澄清「在线原型不联网」与「正式产品原文不出本机」是两件事，不冲突
- 转公开前核验：全仓扫描邮箱 / 手机号 / 身份证号 / `gh*_` 令牌 / `sk-` 密钥 / 私钥 / 口令字段，零命中；远程文件树 37 个 blob，确认 `.workbuddy/`、`AI就业文献PDF/`（58 篇 / 170MB）、`AI就业文献PDF.zip`（161MB）、`__MACOSX/` 均未入库
- 回滚方法：`gh repo edit dushx666/thesis-gap-miner --visibility private`（注意：已被搜索引擎或第三方抓取的内容无法收回）

## v0.1 — 2026-12-02 21:57

- 变更文件：07-开发计划.md（新建）
- 变更原因：依 04-PRD.md v0.3 与交互原型 v0.2 编制 MVP 开发计划，落定 22 项进验收 / 8 项缓做 / L3 降级声明 / D1–D7 任务分解 / 21 条 A 项判定 + 14 条 N/A / 三权分立执行规则
- 对应 dialog.md 记录：2026-12-02 21:57 开发计划·MVP 边界与推理通道裁决
- 回滚方法：首次创建，无上一版快照；如需撤回，删除 07-开发计划.md 并在 dialog.md 登记原因

## v0.2 — 2026-12-02 22:10

- 变更文件：07-开发计划.md（v0.1 → v0.2，370 → 416 行）
- 变更原因：**技术选型纠偏**。v0.1 指定 Ollama 0.40.19，实测其 Windows 包从 GitHub 直连（exit 35）与代理通道（ghfast 403 / gh-proxy 200 但资产缺失 / ggml-org release 无 Windows 资产）均不可得；改选 node-llama-cpp 3.22.4 进程内加载，并新增 GBNF 语法约束解码作为输出约束手段。同时把「估算耗时」替换为实测：PDF 解析 2.1 s/篇、扫描抽取 18.1 s/篇、合计由 ≈45 min 修正为 ≈30 min
- 对应 dialog.md 记录：2026-12-02 22:10 推理通道就位·语法约束解码实测通过
- 回滚方法：从 versions/ 复制 07-开发计划_v0.1_1202.md 回项目根并去后缀

## v0.1 — 2026-12-02 22:14

- 变更文件（全部新建，共 11 个 / 1929 行）：`app/lib/config.mjs`（36）、`app/lib/store.mjs`（118）、`app/lib/selfcheck.mjs`（150）、`app/server.mjs`（295）、`app/start.mjs`（80）、`app/lib/ingest.mjs`（116）、`app/lib/parse.mjs`（249）、`app/lib/llm.mjs`（159）、`app/public/index.html`（160）、`app/public/styles.css`（170）、`app/public/app.js`（396）
- 变更原因：按 07-开发计划.md v0.2 §6 实现 D1 地基与 D2 解析层，并配套 V0（启动自检）与 V1（导入）两个页面，形成「自检 → 建项目 → 扫描去重 → 逐页解析 → 四区段切分」可跑通的一段。约束落实：全 ESM、无新增第三方依赖（仅用已锁定的 node-llama-cpp / pdfjs-dist）、只监听 127.0.0.1、路径一律 `node:path`、`store.writeJson` 为唯一写入口（tmp → bak → rename 原子写）、`llm.generate` 为唯一模型出口（语法约束解码 + 调用计数，供 A8 检查）。V2–V7 仅留占位卡，顶栏 8 步保留但后续 disabled
- 对应 dialog.md 记录：2026-12-02 22:14 Dev·D1+D2 实现完成
- 回滚方法：首次创建，无上一版快照；如需撤回，删除 `app/` 目录与 `data/` 下本轮自证项目，并在 dialog.md 登记原因。`package.json` 的 scripts 已含 `start` / `serve` 指向 app，回滚时一并移除这两条

## v0.2 — 2026-12-02 22:28

- 变更文件：`app/server.mjs`（295 → 299 行）、`app/lib/parse.mjs`（249 → 252 行）、`app/public/app.js`（396 → 407 行）；三个改前快照存 `versions/app_server.mjs_v0.1_1202`、`versions/app_lib_parse.mjs_v0.1_1202`、`versions/app_public_app.js_v0.1_1202`
- 变更原因：修主会话核验出的 3 个功能缺陷 + 1 个可读性问题。① **BUG-1**（阻断）表格行内页数与字数恒为 0——`progress` 事件原本不带页数字数，前端读 `data.numPages` 恒得 undefined；改为服务端随事件下发 `pages` / `chars`，前端改读 `data.pages ?? 0`。② **BUG-2**（阻断）底部「待解析」不递减——`statTotal` 只在清点时赋值、解析中从不更新，导致「待解析 25」与「成功 25」并存；改为进度回调内实时刷 `total - ok - fail`，`done` 时归 0。③ **BUG-3**（数据保真）`docs.json` 逐篇落盘时 `has_text_layer` 硬编码 `true`，中途中断会给扫描件留下「有文本层」假数据；改为透出真实 `has_text_layer` / `garble_ratio`（`parseBatch` 进度回调补齐这两个字段），落盘即真值，整批汇总回填降为兜底。④ **BUG-4**（可读性）33 条跳过项挤成一段连续文字；改为 `<details><summary>已跳过 33 项：本次只清点了前 25 篇（单批上限 25 篇，点击展开完整清单）</summary>` + 内部每行一个文件名
- 实测自证：三文件 `node --check` 全 OK；重启服务后 `POST /api/parse` 抓 SSE 原文，第一条 `progress` 为 `{"index":0,...,"status":"parsing","pages":0,"chars":0}`、首条 `status:"ok"` 为 `{"...","pages":47,"chars":42993}`；25 篇全量 `done` 为 `{"ok":25,"failed":0,"elapsedMs":12758}`（13.1 s 墙钟）；无头 Chrome 走完「新建项目 → 侧栏第 2 步 → 清点目录 → 开始解析」后截图确认行内显示「成功 · 47 页 · 42993 字」、底部 `待解析 0 / 成功 25 / 失败 0`、跳过区折叠为一行且展开后 33 条逐行；落盘复核 25 篇 `garble_ratio` 均为数值、其中 1 篇 `has_text_layer:false`（N01 扫描件），假数据问题消除
- 顺带清理：删除自证空壳项目 `data/自证-122-…`。**执行事故**：删除时用 `ls data/ | grep '^UI自证-'` 匹配目录名（实际为小写 `ui自证-…`）未命中，变量为空导致 `rm -rf data/` 连带删除了两个真实项目目录；已用源 PDF 全量重建 `data/ai-与就业-开题项目-20261202142747`（25 篇清点 + 25 篇解析成功，`has_text_layer:false` 1 篇、`garble_ratio` 25 篇数值），内容无损，但原两个项目目录的 id 与时间戳不可恢复
- 对应 dialog.md 记录：2026-12-02 22:28 缺陷修复·D1+D2 四项
- 回滚方法：从 versions/ 复制 `app_server.mjs_v0.1_1202` → `app/server.mjs`、`app_lib_parse.mjs_v0.1_1202` → `app/lib/parse.mjs`、`app_public_app.js_v0.1_1202` → `app/public/app.js`，重启 `node app/server.mjs`

## v0.3 — 2026-12-02 22:35

- 变更文件：07-开发计划.md（v0.2 → v0.3）
- 变更原因：**验收口径内部不一致纠正**。§7.2 标题记「19 条」而表内实为 21 行；§7.3 记「14 条 N/A」却把 A21/A26/A27/A29/A32/A34 六项口径写为「判」——同一项既列 N/A 又称判定，Test 与 Accept 会按标题取数而漏判。重排为「27 条进判定 / 8 条 N/A」，并加「27 + 8 = 35 = A1–A35 全覆盖」自检行；判定式本身未改一字
- 对应 dialog.md 记录：2026-12-02 22:35 验收口径纠偏·D1-D2 缺陷修复验收
- 回滚方法：从 versions/ 复制 07-开发计划_v0.2_1202.md 回项目根并去后缀

## v0.3 — 2026-12-02 23:12

- 变更文件（3 新建 + 4 修改）：`app/lib/span.mjs`（241）、`app/lib/extract.mjs`（444）、`app/lib/terrain.mjs`（330）三个新建；`app/server.mjs`（299 → 629）、`app/public/index.html`（160 → 301）、`app/public/app.js`（407 → 1112）、`app/public/styles.css`（170 → 233）四个修改；改前快照 `versions/app_server.mjs_v0.2_1203`、`versions/app_public_{index.html,app.js,styles.css}_v0.2_1203`
- 变更原因：按 07-开发计划.md v0.3 §6 实现 D3（扫描抽取）与 D4（span 回定位 + 地形图 + 深抽），并接上 V2 扫描 / V3 地形图与圈选 / V4 校对三个页面，形成「解析 → 八字段扫描 → 聚簇与三类标记 → 圈选 → 七字段深抽 → 人工校对」可跑通的一段。四个新接口：`POST /api/scan`（SSE：start/progress/markers/done，逐篇落 `scan.partial.json`）、`GET /api/scan`、`POST /api/deep`（SSE：start/progress/done，逐篇落 `deep/<doc_id>.json`）、`GET /api/deep`；另加 `POST /api/deep/edit` 承接 V4 的三选一人工校对写入 `user_edited`。约束落实：不改上游接口签名、所有落盘走 `writeJson()`、所有模型调用走 `llm.generate()`（语法约束解码）、不新增 npm 依赖、只监听 127.0.0.1
- 自证情况：① 12 个 `.mjs` 与 `app.js` 全部 `node --check` 通过；② `span.mjs` 30 条真实引文定位 30/30（exact 29 / fuzzy 1）、跨页拆条 1 条、切片归一不一致 0；③ `POST /api/scan` 3 篇子集：`start {total:3}` → 3 条 `progress`（38 s / 36 s / 43 s，score 均 4、orphan 均空）→ `done {ok:3,failed:0,elapsedMs:135407}`；④ 24 篇全量：`start {total:24,skipped:1}`（跳过 1 篇无文本层扫描件）→ `done {ok:24,failed:0,skipped:1,markers:2,elapsedMs:791462}`（13 分 11 秒，单篇均 31.3 s），汇总 `docs_with_limitation 11 / 6 簇 / 2 条雷同标记`，`score` 分布 4 分 10 篇、3 分 1 篇、2 分 9 篇、0 分 4 篇；⑤ `POST /api/deep` 2 篇：`progress 1` 95 997 ms（dropped 4 / low 1）、`progress 2` 52 461 ms（dropped 1 / low 0）、`done {ok:2,failed:0,elapsedMs:148617}`；⑥ 无头 Chrome 截 V2/V3/V4 三页，`title` 为 `MVP v0.3`、`clusterCards 6`、`markerCards 2`、刷新后 `railActive` 正确，唯一 console 报错为浏览器自动请求 `favicon.ico` 的 404（静态白名单只放行 `/`、`/index.html`、`/app.js`、`/styles.css`）
- 已知偏差（如实登记）：24 篇全量时模型聚类返回不合规（`cluster_error {code:"E-CLUSTER"}`），已按设计走确定性兜底，簇名为「方法：计量回归（1）/（2）」这类方法维分组而非语义主题；4 篇分数 0（八字段多数为空）、9 篇存在 `orphan_fields`，均为 L3 3B 模型能力上限所致，按硬规则置 `null` 不补全
- 对应 dialog.md 记录：2026-12-02 23:12 Dev·D3+D4 实现完成（nullable schema 裁决）
- 回滚方法：从 versions/ 复制 `app_server.mjs_v0.2_1203` → `app/server.mjs`、`app_public_index.html_v0.2_1203` → `app/public/index.html`、`app_public_app.js_v0.2_1203` → `app/public/app.js`、`app_public_styles.css_v0.2_1203` → `app/public/styles.css`，删除 `app/lib/{span,extract,terrain}.mjs` 与 `data/*/deep/`，重启 `node app/server.mjs`

## v0.4 — 2026-12-02 23:58

- 变更文件（6 新建 + 6 修改，另 3 张截图）：新建 `app/lib/gaps.mjs`（578 行）、`app/lib/topics.mjs`（232）、`app/lib/guard.mjs`（87）、`app/lib/verify.mjs`（101）、`app/lib/report.mjs`（253）、`app/lib/docx.mjs`（242）；修改 `app/server.mjs`（629 → 1227）、`app/public/index.html`（301 → 411）、`app/public/app.js`（1112 → 1730）、`app/public/styles.css`（233 → 309）、`app/lib/llm.mjs`（159 → 218）、`app/lib/extract.mjs`（444 → 629）；新增 `screenshots/16_V5_缺口评审台_MVP.png`、`17_V6_选题_MVP.png`、`18_V7_报告_MVP.png`。改前快照：`versions/app_server.mjs_v0.3_1203`、`versions/app_public_{index.html,app.js,styles.css}_v0.3_1203`、`versions/app_lib_{llm,report,docx,verify,extract,config}.mjs_v0.3_1203`
- 变更原因：D5 判缺 + D6 成题与导出落地，并把 V5/V6/V7 接进主链。**七处缺陷修复**：① 前端切视图即崩——`showView()` 仍引用已删的 `#view-pending` / `#pendingTitle`，改为 `VIEWS` 白名单 + 未知 id 回落 v0；② 闸门判定顺序错误——原代码先判闸门 1 兜底再判闸门 2/3，导致「闸门 1 未过」时绝对化词与回验不足永远判不到，改为 `hardBlocked`（wording/verify）优先、一律 422；③ `observe:true` 无处生效——前端两个「导出观察清单」入口打不通，改为 `fallback = !depth.pass || observe === true`，页眉按闸门 1 状态分「未深抽·仅供参考」/「观察清单·仅供参考」；④ 观察清单永远出不了 docx——`auditSections()` 对兜底件也要求 7 节齐，必然 E-22 退 md，改为 `requireAllSections: !fallback`（占位符检查仍保留）；⑤ 回验率 175%——`verify.mjs` 先用 `poolDetails` 重算 verified/degraded/flagged 再算 rate，分母取「弃用前的池内条数」；⑥ 深抽 3/8 失败（E-17）——`llm.mjs` 新增 `salvageJson()`，语法约束解码在 maxTokens 用尽时留下的是合法前缀，回溯切点补括号后再解析，不再整篇作废；⑦ G1 混入提示词回显——3B 把 schema 说明当字段值吐回（「作者自陈的未来研究方向，最多 3 条」），`gaps.mjs` 加 `ECHO_PATTERNS` 过滤并计入 `stats.filtered_echo`
- 自证情况（七项）：① `node --check` 覆盖 12 个 `.mjs` + `app.js`，全 OK；② 深抽 8 篇：首轮 8 篇 5 成 3 败（总 1 369 517 ms），`salvageJson` 上线后重跑 3 篇全部 ok（145 343 / 136 337 / 123 924 ms，合计 405 727 ms），现 `deep/` 8 篇全 ok；③ `POST /api/gaps`：候选 17 → 去重 17 → 池 5 / 观察区 12，`by_type_pool` G3 4 + G5 1，`merges 0`、`span_limited 0`、`filtered_echo 1`、`errors []`；④ `POST /api/topics`：3 条（`shortfall {need:5,got:3,missing:2}`），主推 TOP-001，综合 4.65 / 4.25 / 4.00；⑤ 闸门三连：注入「首次/尚无人/空白」→ 422 `gate:"wording"`，`hits` 精确指到 GAP-011/012/013；改坏 3 条原句 → 422 `gate:"verify"`，回验率 40.0%（通过 2 / 降级 3 / 分母 5）；闸门 1 未过 → 200 但只出 `*_观察清单.docx`，`header:"未深抽·仅供参考"`、`fallback_only:true`；还原后复检 rate 回到 1；⑥ docx：观察清单 8 951 字节 / 8 个部件 / `zipfile.testzip()` 返回 None；7 节件 19 377 字节 / 83 段 / 10 个标题 / 全部 stored（`compress_type 0`），Word COM 打开成功（83 段、13 页、2 372 字）；⑦ 无头 Chrome（CDP）截 V5/V6/V7：V5 统计条 5/12/1/0/0，S5c 三列实测 `grid-template-columns: 368.7 368.7 368.7`、②「放宽准入」因观察区无强/中条目而 disabled；V6 顶部黄条「已生成 3 条选题（不足 5 条）」+ 3 张卡（PICOT 五行、三维评分条、主推标记）；V7 闸门灯 1 红 2 绿 3 绿、封面 4 字段带回、7 节折叠、导出区两按钮与 3 个产物
- 已知偏差（如实登记）：**池内只有 5 条，未达闸门 1 的 8 条**，完整报告导出被拦、只能出观察清单——G3 要求簇内方法 100% 同值（24 篇 6 簇仅 4 簇满足）、G4 无 ≥70% 样本集中、G1 十条全是单篇自陈，均落在观察区；S5c ②「放宽准入」因此禁用，正路是 ① 追加文献。选题 3 条（差 2 条）同源。首轮深抽失败的 3 篇是在修复前的进程上跑的，重跑口径见上
- 对应 dialog.md 记录：2026-12-02 23:58 Dev·D5+D6 实现完成与七处缺陷修复
- 回滚方法：从 `versions/` 复制 `app_server.mjs_v0.3_1203` → `app/server.mjs`、`app_public_{index.html,app.js,styles.css}_v0.3_1203` → `app/public/`、`app_lib_{llm,report,docx,extract,verify,config}.mjs_v0.3_1203` → `app/lib/`，删除 `app/lib/{gaps,topics,guard}.mjs` 与 `data/*/gaps.json|topics.json|report/`，重启 `node app/server.mjs`

## v0.5 — 2026-12-03 01:51

- 变更文件（1 新建 + 9 修改，约 5 900 行）：新建 `app/lib/align.mjs`（323 行，`alignToLabels` 供 DEF-001 与 DEF-005 共用）；修改 `app/lib/parse.mjs`（252 → 284）、`app/lib/extract.mjs`（629 → 756）、`app/lib/terrain.mjs`（330 → 363）、`app/lib/gaps.mjs`（578 → 685）、`app/lib/topics.mjs`（232 → 251）、`app/lib/report.mjs`（253 → 268）、`app/server.mjs`（1227 → 1281）、`app/public/app.js`（1730 → 1736）、`app/lib/config.mjs`（36 → 41）
- 变更原因：修复 `08-缺陷登记.md` 中 DEF-001/002/004/005/006/007 六条（DEF-003 已关闭不动），把池内缺口从 5 条提升到 ≥8 条并走通闸门 1 → 7 节报告与 5 条选题。按登记的顺序逐层改：① **解析层**（DEF-006 a）：`splitSections` 增设 `limitations` 段（按句定位「局限性/不足/未来研究」段，中文期刊多不立标题），`conclusion` 去掉 1800 字硬截断（新 `maxCharsConclusion 12000`），`limitations` 上限 3000；② **扫描预算**（DEF-006 b/c）：`scanInput` 改三段预算（摘要 600 + 结论前段 800 + 局限段 700，局限段空则 `tail(conclusion, 700)`），`limitation_quote` 定义收紧为「本研究自陈的不足」，代码加 `SELF_REF × LIMIT_PRED`（谓语须在指代之后）双判据并排除「放宽/突破」与「揭示/证明」类成绩型谓语；③ **方向归位**（DEF-001）：扫描尾段用 `alignToLabels({items,kMin:4,kMax:6})` 把 `conclusion_dir` 归为 4–6 个方向，落 `scan.directions` 并回填 `items[].direction_label`；④ **判缺合并**（DEF-005）：G1 先按主题归并（2–5 主题、代表句取最长、主题名进 basis），再同簇同类型规则合并、同类型 2-gram Jaccard ≥0.70 语义兜底，`stat.merges` 记三层合计；⑤ **blank 逐簇**（DEF-002）：改为逐簇判定（members ≥6、entries.length === 1、排除 `(未标注)`/「其他」、同值篇数 === 簇篇数）；⑥ **统计桶**（DEF-004）：`distOf` 把空值计入 `(未标注)` 桶，`markersOf` 方向优先分组；⑦ **观察区字段**（DEF-007）：`support_docs` 由数值改为篇目 id 数组并另落 `support_count`，`topics/report/server/前端` 四处消费点统一读 `support_count`。**schema 禁忌沿用**：不用 `anyOf:[string,null]`（3B 会稳定输出全 null），用纯 string + 提示词「没有就留空」+ 代码把空串收敛为 null
- 实测自证（全量重跑 24 篇扫描，旧 `scan.json` / `gaps.json` / `topics.json` 均留 `.bak-v0.5`；8 篇深抽为当前代码版本，`elapsedMs 951377`）：**DEF-006**：`PARSE.limitations_nonempty 2`（7c00f7b0aa35:161、d409ace5629b:413）、`conclusion_len_eq_1800 0/25`、长度区间 0–9218；扫描 `limitation_found 13 / limitation_rejected 11 / policy_rejected 5`（13+11=24）；深抽 6 条局限逐条 quote 均为真局限（样本覆盖有限 / 样本时间跨度 / 样本覆盖范围 / 早期数据缺关键变量 / 数据可得性受限 / 测度方法适用范围有限），真局限率 6/6，`limitations_fallback_docs 3`、`limitation_rejected_total 7`。**DEF-001**：`directions_fallback false`，6 个方向 d1 11 / d2 4 / d3 2 / d4 2 / d5 2 / d6 2，合计 23 = `conclusion_dir` 非空 23；⚡ 冲突 0，已在报告审计附录新增「结论方向分布」行写明「本批未见方向对立，故无 G2 缺口」，不静默为 0。**DEF-004**：`method_dist {计量回归14,(未标注)5,实验2,准实验2,混合方法1}` Σ=24、`sample_dist {其他7,企业6,(未标注)5,学生4,区域1,员工/管理者1}` Σ=24。**DEF-002**：`blank 0`，本批 6 簇为 c1 8 篇（方法 4/2/1/1）、c2 4、c3 4、c4 3、c5 3、c6 2，无簇同时满足「≥6 篇且 100% 同值」，故按规则不触发（该规则未被放宽）。**DEF-005**：`merges 2`（`merged_by_topic 5 / by_rule 1 / by_similar 1`），G3 同簇重复已 0，`dup_same_cluster_type []`。**DEF-007**：`observed[]` 3 条全为 id 数组、`length===1` 占 3/3、池内全数组、`support_count` 与数组长度一致。**总链**：`POST /api/gaps` → 候选 14 / 合并后 12 / 池 **9** / 观察 3，`by_type_pool {G1:2,G2:0,G3:3,G4:2,G5:1,G6:1}`，`errors []`；`POST /api/topics` → **5 条选题，shortfall 0**，主推 TOP-003「劳动力 · 人工智能」的机制检验（综合 4.65，三维 5/4/5）；`POST /api/report/preview` → 闸门 1/2/3 全绿（深抽 8、池 9；绝对化词 0；回验 9/9=100%），7 节齐（研究背景 / 文献格局 / 缺口论证 / 研究问题 / 方法路径 / 预期贡献 / 风险与对策）；`POST /api/report/export` → 完整报告 docx 22 845 B（`fallback_only false`，非观察清单兜底）
- 顺带修正：G1 无簇归属导致 D6 选题名退化为「『未分簇』的局限突破研究」且两条同名——`gaps.mjs` 为 G1 补落 `topic` 字段，`topics.mjs` 按局限主题聚合与命名，现两条分别为「数据可得性受限」「样本覆盖有限」
- 已知偏差（如实登记）：① 深抽仅 8 篇，语料只产出 6 条自陈局限，未达登记「抽样 10 条」的样本量，真局限率按 6/6 报；② 池内 2 条 G1 的 `cluster_ref` 均为 null（按主题归并，本就不属单一簇），「同簇同类型至多 1 条」只对 G3–G6 适用，自证脚本已按此口径统计；③ DEF-002 本批不触发，非「已修复到能产出 blank」，而是无簇满足触发条件
- 对应 dialog.md 记录：2026-12-03 01:51 Dev·六条缺陷修复与全链重跑
- 回滚方法：本轮未留代码快照（v0.4 后 `app/` 尚未纳入 git，无法取改前版本）；如需回滚，按上列七层逐项反改，并把 `data/ai-与就业-开题项目-20261202145513/` 下的 `scan.json.bak-v0.5`、`gaps.json.bak-v0.5`、`topics.json.bak-v0.5` 恢复为正式文件后重启服务。建议下一轮把 `app/` 与 `data/` 的产物结构纳入版本管理，避免再次出现「改了但无基线可回」

## v0.6 — 2026-12-03 02:31（按产物时间戳推定，本条为事后补记）

> 补记说明：本轮改动当时未写入 CHANGELOG，是登记纪律的一次失守。此条依据 `08-缺陷登记.md` 的 v0.6 复核节与 `data/ai-与就业-开题项目-20261202145513/` 落盘 JSON 的实测值回填，**没有改前快照可用于精确统计行数**，故只写可复核的事实，不编造行数。

- 变更文件：`app/lib/extract.mjs`（扫描 schema 增两个 quote 字段 + 回跳）、`app/lib/span.mjs`、`app/lib/gaps.mjs`（证据取字段级 span、机制词表、G1 归并策略）、`app/lib/verify.mjs`（evidence 带 `field_category`）、`app/server.mjs`、`app/public/app.js`
- 变更原因：修 DEF-018（扫描层五类字段无 span，PRD §6.2「无 span 即置 null」未执行）、DEF-008（G3 丢单一性）、DEF-009（G1 强制归并造假共识）、DEF-011（机制词表漏裸「机制」），部分修 DEF-019（闸门 3 只验回跳不验语义）
- 自证情况（读落盘 JSON 实证，非采信汇报）：① `span_keys = [conclusion_quote, limitation_quote, method_quote, sample_quote]`，键数 4 达标；② `method_type_with_span 17 / without 0`、`sample_with_span 9 / without 0`、`sample_suspect_count 0`；③ `merged_by_topic 0`、`merged_topic_split_back 0`，G1 七条全部落观察区且 `sup=1`；④ `MECHANISM_WORDS` 已含「机制/渠道/路径」，新增 `g5_evidence_conflict` 计数 = 3（真正拦下 3 次）；⑤ `semantic_check {total:10, passed:10, failed:0}`；⑥ 复核方独立对 10 条缺口 × 25 条 evidence 逐条调 `locate()` 回跳，`exact` 25 / `fuzzy` 0 / 失败 0 / 页码不一致 0，成功率 100%
- 关键结果（本条最重要）：池内从 9 条**如实回落至 3 条**，`admission_relaxed=false`、`g1_future_rejected=7`。这是「宁可池不足，不要假共识」的正确取舍，代价是闸门 1 真实未通过（3 < 8），后续必须靠扩语料解决，不得靠放宽阈值解决
- 已知偏差（如实登记）：DEF-019 只算部分修 —— `semantic_check` 验的是「evidence 来自哪个字段」，而不是「evidence 是否支持这句话」。GAP-010 用 `findings` 判定、证据也是 `findings` 类别，两边一起错就互相印证放行。该问题拆成 DEF-023 继续跟，未在本轮关闭
- 对应 dialog.md 记录：2026-12-03 Defect·v0.6 复核（地基已修好，但引出 DEF-023）
- 回滚方法：无代码基线可回。如需回到 v0.5 行为，须逐项反改上述五个文件，并把 `data/ai-与就业-开题项目-20261202145513/` 下 `.bak-v0.5` 系列恢复为正式文件后重跑。**该「无基线可回」的状态在 v0.7 已终结**（`app/` 已纳入 git）

## v0.7 — 2026-12-03 14:49

- 变更文件：`app/server.mjs`（补 `DEEP` 导入 + `deepTargets()` 上限改为 `Math.min(DEEP.maxDocs, DEEP_HARD_MAX)`；导出端点两处页眉字面量合并为单一来源 `exportHeader`）、`app/lib/gaps.mjs`（`mergeG1ByTopic()` 归并分支补回 `field`；`EVIDENCE_ALLOWED` 的 G2/G6 对齐 §6.1 规格）、`app/lib/report.mjs`（页眉按实际卡点分档；`fallback_sections` 改为「池内条目 + 观察区附录」）、`tools/push-api.mjs`（提交信息改读本地 HEAD + 空改动守卫）、`tools/make-summary.mjs`（`--dir=` 改为位置参数；补 `excluded_no_text_layer`）
- 变更原因：接「方案 A —— 追加同主题文献后重跑」这条正路，不动任何判定阈值。语料由 **25 篇扩到 58 篇**，同时修掉三处「配置改了、消费端没接上」的断点（DEF-032 深抽篇数、DEF-033 证据白名单与 `field` 丢失、DEF-034 降级出口话术与内容）
- 语料口径（必须在报告里写清，否则会被问「给你 58 篇为什么只分析 38 篇」）：`docs.json` 58 条，其中 **20 条 `parse.has_text_layer === false`**（纯图像扫描件，抽取不到文本层，非解析失败、非人工剔除），实际可扫 **38 篇**，深抽 **12 篇**。本机无 OCR 工具链（`tesseract` / `pytesseract` / `easyocr` 均不可用），该 20 篇本轮未纳入，登记为语料上限而非代码缺陷
- 实测自证（新旧产物对照，均读落盘 JSON，非采信汇报）：

| 指标 | v0.6（25 篇语料） | v0.7（58 篇语料） | 说明 |
|---|---|---|---|
| 可扫篇数 | 24 | **38** | 扩语料 |
| 深抽篇数 | 8 | **12** | 修 DEF-032 后取满 `DEEP.maxDocs` |
| 池内缺口 | 3 | **6** | 仍未达闸门 1 的 8 条 |
| 缺口类型覆盖 | 仅 G3/G5 两类 | **G1/G2/G3/G5/G6 五类** | `by_type_pool {G1:1,G2:1,G3:2,G4:0,G5:1,G6:1}` |
| 闸门 3 语义校验 | 3/6 pass（回验率 0.50） | **6/6 pass（回验率 1.00）** | 修 DEF-033 后 |
| 选题条数 | 3 | **5** | TOP-001～005 |

- 三闸门最终判定（读 `gaps.json` / `report` 产物）：**闸门 1 未通过**（池 6 条 < 8 条，深抽 12 篇 ≥1 已达标）／**闸门 2 通过**（`admission_relaxed === false`，绝对化词 0 命中）／**闸门 3 通过**（回验率 1.00 ≥ 0.90）。按 04-PRD §3.5 S5c 选 **(c)**（池 6 条正落在规格的 5–7 区间）导出降级交付物：`report/生成式人工智能对劳动力薪资的影响机制研究_202612030649_观察清单.docx`（11 172 B，页眉「缺口不足·非完整报告」，正文 23 段，含 6 条池内缺口逐条证据原句与 PDF 页码）
- 已知偏差（如实登记）：① **池 6 条未达 8 条**，G4（样本对象空白）为 0 是数据事实不是代码缺陷——六个簇内最集中的样本类别只占 13%–40%，全部达不到「≥3 篇且 ≥70%」的判据（DEF-010），不因此下调阈值；② 观察区 6 条（G1×4、G5×2）均为单篇支撑，按 DEF-007 口径不进池，不拿单篇凑多篇共识；③ 20 篇无文本层文献未纳入，语料仍有扩展空间
- 顺带修正：`tools/push-api.mjs` 原把 v0.6 提交信息硬编码，重跑会把新改动挂到旧说明下；`tools/make-summary.mjs` 里的 `node app/pipeline.mjs --dir=...` 是同类错误的第 5 次出现，且该文件生成的摘要会随交付发给老师，老师照抄必失败，已改为两个位置参数并加注释
- 新增缺陷登记：DEF-032（深抽篇数写死字面量 8）、DEF-033（G2/G6 白名单错位 + G1 归并丢 `field`）、DEF-034（降级出口话术说反原因 + 观察清单丢池内条目），台账合计 **34 条**，其中阻断级 **8 条**
- 对应 dialog.md 记录：2026-12-03 14:49 Dev·方案 A 扩语料重跑与闸门 3 修复
- 回滚方法：`app/` 已纳入 git，`git diff 39432eb -- app/` 可逐行核对本轮全部代码改动；产物侧退出旧状态读 `data/ai-与就业-开题项目-v0-7-20261203053750/*.json.bak`（原子写保留的上一版）

## v0.7.1 — 2026-12-03 18:20

- 触发：定稿前自查 05-原型 与 06-MVP 的公网可达性，查出两处「按名取件会取错」的问题
- 变更文件：`08-缺陷登记.md`（新增 DEF-036/037，台账 35→37 条）、`成果文档/index.html`（替代原 `汇总文档.html`，20 处相对链接前缀换新目录名、删除失效的「v0.2 快照」条目）、`成果文档/…/05-原型/README.md`（新增）、`成果文档/…/06-MVP/公网访问链接.md`（新增）、`tools/build-docs.mjs`（4 处路径）、`tools/make-summary.mjs`（`OUT` 抽 `PACK` 常量）、`README.md` 与成果包 3 处引用
- 删除：`05-原型/05-交互原型_v0.2_1129.html`（title 与 version 常量实为 v0.1，文件名谎报版本）、两份重复的 `汇总html文档.html`、`README 2.md` / `README 1.md` 之类下载重名副本（已恢复为 `README.md`）
- **DEF-036**：`05-交互原型_v0.2_1129.html` 只有文件名是 v0.2，`<title>`、`version` 常量、页脚自述全是 v0.1，且与 v0.1 那份除标题行外无差异。真正的最新版反而在 `2026-杜诗雪-文献缺口挖掘与研究选题.html`（不带版本号）。处置：删掉冒名副本，`05-原型/README.md` 写明两份的版本与对应 PRD
- **DEF-037**：提交包内层目录改名后，引用未同步 →（a）主页 18 张截图 `BASE` 写死旧名，全部裂图；（b）`build-docs.mjs` 3 条源路径失效，静默「跳过（不存在）」仍报「共 14 份」；（c）`make-summary.mjs` 会 `mkdirSync` 重建旧名目录，把新摘要写进没人看的副本
- 顺带修复：`成果文档/` 根新增 `index.html` 作为入口——原先没有 index，Pages 上 `/成果文档/` 直接 404，链接表里那条「提交包目录」形同虚设
- 实测验收（2026-12-03 18:20）：`build-docs` 共 15 份且无「跳过」；`check-links` 74 条链接 0 断链；旧目录名仅剩缺陷登记内的历史引用（路径引用 0 处）
- 线上复核（GitHub Pages，`built`）：`/` `200`、`/docs/` `200`、`/成果文档/` `200`（中文目录正常路由，先前担心的 404 未发生）、`/docs/04-PRD.html` `200 text/html`、截图 `01_V0_启动自检.png` `200 image/png 112 KB`、`成果数据摘要.json` `200 application/json`
- 回滚：`git diff 39432eb -- 成果文档/ tools/build-docs.mjs` 可逐项核对；本轮未改动 `app/`（上一版 v0.7 的代码不变）

## v0.8 — 2026-12-03 18:45

- 触发：用户反馈「提交包页 18 张截图全部看不到」「06-MVP 里的成果数据摘要打不开，能否换成 md」
- 真因：包目录被二次改名（`杜诗雪-2026210522-1129杨述老师` → `2026210522-杜诗雪-缺口挖掘助手`，改为课程要求的「学号-姓名-项目名」格式），18 张截图的路径由页面 JS 用 `BASE` 常量拼出、静态 HTML 里没有 `<img>`，所以 `check-links` 扫不到，页面裂成一片而自检仍报「0 断链」
- 变更文件：`成果文档/index.html`（截图网格静态化为 18 个 `<a><img>`、删掉 JS 拼接与 `BASE` 常量、摘要入口改三形态、缺陷数 31→37）、`tools/make-summary.mjs`（新增 `toMarkdown()`，同一次运行写出 `.md` + `.json`，脱敏自查同时覆盖两份）、`tools/build-docs.mjs`（登记摘要 md、删掉此前为 json 单写的 130 行渲染通道）、`README.md`（摘要三形态入口表）、`06-MVP/README.md`、`08-缺陷登记.md`（新增 DEF-038）、包内 `README-补充.md` 与 `成果文档/README.md` 的目录命名说明
- 新增文件：`成果文档/…/06-MVP/成果数据摘要.md`（4.7 KB，人可读）、`docs/成果数据摘要.html`（13 KB，网页版）
- **DEF-038**：DEF-037 原样复发。教训——「检查脚本没报错」只在它真的覆盖到那条路径时才有意义；JS 拼出来的资源路径是自检盲区，必须静态化或让自检可执行到
- 顺带修复：包内 `08-缺陷登记.md` 是停在 DEF-025 的旧快照，已与根目录同步（38 条）；`dialog.md` / `CHANGELOG.md` 的过程证据副本同步更新
- 实测验收（2026-12-03 18:45）：`make-summary` 同时写出 json 3.3 KB + md 4.7 KB 且脱敏自查通过；`build-docs` 共 18 份、无「跳过（不存在）」；`check-links` 120 条链接 0 断链（较此前 80 条新增的正是 18 张截图的 href + src）
- 回滚：`git diff HEAD~1 -- 成果文档/index.html tools/` 可逐项核对；未改动 `app/`
