import { useEffect, useState } from "react";

export type Loadable<T> = { status: "loading" } | { status: "error"; message: string; retry: () => void } | { status: "ready"; data: T };

const cache = new Map<string, Promise<unknown>>();

export function loadJson<T>(path: string): Promise<T> {
  if (!cache.has(path)) {
    cache.set(
      path,
      fetch(`./data/${path}`).then((r) => {
        if (!r.ok) throw new Error(`读取 ${path} 失败（HTTP ${r.status}）`);
        return r.json();
      }),
    );
  }
  return cache.get(path) as Promise<T>;
}

export function useJson<T>(path: string | null): Loadable<T> {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<Loadable<T>>({ status: "loading" });
  useEffect(() => {
    if (!path) return;
    let alive = true;
    setState({ status: "loading" });
    loadJson<T>(path).then(
      (data) => alive && setState({ status: "ready", data }),
      (e: Error) => {
        cache.delete(path);
        if (alive) setState({ status: "error", message: e.message, retry: () => setAttempt((n) => n + 1) });
      },
    );
    return () => {
      alive = false;
    };
  }, [path, attempt]);
  return state;
}
