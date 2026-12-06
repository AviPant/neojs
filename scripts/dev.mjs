// npm run dev: the game server (tsx watch, :3000) and the Vite dev server (:5173) together.
// Vite forwards /api and /socket.io to :3000. Open http://localhost:5173
import { spawn } from "node:child_process";

const procs = [
  { name: "server", color: "\x1b[36m", cmd: "npx tsx watch server/src/index.ts" },
  { name: "web   ", color: "\x1b[35m", cmd: "npm run dev -w @sdr/web" },
].map(({ name, color, cmd }) => {
  const p = spawn(cmd, { shell: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FORCE_COLOR: "1" } });
  const prefix = `${color}[${name}]\x1b[0m `;
  const pipe = (stream, out) =>
    stream.on("data", (buf) => {
      for (const line of buf.toString().split(/\r?\n/)) if (line.trim()) out.write(prefix + line + "\n");
    });
  pipe(p.stdout, process.stdout);
  pipe(p.stderr, process.stderr);
  p.on("exit", (code) => {
    console.log(`${prefix}exited (${code ?? "signal"}); stopping`);
    stop();
  });
  return p;
});

let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  for (const p of procs) {
    if (p.exitCode !== null) continue;
    if (process.platform === "win32") spawn("taskkill", ["/pid", String(p.pid), "/T", "/F"], { stdio: "ignore" });
    else p.kill("SIGTERM");
  }
  setTimeout(() => process.exit(0), 500);
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
