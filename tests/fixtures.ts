import { mkdtempDisposableSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Metadata, State } from "../src/model";

export function tempDirectory() {
  return mkdtempDisposableSync(join(realpathSync(tmpdir()), "arxiv-test-"));
}

export function metadata(): Metadata {
  return {
    id: "2104.01234v3",
    version: 3,
    title: "Energy",
    authors: ["A. Chen"],
    published: "2021-04-05",
  };
}

export function taskState(): State {
  return {
    agent: "codex",
    status: "Inspecting",
    detail: "",
    updatedAt: "2021-04-06",
  };
}
