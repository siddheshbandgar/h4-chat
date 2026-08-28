import { useSyncExternalStore } from "react";

// A stream outlives the Chat component that started it, so "is this thread
// still responding?" has to be tracked outside the component tree.
const streamingThreadIds = new Set<string>();
const listeners = new Set<() => void>();

const emit = () => {
  listeners.forEach((listener) => listener());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const markThreadStreamStarted = (threadId: string) => {
  if (!threadId || streamingThreadIds.has(threadId)) return;

  streamingThreadIds.add(threadId);
  emit();
};

export const markThreadStreamEnded = (threadId: string) => {
  if (!streamingThreadIds.delete(threadId)) return;

  emit();
};

export const useIsThreadStreaming = (threadId: string) =>
  useSyncExternalStore(
    subscribe,
    () => streamingThreadIds.has(threadId),
    () => false,
  );
