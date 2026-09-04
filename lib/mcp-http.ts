const MAX_MCP_REDIRECTS = 8;

export const resolveMcpRedirect = (currentUrl: string, location: string) => {
  const nextUrl = new URL(location, currentUrl);
  return {
    url: nextUrl.toString(),
    sameOrigin: nextUrl.origin === new URL(currentUrl).origin,
  };
};

export const fetchFollowingSameOriginRedirects = async (
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> => {
  const request = new Request(input, init);
  const initialBody =
    request.method === "GET" || request.method === "HEAD"
      ? undefined
      : await request.clone().arrayBuffer();

  let currentUrl = request.url;
  let method = request.method;
  const headers = new Headers(request.headers);

  for (let attempt = 0; attempt < MAX_MCP_REDIRECTS; attempt++) {
    const response = await fetch(currentUrl, {
      method,
      headers,
      body:
        method === "GET" || method === "HEAD" ? undefined : initialBody,
      redirect: "manual",
      signal: init?.signal,
    });

    if (response.status < 300 || response.status >= 400) {
      return response;
    }

    const location = response.headers.get("location");
    if (!location) return response;

    const redirect = resolveMcpRedirect(currentUrl, location);
    if (!redirect.sameOrigin) {
      return response;
    }

    if (response.status !== 307 && response.status !== 308) {
      method = "GET";
    }

    currentUrl = redirect.url;
  }

  throw new Error("Too many MCP redirects");
};
