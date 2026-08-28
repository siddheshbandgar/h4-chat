import type { Chat } from "@ai-sdk/react";
import type { ThreadMessage } from "@/lib/types/thread";

// Chat instances outlive the component that renders them, so a stream keeps
// filling its thread while you are looking at another one.
const MAX_CACHED_CHATS = 2;

type Entry = {
  chat: Chat<ThreadMessage>;
  lastUsedAt: number;
};

const entries = new Map<string, Entry>();

const evictIdleChats = () => {
  if (entries.size <= MAX_CACHED_CHATS) return;

  const idle = [...entries.entries()]
    .filter(
      ([, entry]) =>
        entry.chat.status === "ready" || entry.chat.status === "error",
    )
    .sort((a, b) => a[1].lastUsedAt - b[1].lastUsedAt);

  for (const [threadId] of idle.slice(0, entries.size - MAX_CACHED_CHATS)) {
    entries.delete(threadId);
  }
};

export const getThreadChat = (
  threadId: string,
  create: () => Chat<ThreadMessage>,
) => {
  const existing = entries.get(threadId);

  if (existing) {
    existing.lastUsedAt = Date.now();
    return existing.chat;
  }

  const chat = create();
  entries.set(threadId, { chat, lastUsedAt: Date.now() });
  evictIdleChats();

  return chat;
};

// Messages are held in memory here, so this must run whenever the user changes.
export const clearThreadChats = () => {
  entries.clear();
};
