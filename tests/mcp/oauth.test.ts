import { describe, expect, it } from "vitest";
import {
  deriveMcpAuthStatus,
  parseMcpOAuthRecord,
  parseWwwAuthenticateResourceMetadata,
  sanitizeMcpServerForClient,
} from "@/lib/types/mcp-server";
import { oauthTokensFromRecord, selectMcpOAuthClientAuth, getMcpOAuthRedirectUris, getPublicRequestBaseUrl, oauthRequirementFromUnauthorizedResponse, getAuthorizationServerMetadataUrls } from "@/lib/mcp-oauth";
import { resolveMcpRedirect } from "@/lib/mcp-http";

describe("MCP OAuth helpers", () => {
  it("reads the protected resource URL from WWW-Authenticate", () => {
    const header =
      'Bearer error="invalid_token", error_description="Authentication required", resource_metadata="https://mcp.indmoney.com/.well-known/oauth-protected-resource/mcp"';

    expect(parseWwwAuthenticateResourceMetadata(header)).toBe(
      "https://mcp.indmoney.com/.well-known/oauth-protected-resource/mcp",
    );
  });

  it("keeps client credentials when status is missing", () => {
    expect(
      parseMcpOAuthRecord({
        clientId: "client-123",
        clientSecret: "secret",
        codeVerifier: "verifier",
      }),
    ).toEqual({
      status: "pending",
      clientId: "client-123",
      clientSecret: "secret",
      codeVerifier: "verifier",
    });
  });

  it("treats a connected record without a token as sign-in required", () => {
    expect(
      deriveMcpAuthStatus({
        status: "connected",
      }),
    ).toBe("required");
    expect(
      deriveMcpAuthStatus({
        status: "connected",
        accessToken: "token",
      }),
    ).toBe("connected");
  });

  it("strips OAuth secrets from the client payload", () => {
    const publicServer = sanitizeMcpServerForClient("indmoney", {
      name: "INDmoney",
      url: "https://mcp.indmoney.com/mcp",
      transport: "http",
      enabled: true,
      oauth: {
        status: "connected",
        accessToken: "secret-token",
        refreshToken: "secret-refresh",
        clientSecret: "secret-client",
      },
    });

    expect(publicServer.authStatus).toBe("connected");
    expect(publicServer).not.toHaveProperty("oauth");
    expect(JSON.stringify(publicServer)).not.toContain("secret-token");
    expect(JSON.stringify(publicServer)).not.toContain("secret-refresh");
    expect(JSON.stringify(publicServer)).not.toContain("secret-client");
  });

  it("converts stored OAuth records into SDK tokens", () => {
    expect(
      oauthTokensFromRecord(
        parseMcpOAuthRecord({
          status: "connected",
          accessToken: "access",
          refreshToken: "refresh",
          tokenType: "Bearer",
          scope: "portfolio:read",
        }),
      ),
    ).toEqual({
      access_token: "access",
      token_type: "Bearer",
      refresh_token: "refresh",
      scope: "portfolio:read",
    });
  });

  it("prefers client_secret_post when both methods are advertised", () => {
    expect(
      selectMcpOAuthClientAuth({
        token_endpoint_auth_methods_supported: [
          "client_secret_post",
          "client_secret_basic",
        ],
        grant_types_supported: ["authorization_code", "refresh_token"],
      }),
    ).toEqual({
      tokenEndpointAuthMethod: "client_secret_post",
      grantTypes: ["authorization_code", "refresh_token"],
    });
  });

  it("uses client_secret_basic when that is the only advertised method", () => {
    expect(
      selectMcpOAuthClientAuth({
        token_endpoint_auth_methods_supported: ["client_secret_basic"],
        grant_types_supported: ["authorization_code"],
      }),
    ).toEqual({
      tokenEndpointAuthMethod: "client_secret_basic",
      grantTypes: ["authorization_code"],
    });
  });

  it("uses the request host so trysakhi and the tunnel stay distinct", () => {
    expect(
      getPublicRequestBaseUrl(
        new Request("https://internal/oauth", {
          headers: {
            "x-forwarded-host": "trysakhi.com",
            "x-forwarded-proto": "https",
          },
        }),
      ),
    ).toBe("https://trysakhi.com");
    expect(
      getPublicRequestBaseUrl(
        new Request("https://internal/oauth", {
          headers: {
            "x-forwarded-host": "tunnel.reelads.pro",
            "x-forwarded-proto": "https",
          },
        }),
      ),
    ).toBe("https://tunnel.reelads.pro");
  });

  it("registers callbacks for every configured public origin", () => {
    const previousOrigins = process.env.MCP_OAUTH_PUBLIC_ORIGINS;
    const previousBaseUrl = process.env.NEXT_PUBLIC_BASE_URL;
    const previousAppUrl = process.env.APP_URL;

    process.env.NEXT_PUBLIC_BASE_URL = "https://trysakhi.com";
    process.env.APP_URL = "https://tunnel.reelads.pro/";
    delete process.env.MCP_OAUTH_PUBLIC_ORIGINS;

    try {
      const uris = getMcpOAuthRedirectUris("https://trysakhi.com/oauth/callback");
      expect(uris).toContain("https://trysakhi.com/oauth/callback");
      expect(uris).toContain("https://tunnel.reelads.pro/oauth/callback");
      expect(uris).toContain(
        "https://trysakhi.com/api/mcp-servers/oauth/callback",
      );
      expect(uris).toContain(
        "https://tunnel.reelads.pro/api/mcp-servers/oauth/callback",
      );
    } finally {
      if (previousOrigins === undefined) {
        delete process.env.MCP_OAUTH_PUBLIC_ORIGINS;
      } else {
        process.env.MCP_OAUTH_PUBLIC_ORIGINS = previousOrigins;
      }
      if (previousBaseUrl === undefined) {
        delete process.env.NEXT_PUBLIC_BASE_URL;
      } else {
        process.env.NEXT_PUBLIC_BASE_URL = previousBaseUrl;
      }
      if (previousAppUrl === undefined) {
        delete process.env.APP_URL;
      } else {
        process.env.APP_URL = previousAppUrl;
      }
    }
  });

  it("follows same-origin redirects and rejects cross-origin ones", () => {
    expect(
      resolveMcpRedirect("https://mcp.groww.in/mcp", "/mcp/"),
    ).toEqual({
      url: "https://mcp.groww.in/mcp/",
      sameOrigin: true,
    });
    expect(
      resolveMcpRedirect(
        "https://mcp.example.com/mcp",
        "https://evil.example/steal",
      ).sameOrigin,
    ).toBe(false);
  });

  it("treats a 401 without protected-resource metadata as OAuth required", () => {
    expect(
      oauthRequirementFromUnauthorizedResponse("https://mcp.example.com/sse"),
    ).toEqual({
      required: true,
      scope: undefined,
      authorizationServerUrl: "https://mcp.example.com/sse",
    });
  });

  it("discovers OIDC metadata URLs alongside OAuth AS metadata", () => {
    expect(
      getAuthorizationServerMetadataUrls("https://api.example.com/tenant"),
    ).toEqual([
      "https://api.example.com/.well-known/oauth-authorization-server/tenant",
      "https://api.example.com/.well-known/openid-configuration/tenant",
      "https://api.example.com/tenant/.well-known/openid-configuration",
      "https://api.example.com/.well-known/oauth-authorization-server",
      "https://api.example.com/.well-known/openid-configuration",
    ]);
  });

  it("parses grant types from either a string or an array", () => {
    expect(
      parseMcpOAuthRecord({
        status: "required",
        grantTypes: "authorization_code refresh_token",
      })?.grantTypes,
    ).toEqual(["authorization_code", "refresh_token"]);
    expect(
      parseMcpOAuthRecord({
        status: "required",
        grantTypes: ["authorization_code"],
      })?.grantTypes,
    ).toEqual(["authorization_code"]);
  });
});
