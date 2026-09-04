import {
  auth,
  UnauthorizedError,
  type OAuthClientProvider,
  type OAuthTokens,
} from "@ai-sdk/mcp";
import { v4 as uuid } from "uuid";
import { getAdminFirestore } from "@/lib/clients/firebase-admin";
import { invalidateUserMcpServersCache } from "@/lib/mcp-firestore";
import { fetchFollowingSameOriginRedirects } from "@/lib/mcp-http";
import {
  parseMcpOAuthRecord,
  parseWwwAuthenticateResourceMetadata,
  type McpOAuthClientAuthMethod,
  type McpOAuthRecord,
  type McpTransport,
} from "@/lib/types/mcp-server";

const OAUTH_STATES_COLLECTION = "mcpOAuthStates";
const STATE_TTL_MS = 15 * 60_000;
const TOKENS_ONLY_REDIRECT_URL = "http://127.0.0.1/mcp-oauth-callback";

type StoredMcpServerDoc = {
  id: string;
  name?: string;
  url: string;
  transport: McpTransport;
  headers?: Record<string, string>;
  oauth?: McpOAuthRecord;
};

type McpOAuthState = {
  userId: string;
  serverId: string;
  expiresAt: string;
  oauth?: McpOAuthRecord;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== undefined && value !== null && !Array.isArray(value);

const stripUndefined = <T extends Record<string, unknown>>(value: T) =>
  Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined),
  ) as T;

const mergeOAuthRecords = (
  ...records: Array<McpOAuthRecord | undefined>
): McpOAuthRecord =>
  records.reduce<McpOAuthRecord>(
    (merged, record) => (record ? { ...merged, ...record } : merged),
    { status: "pending" },
  );

const getDb = () => {
  const db = getAdminFirestore();
  if (!db) throw new Error("Firestore admin is not configured");
  return db;
};

const isLoopbackHost = (host: string) =>
  host.startsWith("localhost") || host.startsWith("127.0.0.1");

const normalizeOrigin = (value: string) => value.replace(/\/$/, "");

export const getPublicAppOrigins = () => {
  const values = [
    process.env.NEXT_PUBLIC_BASE_URL,
    process.env.APP_URL,
    ...(process.env.MCP_OAUTH_PUBLIC_ORIGINS?.split(",") ?? []),
  ];

  return [
    ...new Set(
      values
        .map((value) => value?.trim())
        .filter((value): value is string => Boolean(value))
        .map(normalizeOrigin),
    ),
  ];
};

export const getPublicRequestBaseUrl = (req: Request) => {
  const forwardedHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const forwardedProto =
    req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https";
  const host =
    forwardedHost || req.headers.get("host")?.split(",")[0]?.trim();

  if (host && !isLoopbackHost(host)) {
    const proto = forwardedHost ? forwardedProto : "https";
    return normalizeOrigin(`${proto}://${host}`);
  }

  const origin = new URL(req.url).origin;
  if (origin.includes("localhost") || origin.includes("127.0.0.1")) {
    return origin;
  }

  return normalizeOrigin(
    process.env.NEXT_PUBLIC_BASE_URL ||
      process.env.APP_URL ||
      origin,
  );
};

export const getMcpOAuthCallbackUrl = (baseUrl: string) =>
  `${normalizeOrigin(baseUrl)}/oauth/callback`;

export const selectMcpOAuthClientAuth = (metadata: {
  token_endpoint_auth_methods_supported?: unknown;
  grant_types_supported?: unknown;
}) => {
  const methods = Array.isArray(metadata.token_endpoint_auth_methods_supported)
    ? metadata.token_endpoint_auth_methods_supported.filter(
        (value): value is string => typeof value === "string",
      )
    : [];

  const tokenEndpointAuthMethod: McpOAuthClientAuthMethod =
    methods.includes("client_secret_post")
      ? "client_secret_post"
      : methods.includes("client_secret_basic")
        ? "client_secret_basic"
        : methods.includes("none")
          ? "none"
          : "client_secret_post";

  const supportedGrants = Array.isArray(metadata.grant_types_supported)
    ? metadata.grant_types_supported.filter(
        (value): value is string => typeof value === "string",
      )
    : [];

  const preferredGrants = ["authorization_code", "refresh_token"];
  const grantTypes =
    supportedGrants.length === 0
      ? preferredGrants
      : preferredGrants.filter((grant) => supportedGrants.includes(grant));

  if (!grantTypes.includes("authorization_code")) {
    grantTypes.unshift("authorization_code");
  }

  return { tokenEndpointAuthMethod, grantTypes };
};

