// 项目数据层：唯一写入口。所有 JSON 落盘必须走本模块的原子写，业务代码不得直接 fs.writeFileSync 目标文件。

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

// 项目根目录：由本文件位置反推（app/lib/store.mjs → 上两级），不依赖进程 cwd。
export function projectRoot() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "..", "..");
}

// 项目数据目录：data/<pid>/。
export function dataDir(pid) {
  return path.join(projectRoot(), "data", pid);
}

// 读取 JSON：文件不存在或解析失败一律返回 fallback，绝不抛错。
export function readJson(absPath, fallback) {
  try {
    const text = fs.readFileSync(absPath, "utf8");
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

// 原子写 JSON：先写 .tmp，旧文件留 .bak，最后 rename 覆盖目标，杀进程也不会留下半截文件。
export function writeJson(absPath, obj) {
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  const tmp = `${absPath}.tmp`;
  const bak = `${absPath}.bak`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), "utf8");
  if (fs.existsSync(absPath)) {
    try {
      fs.copyFileSync(absPath, bak);
    } catch {
      // 备份失败不阻断本次写入，目标文件仍会被完整替换。
    }
  }
  fs.renameSync(tmp, absPath);
  return absPath;
}

// 追加运行日志：格式 [ISO时间] [级别] 内容。
export function appendLog(pid, level, message) {
  const dir = dataDir(pid);
  fs.mkdirSync(dir, { recursive: true });
  const lv = message === undefined ? "INFO" : String(level).toUpperCase();
  const msg = message === undefined ? String(level) : String(message);
  const line = `[${new Date().toISOString()}] [${lv}] ${msg}\n`;
  try {
    fs.appendFileSync(path.join(dir, "app.log"), line, "utf8");
  } catch {
    // 日志失败不得影响主流程。
  }
  return line.trimEnd();
}

// 项目 id：名称前缀 + 时间戳，保证可读且唯一。
function makePid(name) {
  const slug = String(name || "project")
    .toLowerCase()
    .replace(/[^\p{Script=Han}a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24) || "project";
  const stamp = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
  return `${slug}-${stamp}`;
}

// 创建项目：建 data/<pid>/{text,docs,runs,out} 四个子目录并写 project.json。
export function ensureProject(name, pid) {
  const id = pid || makePid(name);
  const dir = dataDir(id);
  for (const sub of ["text", "docs", "runs", "out"]) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
  }
  const file = path.join(dir, "project.json");
  const existed = readJson(file, null);
  const project = existed || {
    id,
    name: String(name || id),
    createdAt: new Date().toISOString(),
    doc_count: 0,
  };
  writeJson(file, project);
  return project;
}

// 列出全部项目：按创建时间倒序，附带已登记文献数。
export function listProjects() {
  const root = path.join(projectRoot(), "data");
  let names = [];
  try {
    names = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return [];
  }
  const items = [];
  for (const id of names) {
    const p = readJson(path.join(root, id, "project.json"), null);
    if (!p) continue;
    const docs = readJson(path.join(root, id, "docs.json"), []);
    items.push({
      id: p.id || id,
      name: p.name || id,
      createdAt: p.createdAt || "",
      doc_count: Array.isArray(docs) ? docs.length : 0,
    });
  }
  return items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

// 生成稳定短指纹（供文件同名去重时使用）。
export function shortHash(text) {
  return crypto.createHash("sha1").update(String(text)).digest("hex").slice(0, 12);
}
