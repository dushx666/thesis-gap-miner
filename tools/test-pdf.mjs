import fs from "node:fs";
import { pickPort, startServer } from "../app/server.mjs";

const PID = "ai-与就业-开题项目-20261202145513";
const list = JSON.parse(fs.readFileSync(`data/${PID}/docs.json`, "utf8"));
const d = list.find((v) => v.relPath && v.parse && v.parse.ok);
const docsAbs = `data/${PID}/docs.json`;
console.log("样本文献:", d.doc_id, "|", d.relPath);

const port = await pickPort();
const { server, url } = await startServer(port);
console.log("测试服务:", url, "（自动避让流水线端口）\n");

const base = `${url}/api/pdf?projectId=${encodeURIComponent(PID)}&docId=${d.doc_id}`;

const r1 = await fetch(base);
const buf = Buffer.from(await r1.arrayBuffer());
console.log("[1] 全量 GET      ->", r1.status, "|", r1.headers.get("content-type"),
  "| accept-ranges=", r1.headers.get("accept-ranges"), "| bytes=", buf.length);
console.log("    魔数:", JSON.stringify(buf.subarray(0, 5).toString("latin1")));

const r2 = await fetch(base, { headers: { Range: "bytes=0-1023" } });
const b2 = Buffer.from(await r2.arrayBuffer());
console.log("[2] Range 0-1023  ->", r2.status, "|", r2.headers.get("content-range"), "| bytes=", b2.length);

const r3 = await fetch(base, { headers: { Range: "bytes=999999999-" } });
console.log("[3] Range 越界    ->", r3.status, "(期望 416)");

const r4 = await fetch(`${url}/api/pdf?projectId=${PID}&docId=nosuchid`);
console.log("[4] 不存在 docId  ->", r4.status, "(期望 404)");

const r5 = await fetch(`${url}/api/pdf?projectId=nosuchproj&docId=${d.doc_id}`);
console.log("[5] 不存在项目    ->", r5.status, "(期望 404)");

server.close();
console.log("\n完成。");