export const getMcpOAuthRedirectUris = (callbackUrl: string) => {
  const uris = [callbackUrl];
  const candidates = [
    callbackUrl,
    ...getPublicAppOrigins().flatMap((origin) => [
      getMcpOAuthCallbackUrl(origin),
      `${normalizeOrigin(origin)}/api/mcp-servers/oauth/callback`,
    ]),
  ];

  for (const candidate of candidates) {
    try {
      const url = new URL(candidate);
      const hosts = isLoopbackHost(url.hostname)
        ? ["localhost", "127.0.0.1"]
        : [url.hostname];
      const paths = ["/oauth/callback", "/api/mcp-servers/oauth/callback"];

      for (const host of hosts) {
        for (const path of paths) {
          const next = new URL(url.href);
          next.hostname = host;
          next.pathname = path;
          uris.push(next.toString());
        }
      }
    } catch {
      continue;
    }
  }

  return [...new Set(uris)];
};

const applyMcpClientAuthentication = ({
  method,
  headers,
  params,
  clientId,
  clientSecret,
}: {
  method: McpOAuthClientAuthMethod;
  headers: Headers;
  params: URLSearchParams;
  clientId?: string;
  clientSecret?: string;
}) => {
  if (!clientId) return;

  if (method === "client_secret_basic") {
    if (!clientSecret) {
      throw new Error("client_secret_basic authentication requires a client_secret");
    }
    const credentials = Buffer.from(`${clientId}:${clientSecret}`).toString(
      "base64",
    );
    headers.set("Authorization", `Basic ${credentials}`);
    return;
  }

  params.set("client_id", clientId);
  if (method !== "none" && clientSecret) {
    params.set("client_secret", clientSecret);
  }
};

export const oauthTokensFromRecord = (
  record?: McpOAuthRecord,
): OAuthTokens | undefined => {
  if (!record?.accessToken) return undefined;

  return {
    access_token: record.accessToken,
    token_type: record.tokenType ?? "Bearer",
    ...(record.refreshToken ? { refresh_token: record.refreshToken } : {}),
    ...(record.scope ? { scope: record.scope } : {}),
  };
};

export const isMcpUnauthorizedError = (error: unknown) => {
  if (error instanceof UnauthorizedError) return true;
  if (
    error instanceof Error &&
    /401|unauthorized|invalid_token|authentication required/i.test(error.message)
  ) {
    return true;
  }
  return false;
};

export const probeMcpOAuthRequirement = async ({
  url,
  headers,
  transport = "http",
}: {
  url: string;
  headers?: Record<string, string>;
  transport?: McpTransport;
}): Promise<{
  required: boolean;
  scope?: string;
  authorizationServerUrl?: string;
}> => {
  let response: Response;
  try {
    response =
      transport === "sse"
        ? await fetchFollowingSameOriginRedirects(url, {
            method: "GET",
            headers: {
              Accept: "text/event-stream",
              ...headers,
            },
          })
        : await fetchFollowingSameOriginRedirects(url, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json, text/event-stream",
              ...headers,
            },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "initialize",
              params: {
                protocolVersion: "2025-03-26",
                capabilities: {},
                clientInfo: { name: "h4-chat", version: "0.1.0" },
              },
            }),
          });
  } catch (error) {
    console.error("MCP OAuth probe failed:", error);
    return { required: false };
  }

  if (response.status !== 401) {
    return { required: false };
  }

  const resourceMetadataUrl = parseWwwAuthenticateResourceMetadata(
    response.headers.get("www-authenticate") ??
      response.headers.get("WWW-Authenticate"),
  );
  const metadata = await fetchProtectedResourceMetadata(
    url,
    resourceMetadataUrl,
  );

  return oauthRequirementFromUnauthorizedResponse(url, metadata);
};

