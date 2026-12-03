// 全局常量集中定义处：所有阈值、路径、上限只在此文件出现，禁止在业务代码里散落魔数。

// 服务监听地址：只允许本机回环，绝不对外暴露。
export const HOST = "127.0.0.1";

// 端口基数：被占用时依次 +1，最多尝试 PORT_TRIES 次。
export const PORT_BASE = 5178;
export const PORT_TRIES = 5;

// 本地推理模型事实（字节数与 sha256 为实测冻结值，用于自检）。
export const MODEL = {
  path: "D:\\zt-tools\\models\\qwen2.5-3b-instruct-q4_k_m.gguf",
  expectedBytes: 2104932768,
  sha256: "626b4a6678b86442240e33df819e00132d3ba7dddfe1cdc4fbb18e0a9615c62d",
  threads: 4,
  contextSize: 4096,
  gpuLayers: 0,
};

// 硬件门槛（低于即降级 L3 或拦截）。
export const LIMITS = { ramMinGB: 16, vramMinGB: 8, diskMinGB: 16 };

// 扫描阶段：篇目上限与每区段截断字符数。
// 结论段不按 1800 字截断（DEF-006）：局限小节几乎总在结论末尾，从段首硬截会把它整段切掉。
// 裁剪改由消费侧按用途分别做（scanInput 三段预算 / deepInput 各段上限）。
// v0.7：单批上限由 25 提到 58，覆盖语料全集（DEF-026 截断导致的「池不足」）。
export const SCAN = { maxDocs: 58, maxCharsPerSection: 1800, maxCharsConclusion: 12000, maxCharsLimitations: 3000 };

// 深抽阶段篇目上限（硬上限 12，见 server.mjs DEEP_HARD_MAX）。
export const DEEP = { maxDocs: 12 };

// 三道闸门阈值（第二轮判缺使用，本轮仅登记）。
export const GATES = { gapPoolMin: 8, deepMin: 1, verifyRateMin: 0.9 };

// 成题口径：固定 5 个选题、三维评分各维主推准入线 3 分（01 §6.3）。
export const TOPICS = { count: 5, primaryMinScore: 3 };

// 单次 HTTP 请求体上限（8 MB）。
export const MAX_BODY_BYTES = 8 * 1024 * 1024;

// 模型调用默认参数。
export const LLM = { maxTokens: 800, temperature: 0.1, retryTemperature: 0.05 };
