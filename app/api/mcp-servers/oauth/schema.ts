import { z } from "zod";

export const mcpOAuthStartSchema = z.object({
  authToken: z.string().min(1),
  serverId: z.string().trim().min(1).max(100),
});

export const mcpOAuthDisconnectSchema = z.object({
  authToken: z.string().min(1),
  serverId: z.string().trim().min(1).max(100),
});
