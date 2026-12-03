// 启动编排：先自检 → 打印四项结果与告警条 → 探测端口起服务 → 打开浏览器。

import { spawn } from "node:child_process";
import { runSelfCheck } from "./lib/selfcheck.mjs";
import { pickPort, startServer } from "./server.mjs";
import { dispose } from "./lib/llm.mjs";
import { MODEL, SCAN, DEEP } from "./lib/config.mjs";

// 打开系统默认浏览器：Windows 用 start，macOS 用 open，其余用 xdg-open；失败只提示。
function openBrowser(url) {
  const cmd = process.platform === "win32"
    ? { file: "cmd", args: ["/c", "start", "", url] }
    : process.platform === "darwin"
      ? { file: "open", args: [url] }
      : { file: "xdg-open", args: [url] };
  try {
    const child = spawn(cmd.file, cmd.args, { detached: true, stdio: "ignore", windowsHide: true });
    child.on("error", () => {
      process.stdout.write(`提示：无法自动打开浏览器，请手动访问 ${url}\n`);
    });
    child.unref();
  } catch {
    process.stdout.write(`提示：无法自动打开浏览器，请手动访问 ${url}\n`);
  }
}

// 打印自检明细：每项一行「要求 / 实测 / 结论」。
function printCheck(report) {
  const mark = (it) => (it.pass ? "通过" : it.level === "L3" ? "降级" : "不通过");
  process.stdout.write("\n环境自检\n");
  for (const it of report.items) {
    process.stdout.write(
      `  第${["一", "二", "三", "四"][report.items.indexOf(it)]}项 · ${it.label}：要求 ${it.required} / 实测 ${it.actual} / ${mark(it)}\n`,
    );
  }
  process.stdout.write(`\n档位：${report.levelLabel}\n`);
  process.stdout.write(`${report.banner}\n`);
}

// 主流程：自检与打印不阻断启动，只有服务监听失败才退出。
async function main() {
  const report = runSelfCheck();
  printCheck(report);

  let port = 0;
  try {
    port = await pickPort();
  } catch (err) {
    process.stderr.write(`启动失败：${err.message}\n`);
    process.exitCode = 1;
    return;
  }

  const { url } = await startServer(port);
  const badCount = report.items.filter((i) => !i.pass).length;
  process.stdout.write(`\n模型：${MODEL.path}\n`);
  process.stdout.write(`推理：Qwen2.5-3B-Instruct Q4_K_M / ${MODEL.gpuLayers === 0 ? "CPU" : "GPU"} ${MODEL.threads} 线程\n`);
  process.stdout.write(`档位：${report.levelLabel}；不达标项 ${badCount} 项\n`);
  process.stdout.write(`规模：扫描 ${SCAN.maxDocs} 篇 / 深抽 ${DEEP.maxDocs} 篇\n`);
  process.stdout.write(`已就绪 ${url}\n`);
  openBrowser(url);

  // Ctrl+C：先释放模型与上下文，再退出。
  const shutdown = async () => {
    process.stdout.write("\n正在退出，释放模型…\n");
    try {
      await dispose();
    } catch {
      // 释放失败也照常退出。
    }
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  process.stderr.write(`启动失败：${err && err.message ? err.message : err}\n`);
  process.exitCode = 1;
});
