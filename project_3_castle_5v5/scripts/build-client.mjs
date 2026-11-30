/**
 * 生产构建：用 esbuild CLI 打包两个页面，再复制 HTML/CSS。
 *
 * 不用 `vite build` 的原因：Windows 沙箱里 Vite 的 esbuild 服务用管道和子进程通信会被拒绝；
 * esbuild CLI 是单进程、stdio 继承，构建稳定。`npm run dev` 仍然使用 Vite。
 *
 * 注意：`node_modules/esbuild/bin/esbuild` 在不同安装方式下可能是：
 *   - JS 启动脚本（以 #! 开头，Windows 上常见）：用 node 执行；
 *   - 原生可执行文件（Linux 上常见，Docker 里就是 ELF）：直接执行。
 * 直接 `node <ELF>` 会报 "SyntaxError: Invalid or unexpected token"，所以这里先探测文件头。
 */
import { spawnSync } from "node:child_process";
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = resolve(root, "dist/client");
const esbuildBin = resolve(root, "node_modules/esbuild/bin/esbuild");

if (!existsSync(esbuildBin)) {
  console.error(`找不到 esbuild：${esbuildBin}。请先 npm install。`);
  process.exit(1);
}

/** 读文件头判断是 JS 脚本还是原生二进制。 */
function esbuildCommand() {
  const fd = openSync(esbuildBin, "r");
  const head = Buffer.alloc(4);
  try {
    readSync(fd, head, 0, 4, 0);
  } finally {
    closeSync(fd);
  }
  const isShebang = head[0] === 0x23 && head[1] === 0x21; // "#!"
  if (isShebang) return { command: process.execPath, args: [esbuildBin] };
  return { command: esbuildBin, args: [] };
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(resolve(outDir, "display"), { recursive: true });
mkdirSync(resolve(outDir, "controller"), { recursive: true });

const { command, args: prefix } = esbuildCommand();

function build(entry, outfile) {
  const result = spawnSync(
    command,
    [
      ...prefix,
      entry,
      "--bundle",
      "--format=esm",
      "--target=es2022",
      "--minify",
      `--outfile=${outfile}`,
    ],
    { cwd: root, stdio: "inherit" }
  );
  if (result.error) {
    console.error(result.error);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}

build("src/client/display/main.ts", "dist/client/display/main.js");
build("src/client/controller/main.ts", "dist/client/controller/main.js");

function copyPage(page) {
  const html = readFileSync(resolve(root, `src/client/${page}/index.html`), "utf8");
  // 源码里写 main.ts 方便 Vite 开发；静态构建改成 main.js
  writeFileSync(
    resolve(outDir, page, "index.html"),
    html.replace("./main.ts", "./main.js")
  );
  cpSync(
    resolve(root, `src/client/${page}/${page}.css`),
    resolve(outDir, page, `${page}.css`)
  );
  // 可选：把页面目录里的 png/svg 一起带进构建产物（城堡蓝图预览等）
  for (const asset of ["castle-blueprint.png", "castle-blueprint.svg"]) {
    const source = resolve(root, `src/client/${page}/${asset}`);
    if (existsSync(source)) cpSync(source, resolve(outDir, page, asset));
  }
}

copyPage("display");
copyPage("controller");

console.log("client built:", outDir);
