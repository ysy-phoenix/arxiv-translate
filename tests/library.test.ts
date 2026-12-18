import { expect, test } from "bun:test";
import type { Paper } from "../src/model";
import { paperPage } from "../src/web/library";
import { metadata, taskState } from "./fixtures";

test("search and sort the entire library before clamping the selected page", () => {
  const papers = Array.from({ length: 6 }, (_, i): Paper => ({
    ...metadata(),
    id: `2104.${10000 + i}v3`,
    title: `Paper ${i}`,
    state: { ...taskState(), updatedAt: `2026-01-0${i + 1}` },
    official: true,
    translation: false,
    local: false,
    reading: {},
  }));
  expect(paperPage(papers, "", "updated", 2)).toMatchObject({
    start: 5,
    pages: 2,
    visible: [papers[0]],
  });
  expect(paperPage(papers, "", "title", 1).visible[0]).toBe(papers[0]!);
  expect(paperPage(papers, "paper 0", "updated", 2)).toMatchObject({
    page: 1,
    total: 1,
    visible: [papers[0]],
  });
  expect(paperPage(papers, "absent", "updated", 1).visible).toEqual([]);
});
