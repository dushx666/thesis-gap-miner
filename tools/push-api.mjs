// 在 github.com 主站被代理拦截、但 api.github.com 可用的环境下，用 Git Data API 完成提交。
// 步骤：取远端 tree → 与本地 index 逐路径比对 → 只上传内容变了的 blob → 组 tree → 建 commit → 移动 main。
// 不新建分支、不 force，失败即停。
//
// 前提：先在本地 git add + git commit（本条提交信息会被原样复用为远端 commit message）。
// 用法：GH_TOKEN=$(gh auth token) node tools/push-api.mjs
//
// 【为什么不用 git diff origin/main..HEAD 算差异】
// 首次推送是通过本 API 完成的，本地 origin/main 这个 ref 不会自动前进（git 协议被拦，fetch 不了）。
// 于是第二次跑脚本时，diff 的基线是旧提交，会把上一轮已推上去的删除项再删一遍、
// 把老改动当新改动重传，GitHub 侧报 422 GitRPC::BadObjectState。
// 现在改成「远端 tree 列表 vs 本地 index」比对：两侧都是当前真实状态，与本地 ref 新旧无关。

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKEN = process.env.GH_TOKEN;
const OWNER = "dushx666";
const REPO = "thesis-gap-miner";
const API = "https://api.github.com";
const CONCURRENCY = 8;

if (!TOKEN) {
  console.error("缺少 GH_TOKEN");
  process.exit(1);
}

async function api(pathname, init = {}) {
  const res = await fetch(`${API}${pathname}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "litgap-push",
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${pathname} :: ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
}

// ---- 1. 远端当前状态（以 API 为准，不信本地 ref）----
const ref = await api(`/repos/${OWNER}/${REPO}/git/ref/heads/main`);
const baseCommit = await api(`/repos/${OWNER}/${REPO}/git/commits/${ref.object.sha}`);
const baseTree = baseCommit.tree.sha;
const remote = await api(`/repos/${OWNER}/${REPO}/git/trees/${baseTree}?recursive=1`);
const remoteMap = new Map(); // path -> {sha, mode}
for (const e of remote.tree || []) {
  if (e.type === "blob") remoteMap.set(e.path, { sha: e.sha, mode: e.mode });
}
console.log(`远端 main=${ref.object.sha.slice(0, 8)} tree=${baseTree.slice(0, 8)} 文件 ${remoteMap.size} 个`);

// ---- 2. 本地当前状态（index = HEAD，因提交前已 git add）----
// core.quotepath=false：中文路径原样输出，不被转成 \346\226… 八进制转义。
const ls = execSync("git -c core.quotepath=false ls-files -s", { encoding: "utf8", cwd: ROOT });
const localMap = new Map(); // path -> {sha, mode}
for (const line of ls.split("\n")) {
  if (!line) continue;
  const m = line.match(/^(\d{6}) ([0-9a-f]{40}) \d\t(.+)$/);
  if (!m) continue;
  localMap.set(m[3], { sha: m[2], mode: m[1] === "100755" ? "100755" : "100644" });
}
console.log(`本地 index 文件 ${localMap.size} 个`);

// ---- 3. 差异：新增/内容变 / 删除 ----
const uploads = [];
const unchanged = [];
for (const [p, lv] of localMap) {
  const rv = remoteMap.get(p);
  if (rv && rv.sha === lv.sha) unchanged.push(p);
  else uploads.push(p);
}
const deletes = [...remoteMap.keys()].filter((p) => !localMap.has(p));
console.log(`需上传 ${uploads.length} 个，内容未变 ${unchanged.length} 个，需删除 ${deletes.length} 个`);
if (!uploads.length && !deletes.length) {
  console.error("本地与远端内容一致，无改动可推。");
  process.exit(2);
}

// ---- 4. 建 blob（只传变了的）----
const tree = [];
let done = 0;
async function one(p) {
  const buf = fs.readFileSync(path.join(ROOT, p));
  const blob = await api(`/repos/${OWNER}/${REPO}/git/blobs`, {
    method: "POST",
    body: JSON.stringify({ content: buf.toString("base64"), encoding: "base64" }),
  });
  tree.push({ path: p, mode: localMap.get(p).mode, type: "blob", sha: blob.sha });
  done += 1;
  if (done % 10 === 0) console.log(`  blob ${done}/${uploads.length}`);
}
for (let i = 0; i < uploads.length; i += CONCURRENCY) {
  await Promise.all(uploads.slice(i, i + CONCURRENCY).map(one));
}
for (const p of deletes) tree.push({ path: p, mode: "100644", type: "blob", sha: null });

// ---- 5. 组 tree → 建 commit → 移动 main ----
const newTree = await api(`/repos/${OWNER}/${REPO}/git/trees`, {
  method: "POST",
  body: JSON.stringify({ base_tree: baseTree, tree }),
});
console.log(`tree 已建 ${newTree.sha.slice(0, 8)}（条目 ${tree.length}）`);

// 提交信息直接取本地 HEAD 的 commit message，不在脚本里另写一份。
// 上一版把 v0.6 的说明硬编码在这里，重跑会把新改动挂到旧说明下面（同一处要改两遍地雷）。
const message = execSync("git -c core.quotepath=false log -1 --pretty=%B", { encoding: "utf8", cwd: ROOT }).replace(/\s+$/, "");

const commit = await api(`/repos/${OWNER}/${REPO}/git/commits`, {
  method: "POST",
  body: JSON.stringify({ message, tree: newTree.sha, parents: [ref.object.sha] }),
});
console.log(`commit 已建 ${commit.sha.slice(0, 8)}`);

await api(`/repos/${OWNER}/${REPO}/git/refs/heads/main`, {
  method: "PATCH",
  body: JSON.stringify({ sha: commit.sha, force: false }),
});
console.log(`main 已指向 ${commit.sha.slice(0, 8)}`);
console.log(`提示：本地 origin/main 不会自动更新（git 协议被拦），下次比对已不依赖它。`);
