// 在 github.com 主站被代理拦截、但 api.github.com 可用的环境下，用 Git Data API 完成提交。
// 步骤：建 blob → 组 tree（base_tree 复用未变文件）→ 建 commit → 移动 main 引用。
// 不新建分支、不 force，失败即停。
//
// 前提：先在本地 git add + git commit（本条提交信息会被原样复用为远端 commit message）。
// 用法：GH_TOKEN=$(gh auth token) node tools/push-api.mjs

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

// core.quotepath=false：让中文路径原样输出，不被转成 \346\226… 八进制转义。
const out = execSync("git -c core.quotepath=false diff --name-status origin/main..HEAD", { encoding: "utf8", cwd: ROOT });
const adds = [];
const dels = [];
for (const line of out.trim().split("\n")) {
  if (!line) continue;
  const p = line.split("\t");
  const st = p[0][0];
  if (st === "R") {
    dels.push(p[1]);
    adds.push(p[2]);
  } else if (st === "A" || st === "M") {
    adds.push(p[1]);
  } else if (st === "D") {
    dels.push(p[1]);
  }
}
console.log(`新增/修改 ${adds.length} 个，删除/改名旧路径 ${dels.length} 个`);
if (!adds.length && !dels.length) {
  console.error("origin/main 与 HEAD 无差异：先本地 git commit，再跑本脚本。");
  process.exit(2);
}

const ref = await api(`/repos/${OWNER}/${REPO}/git/ref/heads/main`);
const baseCommit = await api(`/repos/${OWNER}/${REPO}/git/commits/${ref.object.sha}`);
const baseTree = baseCommit.tree.sha;
console.log(`远端 main=${ref.object.sha.slice(0, 8)} tree=${baseTree.slice(0, 8)}`);

// 并发建 blob
const tree = [];
let done = 0;
async function one(p) {
  const buf = fs.readFileSync(path.join(ROOT, p));
  const blob = await api(`/repos/${OWNER}/${REPO}/git/blobs`, {
    method: "POST",
    body: JSON.stringify({ content: buf.toString("base64"), encoding: "base64" }),
  });
  tree.push({ path: p, mode: "100644", type: "blob", sha: blob.sha });
  done += 1;
  if (done % 10 === 0) console.log(`  blob ${done}/${adds.length}`);
}
for (let i = 0; i < adds.length; i += CONCURRENCY) {
  await Promise.all(adds.slice(i, i + CONCURRENCY).map(one));
}
for (const p of dels) tree.push({ path: p, mode: "100644", type: "blob", sha: null });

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
