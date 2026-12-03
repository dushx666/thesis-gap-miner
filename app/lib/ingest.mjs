// 文献目录清点：递归找 PDF、算 sha1、按内容去重、按篇数上限截断。

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { SCAN } from "./config.mjs";
import { projectRoot } from "./store.mjs";

const MAX_DEPTH = 3;

// 判断是否要跳过的目录名：系统隐藏目录、macOS 资源叉、压缩包解出的临时目录。
function skipDirName(name) {
  return name.startsWith(".") || name === "__MACOSX" || name.toLowerCase() === "node_modules";
}

// 流式计算单个文件的 sha1，避免把上百 MB 的 PDF 读进内存。
function sha1OfFile(absPath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha1");
    const stream = fs.createReadStream(absPath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

// 递归收集 PDF 绝对路径，层数 ≤3，跳过隐藏目录与 .zip。
function walk(dir, depth, acc, skipped) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    skipped.push({ file: dir, reason: `目录不可读：${err.code || "E-UNKNOWN"}` });
    return;
  }
  for (const ent of entries) {
    const abs = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (skipDirName(ent.name)) continue;
      if (depth >= MAX_DEPTH) {
        skipped.push({ file: abs, reason: `超过 ${MAX_DEPTH} 层目录，未展开` });
        continue;
      }
      walk(abs, depth + 1, acc, skipped);
      continue;
    }
    const lower = ent.name.toLowerCase();
    if (lower.endsWith(".zip")) {
      skipped.push({ file: abs, reason: "压缩包未展开，本轮只处理已解压目录" });
      continue;
    }
    if (!lower.endsWith(".pdf")) continue;
    if (ent.name.startsWith(".")) continue;
    acc.push(abs);
  }
}

// 清点目录：返回去重后的文献清单与跳过清单，超过扫描上限则截断。
export async function scanDir(inputDir) {
  const root = projectRoot();
  const dir = path.isAbsolute(inputDir) ? inputDir : path.resolve(root, inputDir || "");
  const items = [];
  const skipped = [];

  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    return { items: [], skipped: [{ file: dir, reason: "目录不存在或不是目录" }], truncated: false };
  }

  const files = [];
  walk(dir, 0, files, skipped);
  files.sort((a, b) => path.basename(a).localeCompare(path.basename(b), "zh-Hans-CN"));

  const seen = new Map();
  for (const abs of files) {
    let bytes = 0;
    let sha1 = "";
    try {
      bytes = fs.statSync(abs).size;
      if (bytes === 0) {
        skipped.push({ file: abs, reason: "空文件（0 字节）" });
        continue;
      }
      sha1 = await sha1OfFile(abs);
    } catch (err) {
      skipped.push({ file: abs, reason: `读取失败：${err.code || "E-UNKNOWN"}` });
      continue;
    }
    const doc_id = sha1.slice(0, 12);
    if (seen.has(sha1)) {
      // 同一份文件重复出现：只保留首条并标记 dup，其余记入跳过清单。
      seen.get(sha1).dup = true;
      skipped.push({ file: abs, reason: `内容重复（同 sha1，已并入 ${doc_id}）` });
      continue;
    }
    const item = {
      doc_id,
      file: path.basename(abs),
      relPath: path.relative(root, abs).split(path.sep).join("/"),
      bytes,
      sha1,
      dup: false,
    };
    seen.set(sha1, item);
    items.push(item);
  }

  const truncated = items.length > SCAN.maxDocs;
  const kept = truncated ? items.slice(0, SCAN.maxDocs) : items;
  if (truncated) {
    for (const dropped of items.slice(SCAN.maxDocs)) {
      skipped.push({ file: dropped.file, reason: `超过单批 ${SCAN.maxDocs} 篇上限，本轮未纳入` });
    }
  }

  return { items: kept, skipped, truncated, total: items.length, dir: dir.split(path.sep).join("/") };
}
