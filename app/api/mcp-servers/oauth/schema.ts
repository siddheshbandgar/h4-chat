import { z } from "zod";

export const mcpOAuthServerRequestSchema = z.object({
  authToken: z.string().min(1),
  serverId: z.string().trim().min(1).max(100),
});

export const mcpOAuthStartSchema = mcpOAuthServerRequestSchema;
export const mcpOAuthDisconnectSchema = mcpOAuthServerRequestSchema;