export const oauthRequirementFromUnauthorizedResponse = (
  serverUrl: string,
  metadata?: Record<string, unknown>,
) => {
  const authorizationServers = Array.isArray(metadata?.authorization_servers)
    ? metadata.authorization_servers.filter(
        (value): value is string => typeof value === "string",
      )
    : [];
  const scopes = Array.isArray(metadata?.scopes_supported)
    ? metadata.scopes_supported.filter(
        (value): value is string => typeof value === "string",
      )
    : [];

  return {
    required: true as const,
    scope: scopes.length > 0 ? scopes.join(" ") : undefined,
    authorizationServerUrl: authorizationServers[0] ?? serverUrl,
  };
};

export const discoverMcpOAuthClientSettings = async ({
  url,
  headers,
  transport = "http",
}: {
  url: string;
  headers?: Record<string, string>;
  transport?: McpTransport;
}) => {
  const probe = await probeMcpOAuthRequirement({ url, headers, transport });
  if (!probe.required) {
    return { required: false as const };
  }

  const asMetadata = probe.authorizationServerUrl
    ? await fetchAuthorizationServerMetadata(probe.authorizationServerUrl)
    : undefined;
  const clientAuth = selectMcpOAuthClientAuth(asMetadata ?? {});

  return {
    required: true as const,
    scope: probe.scope,
    ...clientAuth,
  };
};

export const startMcpOAuth = async ({
  userId,
  serverId,
  redirectUrl,
}: {
  userId: string;
  serverId: string;
  redirectUrl: string;
}) => {
  const server = await getMcpServerDoc(userId, serverId);
  if (!server) throw new Error("MCP server not found");

  const settings = await discoverMcpOAuthClientSettings({
    url: server.url,
    headers: server.headers,
    transport: server.transport,
  });

  if (!settings.required) {
    await saveMcpOAuthRecord(userId, serverId, { status: "none" });
    return { authStatus: "none" as const };
  }

  const existing = parseMcpOAuthRecord(server.oauth) ?? { status: "required" };
  if (existing.accessToken) {
    await saveMcpOAuthRecord(userId, serverId, {
      ...existing,
      status: "connected",
      scope: settings.scope ?? existing.scope,
      redirectUrl,
    });
    return { authStatus: "connected" as const };
  }

  const record: McpOAuthRecord = {
    status: "required",
    scope: settings.scope ?? existing.scope,
    redirectUrl,
    tokenEndpointAuthMethod: settings.tokenEndpointAuthMethod,
    grantTypes: settings.grantTypes,
  };

  await saveMcpOAuthRecord(userId, serverId, record);

  console.log("MCP OAuth start", {
    serverId,
    redirectUrl,
    tokenEndpointAuthMethod: record.tokenEndpointAuthMethod,
    grantTypes: record.grantTypes,
  });

  const provider = createMcpOAuthProvider({
    userId,
    serverId,
    redirectUrl,
    record,
    mode: "interactive",
  });

  const result = await auth(provider, {
    serverUrl: server.url,
    ...(settings.scope ? { scope: settings.scope } : {}),
  });

  if (result === "AUTHORIZED") {
    return { authStatus: "connected" as const };
  }

  if (!provider.authorizationUrl) {
    throw new Error("Unable to start MCP sign-in");
  }

  console.log("MCP OAuth authorize", {
    serverId,
    redirectUri: provider.authorizationUrl.searchParams.get("redirect_uri"),
    clientId: provider.authorizationUrl.searchParams.get("client_id"),
  });

  return {
    authStatus: "pending" as const,
    redirectUrl: provider.authorizationUrl.toString(),
  };
};

