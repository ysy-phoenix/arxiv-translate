import {
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { join, dirname, resolve } from "node:path";

const maxWorkspaceJsonBytes = 1024 ** 2;

export function atomic(file: string, content: string | Uint8Array) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temp = file + "." + crypto.randomUUID() + ".tmp";
  try {
    writeFileSync(temp, content, { flag: "wx", mode: 0o600, flush: true });
    renameSync(temp, file);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}
export function json<T>(file: string): T {
  return JSON.parse(readFileSync(file, "utf8"));
}
export function workspaceJson<T>(path: string): T {
  if (regular(path).size > maxWorkspaceJsonBytes) throw Error("工作文件过大");
  return json<T>(path);
}
export function save(file: string, value: unknown) {
  atomic(file, JSON.stringify(value, null, 2) + "\n");
}
export function regular(path: string) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1) throw Error("需要普通文件");
  return stat;
}
export function directory(path: string) {
  if (!lstatSync(path).isDirectory() || realpathSync(path) !== resolve(path))
    throw Error("目录中存在链接");
  return path;
}
export function files(root: string, prefix = "", paths: string[] = []) {
  for (const item of readdirSync(join(root, prefix), { withFileTypes: true })) {
    const path = join(prefix, item.name);
    if (item.isDirectory()) files(root, path, paths);
    else {
      regular(join(root, path));
      paths.push(path);
    }
  }
  return paths;
}
export function message(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}
