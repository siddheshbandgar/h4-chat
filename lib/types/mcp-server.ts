export type McpTransport = "http" | "sse";

export type McpOAuthStatus = "none" | "required" | "pending" | "connected";

export type McpOAuthClientAuthMethod =
  | "client_secret_post"
  | "client_secret_basic"
  | "none";

export type McpOAuthRecord = {
  status: McpOAuthStatus;
  clientId?: string;
  clientSecret?: string;
  clientIdIssuedAt?: number;
  clientSecretExpiresAt?: number;
  accessToken?: string;
  refreshToken?: string;
  tokenType?: string;
  scope?: string;
  expiresAt?: string;
  codeVerifier?: string;
  state?: string;
  redirectUrl?: string;
  tokenEndpointAuthMethod?: McpOAuthClientAuthMethod;
  grantTypes?: string[];
};

export type StoredMcpServer = {
  id: string;
  name: string;
  url: string;
  transport: McpTransport;
  headers?: Record<string, string>;
  enabled: boolean;
  authStatus?: McpOAuthStatus;
  createdAt?: string;
  updatedAt?: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== undefined && value !== null && !Array.isArray(value);

export const parseMcpOAuthRecord = (value: unknown): McpOAuthRecord | undefined => {
  if (!isRecord(value)) return undefined;

  const hasClientId = typeof value.clientId === "string";
  const hasAccessToken = typeof value.accessToken === "string";
  const status =
    parseMcpOAuthStatus(value.status) ??
    (hasAccessToken ? "connected" : hasClientId ? "pending" : undefined);
  if (!status) return undefined;

  const record: McpOAuthRecord = { status };
  if (typeof value.clientId === "string") record.clientId = value.clientId;
  if (typeof value.clientSecret === "string") record.clientSecret = value.clientSecret;
  if (typeof value.clientIdIssuedAt === "number") {
    record.clientIdIssuedAt = value.clientIdIssuedAt;
  }
  if (typeof value.clientSecretExpiresAt === "number") {
    record.clientSecretExpiresAt = value.clientSecretExpiresAt;
  }
  if (typeof value.accessToken === "string") record.accessToken = value.accessToken;
  if (typeof value.refreshToken === "string") record.refreshToken = value.refreshToken;
  if (typeof value.tokenType === "string") record.tokenType = value.tokenType;
  if (typeof value.scope === "string") record.scope = value.scope;
  if (typeof value.expiresAt === "string") record.expiresAt = value.expiresAt;
  if (typeof value.codeVerifier === "string") record.codeVerifier = value.codeVerifier;
  if (typeof value.state === "string") record.state = value.state;
  if (typeof value.redirectUrl === "string") record.redirectUrl = value.redirectUrl;
  if (
    value.tokenEndpointAuthMethod === "client_secret_post" ||
    value.tokenEndpointAuthMethod === "client_secret_basic" ||
    value.tokenEndpointAuthMethod === "none"
  ) {
    record.tokenEndpointAuthMethod = value.tokenEndpointAuthMethod;
  }
  if (Array.isArray(value.grantTypes)) {
    const grantTypes = value.grantTypes.filter(
      (item): item is string => typeof item === "string" && item.length > 0,
    );
    if (grantTypes.length > 0) record.grantTypes = grantTypes;
  } else if (typeof value.grantTypes === "string" && value.grantTypes.trim()) {
    record.grantTypes = value.grantTypes.split(" ").filter(Boolean);
  }

  return record;
};

export const parseMcpOAuthStatus = (value: unknown): McpOAuthStatus | undefined => {
  if (
    value === "none" ||
    value === "required" ||
    value === "pending" ||
    value === "connected"
  ) {
    return value;
  }
  return undefined;
};

export const deriveMcpAuthStatus = (value: unknown): McpOAuthStatus => {
  const record = parseMcpOAuthRecord(value);
  if (!record) return "none";
  if (record.status === "connected") {
    return record.accessToken ? "connected" : "required";
  }
  return record.status;
};

export const sanitizeMcpServerForClient = (
  id: string,
  data: Record<string, unknown>,
) => {
  const { oauth: _oauth, ...rest } = data;
  return {
    ...rest,
    id,
    authStatus: deriveMcpAuthStatus(data.oauth),
  };
};

export const parseWwwAuthenticateResourceMetadata = (
  header?: string | null,
) => {
  if (!header) return undefined;
  const match = header.match(/resource_metadata="([^"]*)"/i);
  if (!match?.[1]) return undefined;
  try {
    return new URL(match[1]).toString();
  } catch {
    return undefined;
  }
};

export const slugifyMcpId = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");

export const normalizeMcpHeaders = (value: unknown) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }

  const headers = Object.entries(value).reduce<Record<string, string>>(
    (acc, [key, headerValue]) => {
      if (typeof headerValue === "string") {
        acc[key] = headerValue;
      }

      return acc;
    },
    {},
  );

  return Object.keys(headers).length > 0 ? headers : undefined;
};

export const parseMcpHeadersJson = (value: string) => {
  const trimmed = value.trim();

  if (!trimmed) {
    return undefined;
  }

  try {
    return normalizeMcpHeaders(JSON.parse(trimmed)) ?? {};
  } catch {
    return null;
  }
};