export const prepareMcpOAuth = async ({
  userId,
  serverId,
}: {
  userId: string;
  serverId: string;
}) => {
  const server = await getMcpServerDoc(userId, serverId);
  if (!server) throw new Error("MCP server not found");

  const probe = await probeMcpOAuthRequirement({
    url: server.url,
    headers: server.headers,
    transport: server.transport,
  });

  if (!probe.required) {
    if (server.oauth?.accessToken) {
      return { authStatus: "connected" as const };
    }
    await saveMcpOAuthRecord(userId, serverId, { status: "none" });
    return { authStatus: "none" as const };
  }

  if (server.oauth?.accessToken) {
    return { authStatus: "connected" as const };
  }

  await saveMcpOAuthRecord(userId, serverId, {
    ...server.oauth,
    status: "required",
    scope: probe.scope ?? server.oauth?.scope,
  });
  return { authStatus: "required" as const };
};

export const handleMcpOAuthCallbackRequest = async (request: Request) => {
  const requestUrl = new URL(request.url);
  const redirectUrl = await finishMcpOAuth({
    code: requestUrl.searchParams.get("code") ?? undefined,
    state: requestUrl.searchParams.get("state") ?? undefined,
    error: requestUrl.searchParams.get("error") ?? undefined,
    errorDescription:
      requestUrl.searchParams.get("error_description") ?? undefined,
    redirectBaseUrl: getPublicRequestBaseUrl(request),
  });

  return Response.redirect(redirectUrl);
};

export const finishMcpOAuth = async ({
  code,
  state,
  error,
  errorDescription,
  redirectBaseUrl,
}: {
  code?: string;
  state?: string;
  error?: string;
  errorDescription?: string;
  redirectBaseUrl: string;
}) => {
  const settingsUrl = new URL("/settings", `${redirectBaseUrl}/`);
  settingsUrl.searchParams.set("tab", "mcp");

  if (error) {
    settingsUrl.searchParams.set("mcpAuth", "error");
    settingsUrl.searchParams.set(
      "mcpError",
      errorDescription || "Sign-in was cancelled",
    );
    return settingsUrl;
  }

  if (!code || !state) {
    settingsUrl.searchParams.set("mcpAuth", "error");
    settingsUrl.searchParams.set("mcpError", "Missing OAuth response");
    return settingsUrl;
  }

  const pending = await loadMcpOAuthState(state);
  if (!pending) {
    settingsUrl.searchParams.set("mcpAuth", "error");
    settingsUrl.searchParams.set("mcpError", "Sign-in expired. Try again.");
    return settingsUrl;
  }

  const server = await getMcpServerDoc(pending.userId, pending.serverId);
  if (!server) {
    settingsUrl.searchParams.set("mcpAuth", "error");
    settingsUrl.searchParams.set("mcpError", "MCP server not found");
    return settingsUrl;
  }

  if (server.name) {
    settingsUrl.searchParams.set("mcpName", server.name);
  }

  const record = mergeOAuthRecords(server.oauth, pending.oauth);
  const callbackRedirectUrl =
    record.redirectUrl || getMcpOAuthCallbackUrl(redirectBaseUrl);

  console.log("MCP OAuth finish", {
    serverId: pending.serverId,
    hasClientId: Boolean(record.clientId),
    hasClientSecret: Boolean(record.clientSecret),
    hasCodeVerifier: Boolean(record.codeVerifier),
    redirectUrl: callbackRedirectUrl,
  });

  const provider = createMcpOAuthProvider({
    userId: pending.userId,
    serverId: pending.serverId,
    redirectUrl: callbackRedirectUrl,
    record,
    mode: "interactive",
  });

  try {
    await auth(provider, {
      serverUrl: server.url,
      authorizationCode: code,
      callbackState: state,
    });
    await deleteMcpOAuthState(state);
    settingsUrl.searchParams.set("mcpAuth", "complete");
  } catch (callbackError) {
    const cause =
      callbackError instanceof Error && callbackError.cause instanceof Error
        ? callbackError.cause.message
        : undefined;
    console.error("MCP OAuth callback failed:", {
      name: callbackError instanceof Error ? callbackError.name : "unknown",
      message:
        callbackError instanceof Error ? callbackError.message : callbackError,
      cause,
      hasClientId: Boolean(record.clientId),
      hasClientSecret: Boolean(record.clientSecret),
      hasCodeVerifier: Boolean(record.codeVerifier),
      redirectUrl: callbackRedirectUrl,
    });
    settingsUrl.searchParams.set("mcpAuth", "error");
    settingsUrl.searchParams.set("mcpError", "Unable to sign in to this MCP");
  }

  return settingsUrl;
};

