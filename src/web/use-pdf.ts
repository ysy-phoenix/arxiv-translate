import { useEffect, useRef, useState } from "react";
import type { Paper, Reading, Side } from "../model";
import { pdfURL } from "./ui/common";
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
} from "pdfjs-dist";
import {
  EventBus,
  PDFFindController,
  PDFLinkService,
  PDFViewer,
  LinkTarget,
} from "pdfjs-dist/web/pdf_viewer.mjs";
GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
export type Outline = NonNullable<
  Awaited<ReturnType<PDFDocumentProxy["getOutline"]>>
>;
export type Panel = { el: HTMLDivElement; skip: number | null };

export type PaneProps = {
  paper: Paper;
  side: Side;
  register: (side: Side, panel?: Panel) => void;
  move: (side: Side, ratio: number) => void;
  position: number;
  remember: (change: Reading) => void;
};

export function usePdf({
  paper,
  side,
  register,
  move,
  position,
  remember,
}: PaneProps) {
  const root = useRef<HTMLDivElement>(null);
  const pdf = useRef<{
    viewer: PDFViewer;
    bus: EventBus;
    links: PDFLinkService;
  } | null>(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [zoom, setZoom] = useState(0);
  const [outline, setOutline] = useState<Outline>([]);
  const [matches, setMatches] = useState("");
  const [problem, setProblem] = useState("");
  const [typed, setTyped] = useState<string | null>(null);
  const url = pdfURL(paper, side);
  // The initial scroll position belongs to this document. Polling updates
  // must not reload the PDF or reset a reader in the middle of a page.
  useEffect(() => {
    const el = root.current!;
    const panel: Panel = { el, skip: null };
    const bus = new EventBus();
    const links = new PDFLinkService({
      eventBus: bus,
      externalLinkTarget: LinkTarget.SELF,
    });
    const findController = new PDFFindController({
      eventBus: bus,
      linkService: links,
    });
    const controller = new AbortController();
    // PDF.js accepts abortSignal at runtime but omits it from PDFViewerOptions.
    const options = {
      abortSignal: controller.signal,
      container: el,
      eventBus: bus,
      linkService: links,
      findController,
      imageResourcesPath: "/images/",
      maxCanvasPixels: 12_000_000,
      enableAutoLinking: false,
    };
    const viewer = new PDFViewer(options);
    pdf.current = { viewer, bus, links };
    links.setViewer(viewer);
    let initialized = false;
    let frame = 0;
    bus.on("pagechanging", ({ pageNumber }: { pageNumber: number }) => {
      setPage(pageNumber);
      setTyped(null);
    });
    bus.on("scalechanging", ({ scale: s }: { scale: number }) =>
      setZoom(Math.round(s * 100)),
    );
    for (const name of ["updatefindmatchescount", "updatefindcontrolstate"]) {
      bus.on(
        name,
        ({
          matchesCount: m,
        }: {
          matchesCount: { total: number; current: number };
        }) => {
          if (m) setMatches(m.current + " / " + m.total);
        },
      );
    }
    bus.on("pagesinit", () => {
      viewer.currentScaleValue = "page-width";
      frame = requestAnimationFrame(() => {
        el.scrollTop = position * (el.scrollHeight - el.clientHeight);
        panel.skip = el.scrollTop;
        initialized = true;
        register(side, panel);
      });
    });
    const resize = new ResizeObserver(() => {
      if (initialized && viewer.currentScaleValue === "page-width")
        viewer.currentScaleValue = "page-width";
    });
    resize.observe(el);
    const scroll = () => {
      if (!initialized || el.scrollHeight <= el.clientHeight) return;
      const ratio = Math.min(
        1,
        Math.max(0, el.scrollTop / (el.scrollHeight - el.clientHeight)),
      );
      const skip = panel.skip;
      panel.skip = null;
      remember({ [side]: ratio });
      if (skip === null || Math.abs(skip - el.scrollTop) > 1) move(side, ratio);
    };
    el.addEventListener("scroll", scroll, {
      passive: true,
      signal: controller.signal,
    });
    const task = getDocument({
      url,
      cMapUrl: "/cmaps/",
      cMapPacked: true,
      standardFontDataUrl: "/standard_fonts/",
      wasmUrl: "/wasm/",
      iccUrl: "/iccs/",
    });
    task.promise
      .then(async (doc) => {
        if (controller.signal.aborted) return;
        // PDF.js caches page 1. Keep its pending load here so leaving the
        // reader cannot reject the viewer's initialization after teardown.
        await doc.getPage(1);
        if (controller.signal.aborted) return;
        links.setDocument(doc);
        viewer.setDocument(doc);
        setTotal(doc.numPages);
        const tree = await doc.getOutline();
        if (!controller.signal.aborted) setOutline(tree ?? []);
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setProblem("无法载入 PDF · " + e.message);
      });
    return () => {
      controller.abort();
      cancelAnimationFrame(frame);
      register(side);
      resize.disconnect();
      viewer.setDocument(null);
      pdf.current = null;
      void task.destroy();
    };
  }, [url]);
  return {
    root,
    pdf,
    page,
    total,
    zoom,
    outline,
    matches,
    problem,
    typed,
    setTyped,
    url,
  };
}
