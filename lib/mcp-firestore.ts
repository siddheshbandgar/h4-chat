import { getAdminFirestore } from "@/lib/clients/firebase-admin";
import {
  deriveMcpAuthStatus,
  normalizeMcpHeaders,
  parseMcpOAuthRecord,
  type McpOAuthRecord,
  type McpOAuthStatus,
  type McpTransport,
} from "@/lib/types/mcp-server";

export type FirestoreMcpServer = {
  id: string;
  name?: string;
  url: string;
  transport: McpTransport;
  headers?: Record<string, string>;
  enabled?: boolean;
  authStatus?: McpOAuthStatus;
  oauth?: McpOAuthRecord;
};

const CACHE_TTL_MS = 30_000;
const cache = new Map<string, { expiresAt: number; servers: FirestoreMcpServer[] }>();

export const invalidateUserMcpServersCache = (userId: string) => {
  cache.delete(userId);
};

export const getUserMcpServersFromFirestore = async ({
  userId,
}: {
  userId?: string;
}): Promise<FirestoreMcpServer[]> => {
  if (!userId) {
    return [];
  }

  const cached = cache.get(userId);

  if (cached && cached.expiresAt > Date.now()) {
    return cached.servers;
  }

  const db = getAdminFirestore();

  if (!db) {
    return [];
  }

  try {
    const snapshot = await db.collection(`users/${userId}/mcpServers`).get();

    const servers = snapshot.docs
      .map((doc): FirestoreMcpServer | undefined => {
        const data = doc.data();
        const id = typeof data.id === "string" ? data.id : doc.id;
        const url = typeof data.url === "string" ? data.url : undefined;

        if (!id || !url) {
          return undefined;
        }

        const oauth = parseMcpOAuthRecord(data.oauth);

        return {
          id,
          name: typeof data.name === "string" ? data.name : undefined,
          url,
          transport: data.transport === "sse" ? "sse" : "http",
          headers: normalizeMcpHeaders(data.headers),
          enabled: typeof data.enabled === "boolean" ? data.enabled : true,
          authStatus: deriveMcpAuthStatus(data.oauth),
          oauth,
        };
      })
      .filter((server): server is FirestoreMcpServer => Boolean(server))
      .filter((server) => server.enabled !== false);

    cache.set(userId, { expiresAt: Date.now() + CACHE_TTL_MS, servers });

    return servers;
  } catch (error) {
    console.error(
      "Failed to load MCP servers from Firestore:",
      error instanceof Error ? error.message : error,
    );
    return [];
  }
};
