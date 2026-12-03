// 本地模型唯一出口：懒加载单例 + 语法约束解码 + 串行队列 + 调用计数（A8 可检查点）。

import { getLlama, LlamaChatSession } from "node-llama-cpp";
import { MODEL, LLM } from "./config.mjs";

// 全局调用计数：calls 次数、totalMs 累计耗时、failures 失败次数。
const counter = { calls: 0, totalMs: 0, failures: 0 };

let llamaPromise = null;
let contextPromise = null;

// 懒加载 llama 运行时实例（进程内唯一）。
async function getLlamaOnce() {
  if (!llamaPromise) {
    llamaPromise = getLlama({ logLevel: "error" });
  }
  return llamaPromise;
}

// 懒加载模型与上下文（进程内唯一，首次调用约 2 秒）。
async function getContextOnce() {
  if (!contextPromise) {
    contextPromise = (async () => {
      const llama = await getLlamaOnce();
      const model = await llama.loadModel({ modelPath: MODEL.path, gpuLayers: MODEL.gpuLayers });
      return model.createContext({ contextSize: MODEL.contextSize, threads: MODEL.threads });
    })();
  }
  return contextPromise;
}

// 串行队列：CPU 4 线程并发推理只会互相拖慢，因此全局并发 1。
let chain = Promise.resolve();
function enqueue(task) {
  const run = chain.then(task, task);
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

// 从模型回复里提取 JSON 对象，容忍 ```json 围栏与前后解释文字。
function extractJson(raw) {
  const s = String(raw || "").trim();
  try {
    return JSON.parse(s);
  } catch {
    // 继续尝试围栏与花括号截取。
  }
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      // 继续尝试花括号截取。
    }
  }
  const a = s.indexOf("{");
  const b = s.lastIndexOf("}");
  if (a >= 0 && b > a) {
    try {
      return JSON.parse(s.slice(a, b + 1));
    } catch {
      return null;
    }
  }
  return null;
}

// maxTokens 用尽时，语法约束解码留下的是一段「合法前缀」（无右括号）。
// 从后往前找可闭合的切点，丢掉不完整的末元素、补齐括号再解析：
// 保住已生成的前若干条字段，而不是整篇作废重跑（单篇重跑约 2–5 分钟）。
function salvageJson(raw) {
  const s = String(raw || "");
  const start = s.indexOf("{");
  if (start < 0) return null;
  // 只认字符串外的结构字符作为切点，避免切在引文中间。
  const cuts = [];
  let inStr = false;
  let escNext = false;
  for (let i = start; i < s.length; i += 1) {
    const ch = s[i];
    if (inStr) {
      if (escNext) escNext = false;
      else if (ch === "\\") escNext = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === "}" || ch === "]" || ch === ",") cuts.push(i + 1);
  }
  // 最多回退 400 个切点，最坏复杂度可控。
  for (let k = cuts.length - 1; k >= 0 && k >= cuts.length - 400; k -= 1) {
    const head = s.slice(start, cuts[k]).replace(/[,\s]+$/, "");
    const closers = [];
    let str = false;
    let esc2 = false;
    for (const ch of head) {
      if (str) {
        if (esc2) esc2 = false;
        else if (ch === "\\") esc2 = true;
        else if (ch === '"') str = false;
        continue;
      }
      if (ch === '"') str = true;
      else if (ch === "{") closers.push("}");
      else if (ch === "[") closers.push("]");
      else if (ch === "}" || ch === "]") closers.pop();
    }
    if (str || !closers.length) continue;
    try {
      const obj = JSON.parse(head + closers.reverse().join(""));
      if (obj && typeof obj === "object" && !Array.isArray(obj)) return obj;
    } catch {
      // 继续往前退一个切点。
    }
  }
  return null;
}

// 单次推理：新建会话 → 语法约束 → 取文本 → 立刻释放序列。
async function runOnce({ schema, system, user, maxTokens, temperature }) {
  const llama = await getLlamaOnce();
  const context = await getContextOnce();
  const grammar = await llama.createGrammarForJsonSchema(schema);
  const sequence = context.getSequence();
  const session = new LlamaChatSession({
    contextSequence: sequence,
    systemPrompt: system || "",
  });
  try {
    const raw = await session.prompt(user, {
      grammar,
      maxTokens,
      temperature,
    });
    return raw;
  } finally {
    try {
      session.dispose({ disposeSequence: false });
    } catch {
      // 会话已释放时忽略。
    }
    // 必须显式释放序列，否则下一次 getSequence 会抛 No sequences left。
    await sequence.dispose();
  }
}

// 受语法约束的结构化生成：失败重试一次（低温度），仍失败返回 E-17。
export async function generate({ schema, system, user, maxTokens = LLM.maxTokens, temperature = LLM.temperature }) {
  return enqueue(async () => {
    const t0 = Date.now();
    counter.calls += 1;
    let lastRaw = "";
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        lastRaw = await runOnce({
          schema,
          system,
          user,
          maxTokens,
          temperature: attempt === 0 ? temperature : LLM.retryTemperature,
        });
        const data = extractJson(lastRaw);
        if (data && typeof data === "object" && !Array.isArray(data)) {
          const ms = Date.now() - t0;
          counter.totalMs += ms;
          return { ok: true, data, raw: lastRaw, ms, error: null, attempts: attempt + 1 };
        }
        // 不是坏输出、而是被 maxTokens 截断：先抢救已生成的部分，避免整篇重跑。
        const saved = salvageJson(lastRaw);
        if (saved) {
          const ms = Date.now() - t0;
          counter.totalMs += ms;
          counter.salvaged = (counter.salvaged || 0) + 1;
          return { ok: true, data: saved, raw: lastRaw, ms, error: null, attempts: attempt + 1, salvaged: true };
        }
        lastErr = { code: "E-17", message: "模型输出不是合法 JSON 对象" };
      } catch (err) {
        lastErr = { code: "E-17", message: String(err && err.message ? err.message : err).slice(0, 200) };
      }
    }
    const ms = Date.now() - t0;
    counter.totalMs += ms;
    counter.failures += 1;
    return { ok: false, data: null, raw: lastRaw, ms, error: lastErr, attempts: 2 };
  });
}

// 调用统计：供界面与验收报告展示模型使用量。
export function stats() {
  return { ...counter };
}

// 释放模型与上下文（进程退出时调用）。
export async function dispose() {
  try {
    if (contextPromise) {
      const ctx = await contextPromise;
      await ctx.dispose();
    }
  } catch {
    // 释放失败不阻断退出。
  }
  try {
    if (llamaPromise) {
      const llama = await llamaPromise;
      await llama.dispose();
    }
  } catch {
    // 同上。
  }
  contextPromise = null;
  llamaPromise = null;
  return stats();
}
