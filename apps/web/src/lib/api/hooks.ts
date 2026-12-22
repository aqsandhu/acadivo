"use client";
/**
 * Minimal data hooks (no extra library, keeps the bundle small):
 *  - useApi(path, query): GET with an in-memory cache, de-duplication,
 *    refetch on focus/reconnect and manual reload.
 *  - useMutation(fn): run a write, track pending/error, map field errors.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api } from "./client";
import type { ApiResult, PageMeta } from "./types";

interface Entry {
  result?: ApiResult<unknown>;
  error?: ApiError;
  promise?: Promise<void>;
  updatedAt: number;
  listeners: Set<() => void>;
}

const cache = new Map<string, Entry>();
const STALE_MS = 15_000;

function keyOf(path: string, query?: Record<string, unknown>) {
  return query ? `${path}::${JSON.stringify(query)}` : path;
}

function entry(key: string): Entry {
  let e = cache.get(key);
  if (!e) {
    e = { updatedAt: 0, listeners: new Set() };
    cache.set(key, e);
  }
  return e;
}

function notify(e: Entry) {
  e.listeners.forEach((l) => l());
}

function load(key: string, path: string, query?: Record<string, unknown>): Promise<void> {
  const e = entry(key);
  if (e.promise) return e.promise;
  e.promise = api
    .get<unknown>(path, query)
    .then((r) => {
      e.result = r;
      e.error = undefined;
    })
    .catch((err: unknown) => {
      e.error = err instanceof ApiError ? err : new ApiError(String((err as Error)?.message ?? err), 0, "ERROR");
    })
    .finally(() => {
      e.updatedAt = Date.now();
      e.promise = undefined;
      notify(e);
    });
  notify(e);
  return e.promise;
}

/** Invalidate cached GETs whose path starts with any prefix (after a write). */
export function invalidate(...prefixes: string[]) {
  for (const [key, e] of cache.entries()) {
    if (prefixes.length === 0 || prefixes.some((p) => key.startsWith(p))) {
      e.updatedAt = 0;
      if (e.listeners.size > 0) {
        const [path, q] = key.split("::");
        void load(key, path as string, q ? (JSON.parse(q) as Record<string, unknown>) : undefined);
      }
    }
  }
}

export function clearApiCache() {
  cache.clear();
}

export interface UseApiState<T> {
  data: T | undefined;
  meta: PageMeta | undefined;
  error: ApiError | undefined;
  loading: boolean;
  /** True on first load only (no data yet). */
  initialLoading: boolean;
  reload: () => Promise<void>;
}

/**
 * GET `path` (pass null to skip). Re-runs when path/query change.
 */
export function useApi<T = unknown>(path: string | null | false | undefined, query?: Record<string, unknown>): UseApiState<T> {
  const key = path ? keyOf(path, query) : "";
  const queryRef = useRef(query);
  queryRef.current = query;

  const [, setVersion] = useState(0);
  useEffect(() => {
    if (!key) return;
    const en = entry(key);
    const l = () => setVersion((n) => n + 1);
    en.listeners.add(l);
    return () => {
      en.listeners.delete(l);
    };
  }, [key]);
  const e = key ? cache.get(key) : undefined;

  useEffect(() => {
    if (!path || !key) return;
    const en = entry(key);
    if (!en.result || Date.now() - en.updatedAt > STALE_MS) void load(key, path, queryRef.current);
  }, [key, path]);

  useEffect(() => {
    if (!path || !key) return;
    const refresh = () => {
      const en = entry(key);
      if (document.visibilityState === "visible" && Date.now() - en.updatedAt > STALE_MS) void load(key, path, queryRef.current);
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [key, path]);

  const reload = useCallback(async () => {
    if (!path || !key) return;
    entry(key).updatedAt = 0;
    await load(key, path, queryRef.current);
  }, [key, path]);

  const loading = !!e?.promise;
  return {
    data: e?.result?.data as T | undefined,
    meta: e?.result?.meta,
    error: e?.error,
    loading,
    initialLoading: !!path && !e?.result && !e?.error,
    reload,
  };
}

export interface UseMutation<A extends unknown[], R> {
  run: (...args: A) => Promise<R | undefined>;
  pending: boolean;
  error: ApiError | undefined;
  fieldErrors: Record<string, string>;
  reset: () => void;
}

/**
 * Wrap a write call. `run` resolves to the result, or undefined on error
 * (the error is kept in state and passed to onError).
 */
export function useMutation<A extends unknown[], R>(
  fn: (...args: A) => Promise<R>,
  opts: { onSuccess?: (r: R) => void; onError?: (e: ApiError) => void } = {}
): UseMutation<A, R> {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | undefined>();
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const fnRef = useRef(fn);
  fnRef.current = fn;

  const run = useCallback(async (...args: A) => {
    setPending(true);
    setError(undefined);
    try {
      const r = await fnRef.current(...args);
      optsRef.current.onSuccess?.(r);
      return r;
    } catch (err) {
      const apiErr = err instanceof ApiError ? err : new ApiError(String((err as Error)?.message ?? err), 0, "ERROR");
      setError(apiErr);
      optsRef.current.onError?.(apiErr);
      return undefined;
    } finally {
      setPending(false);
    }
  }, []);

  return {
    run,
    pending,
    error,
    fieldErrors: error?.fieldErrors ?? {},
    reset: () => setError(undefined),
  };
}