export const disconnectMcpOAuth = async (userId: string, serverId: string) => {
  const server = await getMcpServerDoc(userId, serverId);
  if (!server) throw new Error("MCP server not found");

  const existing = parseMcpOAuthRecord(server.oauth);
  await saveMcpOAuthRecord(userId, serverId, {
    status: existing?.clientId ? "required" : "none",
    clientId: existing?.clientId,
    clientSecret: existing?.clientSecret,
    clientIdIssuedAt: existing?.clientIdIssuedAt,
    clientSecretExpiresAt: existing?.clientSecretExpiresAt,
    scope: existing?.scope,
  });
};

export const markMcpOAuthRequired = async (
  userId: string,
  serverId: string,
  existing?: McpOAuthRecord,
) => {
  await saveMcpOAuthRecord(userId, serverId, {
    ...existing,
    status: "required",
    accessToken: undefined,
    refreshToken: undefined,
    tokenType: undefined,
    expiresAt: undefined,
  });
};

export const createMcpOAuthProvider = ({
  userId,
  serverId,
  redirectUrl,
  record,
  mode,
}: {
  userId: string;
  serverId: string;
  redirectUrl: string;
  record: McpOAuthRecord;
  mode: "interactive" | "tokens-only";
}): OAuthClientProvider & { authorizationUrl?: URL } => {
  let current: McpOAuthRecord = {
    ...record,
    redirectUrl: record.redirectUrl || redirectUrl,
  };

  const persist = async (next: McpOAuthRecord) => {
    current = next;
    await saveMcpOAuthRecord(userId, serverId, next);
    const state = next.state;
    if (state) {
      await saveMcpOAuthState({
        state,
        userId,
        serverId,
        oauth: next,
      });
    }
  };

  const provider: OAuthClientProvider & { authorizationUrl?: URL } = {
    get redirectUrl() {
      return current.redirectUrl || redirectUrl;
    },
    get clientMetadata() {
      const callback = current.redirectUrl || redirectUrl;
      const grantTypes =
        current.grantTypes && current.grantTypes.length > 0
          ? current.grantTypes
          : ["authorization_code", "refresh_token"];

      return {
        redirect_uris: getMcpOAuthRedirectUris(callback),
        client_name: "Sakhi",
        grant_types: grantTypes,
        response_types: ["code"],
        token_endpoint_auth_method:
          current.tokenEndpointAuthMethod ?? "client_secret_post",
        ...(current.scope ? { scope: current.scope } : {}),
      };
    },
    clientInformation: async () => {
      if (!current.clientId) return undefined;
      return {
        client_id: current.clientId,
        ...(current.clientSecret ? { client_secret: current.clientSecret } : {}),
        ...(typeof current.clientIdIssuedAt === "number"
          ? { client_id_issued_at: current.clientIdIssuedAt }
          : {}),
        ...(typeof current.clientSecretExpiresAt === "number"
          ? { client_secret_expires_at: current.clientSecretExpiresAt }
          : {}),
      };
    },
    addClientAuthentication: (headers, params) => {
      applyMcpClientAuthentication({
        method: current.tokenEndpointAuthMethod ?? "client_secret_post",
        headers,
        params,
        clientId: current.clientId,
        clientSecret: current.clientSecret,
      });
    },
    saveClientInformation: async (info) => {
      const registeredRedirectUris =
        "redirect_uris" in info && Array.isArray(info.redirect_uris)
          ? info.redirect_uris.filter(
              (value): value is string => typeof value === "string",
            )
          : [];
      const expectedRedirect = current.redirectUrl || redirectUrl;
      if (
        registeredRedirectUris.length > 0 &&
        !registeredRedirectUris.includes(expectedRedirect)
      ) {
        console.error("MCP OAuth DCR did not keep Sakhi callback URL", {
          expectedRedirect,
          registeredRedirectUris,
        });
      }

      await persist({
        ...current,
        clientId: info.client_id,
        clientSecret: info.client_secret,
        clientIdIssuedAt: info.client_id_issued_at,
        clientSecretExpiresAt: info.client_secret_expires_at,
      });
    },
    tokens: async () => oauthTokensFromRecord(current),
    saveTokens: async (tokens) => {
      await persist({
        ...current,
        status: "connected",
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token ?? current.refreshToken,
        tokenType: tokens.token_type,
        scope: tokens.scope ?? current.scope,
        expiresAt:
          typeof tokens.expires_in === "number"
            ? new Date(Date.now() + tokens.expires_in * 1000).toISOString()
            : current.expiresAt,
        codeVerifier: undefined,
        state: undefined,
      });
    },
    redirectToAuthorization: async (authorizationUrl) => {
      if (mode !== "interactive") {
        throw new UnauthorizedError("MCP OAuth sign-in is required");
      }
      provider.authorizationUrl = authorizationUrl;
    },
    saveCodeVerifier: async (codeVerifier) => {
      await persist({
        ...current,
        codeVerifier,
        status: current.status === "connected" ? current.status : "pending",
      });
    },
    codeVerifier: async () => {
      if (!current.codeVerifier) {
        throw new Error("Missing MCP OAuth code verifier");
      }
      return current.codeVerifier;
    },
    state: async () => {
      const state = current.state ?? uuid();
      await persist({
        ...current,
        state,
        status: current.status === "connected" ? current.status : "pending",
      });
      return state;
    },
    saveState: async (state) => {
      await persist({ ...current, state });
    },
    storedState: async () => current.state,
    invalidateCredentials: async (scope) => {
      if (scope === "all" || scope === "tokens") {
        await persist({
          ...current,
          status: "required",
          accessToken: undefined,
          refreshToken: undefined,
          tokenType: undefined,
          expiresAt: undefined,
        });
        return;
      }
      if (scope === "client") {
        await persist({
          ...current,
          status: "required",
          clientId: undefined,
          clientSecret: undefined,
          clientIdIssuedAt: undefined,
          clientSecretExpiresAt: undefined,
        });
        return;
      }
      await persist({ ...current, codeVerifier: undefined });
    },
  };

  return provider;
};

