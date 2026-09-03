import { createMCPClient, type MCPClient } from "@ai-sdk/mcp";
import type { ToolSet } from "ai";
import {
  createTokensOnlyMcpOAuthProvider,
  isMcpUnauthorizedError,
  markMcpOAuthRequired,
} from "@/lib/mcp-oauth";
import {
  parseMcpOAuthRecord,
  type McpOAuthRecord,
  type McpOAuthStatus,
  type McpTransport,
} from "@/lib/types/mcp-server";

type McpServerConfig = {
  id: string;
  name?: string;
  url: string;
  transport?: McpTransport;
  headers?: Record<string, string>;
  enabled?: boolean;
  authStatus?: McpOAuthStatus;
  oauth?: McpOAuthRecord;
};

export type McpServerInput = {
  id: string;
  name?: string;
  url: string;
  transport?: McpTransport;
  headers?: Record<string, string>;
  enabled?: boolean;
  authStatus?: McpOAuthStatus;
  oauth?: McpOAuthRecord;
};

type McpToolContext = {
  tools: ToolSet;
  clients: MCPClient[];
  servers: Array<{
    id: string;
    name: string;
    instructions?: string;
    toolNames: string[];
  }>;
  needsAuth: Array<{ id: string; name: string }>;
};

const ZEPTO_SERVER_ID = "zepto";

export const getConfiguredMcpServers = (
  requestServers: McpServerInput[] = []
): McpServerConfig[] => {
  const servers = [
    ...parseMcpServersJson(process.env.MCP_SERVERS_JSON),
    ...getZeptoMcpServerConfig(),
    ...requestServers
      .map(normalizeMcpServerConfig)
      .filter((server): server is McpServerConfig => Boolean(server)),
  ];

  const seen = new Set<string>();

  return servers
    .filter((server) => server.enabled !== false)
    .filter((server) => {
      if (!server.id || !server.url || seen.has(server.id)) {
        return false;
      }

      seen.add(server.id);
      return true;
    });
};

export const isMcpConfigured = () => getConfiguredMcpServers().length > 0;

export const createMcpToolContext = async (
  userId?: string,
  requestServers: McpServerInput[] = []
): Promise<
  McpToolContext | undefined
> => {
  if (!userId && process.env.MCP_ALLOW_UNAUTHENTICATED !== "true") {
    return undefined;
  }

  const configs = getConfiguredMcpServers(requestServers);

  if (configs.length === 0) {
    return undefined;
  }

  const clients: MCPClient[] = [];
  const tools: ToolSet = {};
  const servers: McpToolContext["servers"] = [];
  const needsAuth: McpToolContext["needsAuth"] = [];

  for (const config of configs) {
    const displayName = config.name ?? config.id;
    const needsSignIn =
      (config.authStatus === "required" || config.authStatus === "pending") &&
      !config.oauth?.accessToken;

    if (needsSignIn) {
      needsAuth.push({ id: config.id, name: displayName });
      continue;
    }

    const authProvider =
      userId && config.oauth?.accessToken
        ? createTokensOnlyMcpOAuthProvider({
            userId,
            serverId: config.id,
            record: config.oauth,
          })
        : undefined;

    try {
      const client = await createMCPClient({
        clientName: "h4-chat",
        version: "0.1.0",
        transport: {
          type: config.transport ?? "http",
          url: config.url,
          headers: config.headers,
          redirect: "follow",
          ...(authProvider ? { authProvider } : {}),
        },
        onUncaughtError: (error) => {
          console.error(`MCP uncaught error (${config.id}):`, error);
        },
      });
      const serverTools = (await client.tools()) as unknown as ToolSet;
      const namespacedTools = namespaceTools(config.id, config.name, serverTools);

      Object.assign(tools, namespacedTools);
      clients.push(client);
      servers.push({
        id: config.id,
        name: displayName,
        instructions: client.instructions,
        toolNames: Object.keys(namespacedTools),
      });
    } catch (error) {
      console.error(`Failed to load MCP server (${config.id}):`, error);
      if (userId && isMcpUnauthorizedError(error)) {
        await markMcpOAuthRequired(userId, config.id, config.oauth).catch(
          (markError) => {
            console.error(
              `Failed to mark MCP OAuth required (${config.id}):`,
              markError,
            );
          },
        );
        needsAuth.push({ id: config.id, name: displayName });
      }
    }
  }

  if (Object.keys(tools).length === 0 && needsAuth.length === 0) {
    await closeMcpClients(clients);
    return undefined;
  }

  return { tools, clients, servers, needsAuth };
};

