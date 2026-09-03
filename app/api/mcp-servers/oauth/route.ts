import { verifyFirebaseIdToken } from "@/lib/firebase-auth-server";
import {
  disconnectMcpOAuth,
  getMcpOAuthCallbackUrl,
  getPublicRequestBaseUrl,
  startMcpOAuth,
} from "@/lib/mcp-oauth";
import {
  mcpOAuthDisconnectSchema,
  mcpOAuthStartSchema,
} from "@/app/api/mcp-servers/oauth/schema";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const parsed = mcpOAuthStartSchema.safeParse(await request.json());
    if (!parsed.success) {
      return Response.json({ error: "Invalid MCP sign-in request" }, { status: 400 });
    }

    const userId = await verifyFirebaseIdToken(parsed.data.authToken);
    if (!userId) {
      return Response.json({ error: "Sign in is required" }, { status: 401 });
    }

    const baseUrl = getPublicRequestBaseUrl(request);
    const result = await startMcpOAuth({
      userId,
      serverId: parsed.data.serverId,
      redirectUrl: getMcpOAuthCallbackUrl(baseUrl),
    });

    return Response.json(result);
  } catch (error) {
    console.error("MCP OAuth start failed:", error);
    const message =
      error instanceof Error ? error.message : "Unable to start MCP sign-in";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const parsed = mcpOAuthDisconnectSchema.safeParse(await request.json());
    if (!parsed.success) {
      return Response.json({ error: "Invalid MCP sign-out request" }, { status: 400 });
    }

    const userId = await verifyFirebaseIdToken(parsed.data.authToken);
    if (!userId) {
      return Response.json({ error: "Sign in is required" }, { status: 401 });
    }

    await disconnectMcpOAuth(userId, parsed.data.serverId);
    return Response.json({ success: true, authStatus: "required" });
  } catch (error) {
    console.error("MCP OAuth disconnect failed:", error);
    const message =
      error instanceof Error ? error.message : "Unable to sign out of MCP";
    return Response.json({ error: message }, { status: 500 });
  }
}