export const createTokensOnlyMcpOAuthProvider = ({
  userId,
  serverId,
  record,
}: {
  userId: string;
  serverId: string;
  record: McpOAuthRecord;
}) =>
  createMcpOAuthProvider({
    userId,
    serverId,
    redirectUrl: TOKENS_ONLY_REDIRECT_URL,
    record,
    mode: "tokens-only",
  });

export const saveMcpOAuthRecord = async (
  userId: string,
  serverId: string,
  record: McpOAuthRecord,
) => {
  await getDb()
    .collection("users")
    .doc(userId)
    .collection("mcpServers")
    .doc(serverId)
    .update({
      oauth: stripUndefined(record),
      updatedAt: new Date().toISOString(),
    });
  invalidateUserMcpServersCache(userId);
};

const getMcpServerDoc = async (
  userId: string,
  serverId: string,
): Promise<StoredMcpServerDoc | undefined> => {
  const snap = await getDb()
    .collection("users")
    .doc(userId)
    .collection("mcpServers")
    .doc(serverId)
    .get();

  if (!snap.exists) return undefined;

  const data = snap.data() ?? {};
  const url = typeof data.url === "string" ? data.url : undefined;
  if (!url) return undefined;

  return {
    id: typeof data.id === "string" ? data.id : snap.id,
    name: typeof data.name === "string" ? data.name : undefined,
    url,
    transport: data.transport === "sse" ? "sse" : "http",
    headers: isRecord(data.headers)
      ? Object.fromEntries(
          Object.entries(data.headers).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        )
      : undefined,
    oauth: parseMcpOAuthRecord(data.oauth),
  };
};