export const closeMcpClients = async (clients: MCPClient[]) => {
  await Promise.allSettled(clients.map((client) => client.close()));
};

const parseMcpServersJson = (value?: string): McpServerConfig[] => {
  if (!value) {
    return [];
  }

  try {
    const parsed: unknown = JSON.parse(value);
    const servers = Array.isArray(parsed) ? parsed : [parsed];

    return servers
      .map(normalizeMcpServerConfig)
      .filter((server): server is McpServerConfig => Boolean(server));
  } catch (error) {
    console.error("Invalid MCP_SERVERS_JSON:", error);
    return [];
  }
};

const normalizeMcpServerConfig = (value: unknown): McpServerConfig | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }

  const id = typeof value.id === "string" ? value.id : undefined;
  const url = typeof value.url === "string" ? value.url : undefined;

  if (!id || !url) {
    return undefined;
  }

  return {
    id: sanitizeToolSegment(id),
    name: typeof value.name === "string" ? value.name : undefined,
    url,
    transport: value.transport === "sse" ? "sse" : "http",
    headers: normalizeHeaders(value.headers),
    enabled: typeof value.enabled === "boolean" ? value.enabled : true,
    authStatus:
      value.authStatus === "required" ||
      value.authStatus === "pending" ||
      value.authStatus === "connected" ||
      value.authStatus === "none"
        ? value.authStatus
        : undefined,
    oauth: parseMcpOAuthRecord(value.oauth),
  };
};

const getZeptoMcpServerConfig = (): McpServerConfig[] => {
  const url = process.env.MCP_ZEPTO_URL;

  if (!url) {
    return [];
  }

  return [
    {
      id: ZEPTO_SERVER_ID,
      name: "Zepto",
      url,
      transport: process.env.MCP_ZEPTO_TRANSPORT === "sse" ? "sse" : "http",
      headers: getZeptoHeaders(),
    },
  ];
};

const getZeptoHeaders = () => {
  const headers = normalizeHeadersFromJson(process.env.MCP_ZEPTO_HEADERS_JSON);
  const token = process.env.MCP_ZEPTO_AUTH_TOKEN;

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  return Object.keys(headers).length > 0 ? headers : undefined;
};

const normalizeHeadersFromJson = (value?: string) => {
  if (!value) {
    return {};
  }

  try {
    return normalizeHeaders(JSON.parse(value)) ?? {};
  } catch (error) {
    console.error("Invalid MCP headers JSON:", error);
    return {};
  }
};

const normalizeHeaders = (value: unknown) => {
  if (!isRecord(value)) {
    return undefined;
  }

  const headers = Object.entries(value).reduce<Record<string, string>>(
    (acc, [key, headerValue]) => {
      if (typeof headerValue === "string") {
        acc[key] = headerValue;
      }

      return acc;
    },
    {}
  );

  return Object.keys(headers).length > 0 ? headers : undefined;
};

const namespaceTools = (
  serverId: string,
  serverName: string | undefined,
  tools: ToolSet
): ToolSet => {
  const prefix = `mcp_${sanitizeToolSegment(serverId)}`;
  const displayName = serverName ?? serverId;

  return Object.fromEntries(
    Object.entries(tools).map(([toolName, tool]) => [
      `${prefix}_${sanitizeToolSegment(toolName)}`,
      {
        ...tool,
        description: `[${displayName} MCP] ${tool.description ?? toolName}`,
      },
    ])
  ) as ToolSet;
};

const sanitizeToolSegment = (value: string) =>
  value
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
