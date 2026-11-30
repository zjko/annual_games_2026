import { drawScene } from "../src/client/display/render.js";
import { createDemoSnapshot } from "../src/client/display/demo.js";
import type { GameSnapshot } from "../src/shared/types.js";

/**
 * 无浏览器渲染冒烟：用一个记录调用的假 Canvas 2D context 跑一遍 drawScene，
 * 确认大屏渲染代码在真实快照下不会抛异常、确实画出了东西。
 */
function makeContext(): { ctx: CanvasRenderingContext2D; calls: { fillRect: number; fillText: number } } {
  const calls = { fillRect: 0, fillText: 0 };
  const gradient = { addColorStop: () => {} };
  const target: Record<string, unknown> = {
    canvas: { width: 1920, height: 1080 },
    measureText: (text: string) => ({ width: String(text).length * 10 }),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    setLineDash: () => {},
    save: () => {},
    restore: () => {},
    beginPath: () => {},
    closePath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    arc: () => {},
    arcTo: () => {},
    quadraticCurveTo: () => {},
    fill: () => {},
    stroke: () => {},
    clip: () => {},
    fillRect: () => {
      calls.fillRect += 1;
    },
    clearRect: () => {},
    fillText: () => {
      calls.fillText += 1;
    },
  };

  const ctx = new Proxy(target, {
    get(obj, prop) {
      if (prop in obj) return obj[prop as string];
      return 0;
    },
    set(obj, prop, value) {
      obj[prop as string] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;

  return { ctx, calls };
}

function assert(name: string, ok: boolean, detail = ""): void {
  if (!ok) {
    console.error(`  ✗ ${name}${detail ? `（${detail}）` : ""}`);
    process.exitCode = 1;
    return;
  }
  console.log(`  ✓ ${name}${detail ? `（${detail}）` : ""}`);
}

console.log("【大屏渲染冒烟】");
const demo = createDemoSnapshot();

{
  const { ctx, calls } = makeContext();
  drawScene(ctx, null, 1000);
  assert("未连接画面不抛异常", calls.fillText >= 1);
}

{
  const { ctx, calls } = makeContext();
  drawScene(ctx, demo, 1000);
  assert(
    "playing 画面能画出城堡和文字",
    calls.fillRect > 500 && calls.fillText > 20,
    `fillRect=${calls.fillRect}, fillText=${calls.fillText}`
  );
}

{
  const lobby: GameSnapshot = { ...demo, phase: "lobby" };
  const { ctx } = makeContext();
  drawScene(ctx, lobby, 1000);
  assert("lobby 背景不抛异常", true);
}

{
  const countdown: GameSnapshot = { ...demo, phase: "countdown", countdown: 2 };
  const { ctx } = makeContext();
  drawScene(ctx, countdown, 1000);
  assert("countdown 覆盖层不抛异常", true);
}

{
  const result: GameSnapshot = {
    ...demo,
    phase: "result",
    result: {
      winner: 0,
      reason: "time",
      coverage: [demo.teams[0].coverage, demo.teams[1].coverage],
      correctCells: [demo.teams[0].correctCells, demo.teams[1].correctCells],
      wasteCells: [demo.teams[0].wasteCells, demo.teams[1].wasteCells],
    },
  };
  const { ctx } = makeContext();
  drawScene(ctx, result, 1000);
  assert("result 压暗层不抛异常", true);
}

console.log(process.exitCode ? "\n渲染冒烟失败" : "\n渲染冒烟通过");