const saveMcpOAuthState = async ({
  state,
  userId,
  serverId,
  oauth,
}: {
  state: string;
  userId: string;
  serverId: string;
  oauth: McpOAuthRecord;
}) => {
  await getDb()
    .collection(OAUTH_STATES_COLLECTION)
    .doc(state)
    .set(
      stripUndefined({
        userId,
        serverId,
        oauth: stripUndefined(oauth),
        clientId: oauth.clientId,
        clientSecret: oauth.clientSecret,
        codeVerifier: oauth.codeVerifier,
        redirectUrl: oauth.redirectUrl,
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + STATE_TTL_MS).toISOString(),
      }),
    );
};

const loadMcpOAuthState = async (state: string) => {
  const snap = await getDb().collection(OAUTH_STATES_COLLECTION).doc(state).get();
  if (!snap.exists) return undefined;

  const data = snap.data() as McpOAuthState & {
    clientId?: string;
    clientSecret?: string;
    codeVerifier?: string;
    redirectUrl?: string;
  };
  if (new Date(data.expiresAt).getTime() < Date.now()) {
    await deleteMcpOAuthState(state);
    return undefined;
  }

  const oauth = parseMcpOAuthRecord(
    mergeOAuthRecords(
      data.oauth,
      stripUndefined({
        status: data.oauth?.status ?? "pending",
        clientId: data.clientId,
        clientSecret: data.clientSecret,
        codeVerifier: data.codeVerifier,
        redirectUrl: data.redirectUrl,
      }),
    ),
  );

  return {
    ...data,
    oauth,
  };
};

const deleteMcpOAuthState = async (state: string) => {
  await getDb()
    .collection(OAUTH_STATES_COLLECTION)
    .doc(state)
    .delete()
    .catch((error) => {
      console.error("Failed to delete MCP OAuth state:", error);
    });
};

const fetchProtectedResourceMetadata = async (
  serverUrl: string,
  resourceMetadataUrl?: string,
) => {
  const urls = [
    resourceMetadataUrl,
    ...buildWellKnownResourceUrls(serverUrl),
  ].filter((value): value is string => Boolean(value));

  for (const url of urls) {
    try {
      const response = await fetchFollowingSameOriginRedirects(url, {
        headers: { Accept: "application/json" },
      });
      if (!response.ok) continue;
      const parsed: unknown = await response.json();
      if (isRecord(parsed)) return parsed;
    } catch {
      continue;
    }
  }

  return undefined;
};

export const getAuthorizationServerMetadataUrls = (
  authorizationServerUrl: string,
) => {
  try {
    const url = new URL(authorizationServerUrl);
    const pathname = url.pathname.replace(/\/$/, "");
    return [
      ...(pathname
        ? [
            `${url.origin}/.well-known/oauth-authorization-server${pathname}`,
            `${url.origin}/.well-known/openid-configuration${pathname}`,
            `${url.origin}${pathname}/.well-known/openid-configuration`,
          ]
        : []),
      `${url.origin}/.well-known/oauth-authorization-server`,
      `${url.origin}/.well-known/openid-configuration`,
    ];
  } catch {
    return [];
  }
};

const fetchAuthorizationServerMetadata = async (authorizationServerUrl: string) => {
  const urls = getAuthorizationServerMetadataUrls(authorizationServerUrl);

  for (const url of urls) {
    try {
      const response = await fetchFollowingSameOriginRedirects(url, {
        headers: { Accept: "application/json" },
      });
      if (!response.ok) continue;
      const parsed: unknown = await response.json();
      if (isRecord(parsed)) return parsed;
    } catch {
      continue;
    }
  }

  return undefined;
};

const buildWellKnownResourceUrls = (serverUrl: string) => {
  try {
    const url = new URL(serverUrl);
    const pathname = url.pathname.replace(/\/$/, "");
    return [
      `${url.origin}/.well-known/oauth-protected-resource${pathname}`,
      `${url.origin}/.well-known/oauth-protected-resource`,
    ];
  } catch {
    return [];
  }
};
