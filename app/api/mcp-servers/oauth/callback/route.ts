import {
  finishMcpOAuth,
  getPublicRequestBaseUrl,
} from "@/lib/mcp-oauth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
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
}
