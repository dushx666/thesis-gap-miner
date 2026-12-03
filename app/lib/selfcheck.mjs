// 启动自检：四项环境体检（模型 / 显存 / 内存 / 磁盘），产出档位与告警文案。

import fs from "node:fs";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { MODEL, LIMITS, SCAN, DEEP } from "./config.mjs";
import { projectRoot } from "./store.mjs";

const GB = 1024 ** 3;

// L3 降级档的固定影响文案：说明用什么模型、哪些指标不判、篇目上限。
const L3_IMPACT =
  "使用 Qwen2.5-3B-Instruct Q4_K_M / CPU 4 线程；字段对齐率 K1 不判；G5/G6 建议人工复核；" +
  `扫描 ${SCAN.maxDocs} 篇 / 深抽 ${DEEP.maxDocs} 篇。`;

// 第一项：模型文件存在且字节数等于冻结值。
function checkModel() {
  const item = {
    key: "model",
    label: "本地模型文件",
    required: `${MODEL.expectedBytes} 字节`,
    actual: "未找到",
    pass: false,
    level: "readonly",
    impact: "无本地模型即无法做任何抽取与成题，主流程不可用。",
    next: "把 qwen2.5-3b-instruct-q4_k_m.gguf 放到该路径，或修改 app/lib/config.mjs 的 MODEL.path。",
  };
  let st = null;
  try {
    st = fs.statSync(MODEL.path);
  } catch {
    return item;
  }
  item.actual = `${st.size} 字节`;
  if (st.size === MODEL.expectedBytes) {
    item.pass = true;
    item.level = "normal";
    item.impact = "无（模型就绪）";
    item.next = "无需操作";
  } else {
    item.impact = "模型文件不完整或版本不符，推理结果不可信。";
    item.next = "重新下载该模型覆盖到 MODEL.path，或把 MODEL.expectedBytes 改为正确值。";
  }
  return item;
}

// 第二项：显存总量（nvidia-smi，3 秒超时，取不到不抛错）。
function checkVram() {
  const item = {
    key: "vram",
    label: "显存",
    required: `≥ ${LIMITS.vramMinGB} GB`,
    actual: "未知",
    pass: false,
    level: "L3",
    impact: "显存放不下 3B 模型，只能纯 CPU 推理，单篇耗时约 18 秒。",
    next: "可继续降级运行；如需提速请换 ≥8 GB 显存设备。",
  };
  let out = "";
  try {
    out = execFileSync(
      "nvidia-smi",
      ["--query-gpu=memory.total", "--format=csv,noheader,nounits"],
      { timeout: 3000, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
  } catch {
    return item;
  }
  const mb = Number(String(out).split(/\r?\n/)[0].trim());
  if (!Number.isFinite(mb) || mb <= 0) return item;
  const gb = mb / 1024;
  item.actual = `${gb.toFixed(1)} GB`;
  if (gb >= LIMITS.vramMinGB) {
    item.pass = true;
    item.level = "normal";
    item.impact = "无（显存满足 GPU 推理）";
    item.next = "无需操作";
  }
  return item;
}

// 第三项：物理内存总量。
function checkRam() {
  const gb = os.totalmem() / GB;
  const pass = gb >= LIMITS.ramMinGB;
  return {
    key: "ram",
    label: "内存",
    required: `≥ ${LIMITS.ramMinGB} GB`,
    actual: `${gb.toFixed(1)} GB`,
    pass,
    level: pass ? "normal" : "L3",
    impact: pass ? "无（内存满足）" : "内存偏紧，批量解析时需串行执行，不能并发多条推理。",
    next: pass ? "无需操作" : "关闭其他占用内存的程序；模型调用保持并发 1。",
  };
}

// 第四项：项目所在盘符可用空间（Node 22 的 statfsSync）。
function checkDisk() {
  const item = {
    key: "disk",
    label: "磁盘可用空间",
    required: `≥ ${LIMITS.diskMinGB} GB`,
    actual: "未知",
    pass: false,
    level: "readonly",
    impact: "空间不足无法保存解析文本与导出报告。",
    next: "清理磁盘腾出 ≥16 GB 后重试。",
  };
  let gb = null;
  try {
    const st = fs.statfsSync(projectRoot());
    gb = (Number(st.bavail) * Number(st.bsize)) / 1e9;
  } catch {
    return item;
  }
  item.actual = `${gb.toFixed(1)} GB`;
  if (gb >= LIMITS.diskMinGB) {
    item.pass = true;
    item.level = "normal";
    item.impact = "无（空间充足）";
    item.next = "无需操作";
  }
  return item;
}

// 汇总告警条：必须同时含「不达标项 + 影响 + 下一步」。
function buildBanner(level, items) {
  const bad = items.filter((i) => !i.pass);
  if (level === "normal") {
    return `四项自检全部通过：模型、显存、内存、磁盘均达标。影响：无。下一步：直接新建项目并导入文献。`;
  }
  const badText = bad.map((i) => `${i.label}（实测 ${i.actual}，要求 ${i.required}）`).join("；");
  const nextText = bad.map((i) => i.next).join(" ");
  if (level === "readonly") {
    // 不达标项 + 影响 + 下一步，三段齐全，便于界面直接展示。
    return `只读模式：不达标项 —— ${badText}。影响 —— 主流程被阻断，抽取与成题不可用，只能查看说明。下一步 —— ${nextText}`;
  }
  return `降级运行（L3）：不达标项 —— ${badText}。影响 —— ${L3_IMPACT}下一步 —— ${nextText}`;
}

// 执行四项自检并给出总档位（就低不就高：任一 readonly 即整体只读）。
export function runSelfCheck() {
  const items = [checkModel(), checkVram(), checkRam(), checkDisk()];
  let level = "normal";
  if (items.some((i) => i.level === "readonly")) level = "readonly";
  else if (items.some((i) => i.level === "L3")) level = "L3";
  const levelLabel = level === "normal" ? "正常" : level === "L3" ? "降级运行（L3）" : "只读模式";
  return { items, level, levelLabel, banner: buildBanner(level, items) };
}
