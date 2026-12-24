// npm run dev: the whole site on http://localhost:5000 with the Firebase emulators (sign in, uploads, orders).
// The emulators need Java 25 or newer. Without it, or with --static, only the pages are served.
// PORT changes the port of the pages-only server.
import { spawn, spawnSync } from "node:child_process";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/, "");
const MIN_JAVA = 25;
const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".webp": "image/webp", ".gif": "image/gif", ".mp4": "video/mp4", ".woff2": "font/woff2",
};

function javaVersion() {
  const { stderr } = spawnSync("java", ["-version"], { encoding: "utf8" });
  return Number(/version "(\d+)/.exec(stderr || "")?.[1] || 0);
}

function run(command) {
  const { status } = spawnSync(command, { cwd: ROOT, stdio: "inherit", shell: true });
  if (status !== 0) process.exit(status ?? 1);
}

function serveStatic() {
  const port = Number(process.env.PORT) || 5000;
  const server = createServer((req, res) => {
    let file;
    try {
      const url = new URL(req.url, "http://localhost");
      file = join(ROOT, decodeURIComponent(url.pathname));
      const hidden = file.slice(ROOT.length).split(sep).some((part) => part.startsWith("."));
      if (hidden || !(file + sep).startsWith(ROOT + sep)) throw new Error("outside the site");
      if (statSync(file).isDirectory()) {
        if (!url.pathname.endsWith("/")) { res.writeHead(302, { Location: `${url.pathname}/${url.search}` }).end(); return; }
        file = join(file, "index.html");
      }
      if (!statSync(file).isFile()) throw new Error("not a file");
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
      return;
    }
    res.writeHead(200, { "Content-Type": TYPES[extname(file).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-store" });
    createReadStream(file).on("error", () => res.destroy()).pipe(res);
  });
  server.on("error", (err) => {
    console.error(err.code === "EADDRINUSE" ? `Port ${port} is in use. Try PORT=5050 npm run dev:static` : err.message);
    process.exit(1);
  });
  server.listen(port, "localhost", () => console.log(`Site: http://localhost:${port}/  Photographers: http://localhost:${port}/photographers/`));
}

const java = process.argv.includes("--static") ? 0 : javaVersion();
if (java >= MIN_JAVA) {
  // Install when missing, or when the lock file changed since the last install (after a pull).
  const installed = join(ROOT, "functions", "node_modules", ".package-lock.json");
  const lock = join(ROOT, "functions", "package-lock.json");
  if (!existsSync(installed) || statSync(installed).mtimeMs < statSync(lock).mtimeMs) run("npm --prefix functions ci");
  run("npm --prefix functions run build");
  const child = spawn("npx --yes firebase-tools@16 emulators:start --project techrun-2027", { cwd: ROOT, stdio: "inherit", shell: true });
  // Ctrl+C reaches the emulators too; wait for them to shut down cleanly.
  process.on("SIGINT", () => {});
  process.on("SIGTERM", () => child.kill("SIGTERM"));
  child.on("exit", (code) => process.exit(code ?? 0));
} else {
  if (!process.argv.includes("--static")) {
    console.log(`Java ${MIN_JAVA} or newer not found${java ? ` (this is ${java})` : ""}: serving the pages only. Sign in, uploads and orders need it.`);
  }
  serveStatic();
}
