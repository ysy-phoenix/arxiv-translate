export const compilerImage = "arxiv-tex:local";
export const compilerPlatform = "linux/arm64";

const killGraceSeconds = 5;
const dockerOverheadSeconds = 20;
const cleanupTimeoutMs = 10_000;
const timeoutSeconds = 240;
const timeoutExitCode = 124;
const maxOutputBytes = 128 * 1024 ** 2;
const maxLogBytes = 8 * 1024 ** 2;

const sandbox = [
  "--rm",
  "--pull=never",
  `--platform=${compilerPlatform}`,
  "--network=none",
  "--read-only",
  "--cap-drop=ALL",
  "--security-opt=no-new-privileges",
  "--user=65534:65534",
  "--cpus=2",
  "--memory=3g",
  "--pids-limit=128",
  "--tmpfs=/tmp:rw,noexec,nosuid,size=1500m,mode=1777",
  "--env=HOME=/tmp",
  "--env=openout_any=p",
  "--entrypoint=timeout",
];

async function collect(
  stream: ReadableStream<Uint8Array>,
  remaining: number,
  stop: () => void,
) {
  const chunks: Uint8Array[] = [];
  for await (const chunk of stream) {
    if (remaining > 0) chunks.push(chunk.subarray(0, remaining));
    remaining -= chunk.length;
    if (remaining < 0) stop();
  }
  return Buffer.concat(chunks);
}

export async function container(
  path: string,
  script: string,
  args: string[],
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  if (path.includes(",") || path.includes('"'))
    throw Error("挂载路径包含不支持的字符");

  const name = "arxiv-" + crypto.randomUUID();
  const command = [
    "docker",
    "run",
    ...sandbox,
    `--name=${name}`,
    `--mount=type=bind,src=${path},dst=/input,readonly`,
    compilerImage,
    "-k",
    String(killGraceSeconds),
    String(timeoutSeconds),
    "sh",
    "-ec",
    script,
    "run",
    ...args,
  ];
  const proc = Bun.spawn(command, {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });

  let cleanup: Promise<number> | undefined;
  function stop() {
    if (cleanup) return;
    cleanup = Bun.spawn(["docker", "rm", "-f", name], {
      stdout: "ignore",
      stderr: "ignore",
      timeout: cleanupTimeoutMs,
    }).exited;
    proc.kill();
  }

  // Allow time for Docker to start and reap the process after its own timeout.
  const timer = setTimeout(
    stop,
    (timeoutSeconds + dockerOverheadSeconds) * 1000,
  );
  signal?.addEventListener("abort", stop, { once: true });
  try {
    const [exitCode, out, err] = await Promise.all([
      proc.exited,
      collect(proc.stdout, maxOutputBytes, stop),
      collect(proc.stderr, maxLogBytes, stop),
    ]);
    signal?.throwIfAborted();
    const code = cleanup ? timeoutExitCode : exitCode;
    const reason = code === timeoutExitCode ? "\n超出时间或输出限制" : "";
    return { code, out, log: err.toString() + reason };
  } catch (error) {
    stop();
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
    await cleanup;
  }
}
