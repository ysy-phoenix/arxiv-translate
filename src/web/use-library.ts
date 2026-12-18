import { useCallback, useEffect, useRef, useState } from "react";
import { displayTitle } from "../model";
import type { Library } from "./ui/common";

const idleInterval = 5500;
const activeInterval = 1100;

export function useLibrary() {
  const [library, setLibrary] = useState<Library>();
  const [offline, setOffline] = useState(false);
  const last = useRef<{ text: string; library: Library } | null>(null);
  const sequence = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    const response = await fetch("/api/papers");
    if (!response.ok) throw Error("无法读取论文库");
    const text = await response.text();
    if (request === sequence.current) setOffline(false);
    if (last.current?.text === text) return last.current.library;

    const data: Library = JSON.parse(text);
    for (const paper of data.papers) paper.title = displayTitle(paper.title);
    if (request === sequence.current) {
      last.current = { text, library: data };
      setLibrary(data);
    }
    return data;
  }, []);

  const interval = library?.active.length ? activeInterval : idleInterval;
  useEffect(() => {
    let polling = false;
    let stopped = false;
    async function poll() {
      if (document.hidden || polling) return;
      polling = true;
      try {
        await refresh();
      } catch {
        if (!stopped) setOffline(true);
      } finally {
        polling = false;
      }
    }
    if (!last.current) void poll();
    const timer = setInterval(poll, interval);
    document.addEventListener("visibilitychange", poll);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [refresh, interval]);

  return { library, refresh, offline };
}
