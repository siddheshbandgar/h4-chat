import { tool, type ToolSet } from "ai";
import { z } from "zod";
import bookingBrowserService from "@/lib/booking-browser-service";

const serviceSchema = z.enum(["uber", "ola", "rapido", "blinkit", "zepto", "instamart"]);
const phaseSchema = z.enum(["prepare", "enter_otp", "enter_password", "complete", "status"]);

export const isBookingBetaEnabled = ({ userId, email }: { userId: string; email?: string }) => {
  if (process.env.BOOKING_ENABLED !== "true" || !process.env.COMPOSIO_API_KEY) return false;
  const ids = new Set((process.env.BOOKING_BETA_USER_IDS ?? "").split(",").map((value) => value.trim()).filter(Boolean));
  const emails = new Set((process.env.BOOKING_BETA_EMAILS ?? "").split(",").map((value) => value.trim().toLowerCase()).filter(Boolean));
  return ids.has(userId) || Boolean(email && emails.has(email.toLowerCase()));
};

export const createBookingTools = ({ userId, email }: { userId?: string; email?: string }): ToolSet => {
  if (!userId || !isBookingBetaEnabled({ userId, email })) return {};
  return {
    run_browser_task: tool({
      description: "Run or continue an Uber, Ola, Rapido, Blinkit, Zepto, or Instamart task in the user's persistent Composio browser. Use prepare for a fare/cart screenshot, enter_otp or enter_password only when required, complete only after explicit confirmation, and status to capture an active booking update.",
      inputSchema: z.object({
        service: serviceSchema,
        task: z.string().trim().min(10).max(3_000),
        phase: phaseSchema.default("prepare"),
        otp: z.string().regex(/^\d{4,8}$/).optional(),
        password: z.string().min(1).max(256).optional(),
      }).superRefine((value, context) => {
        if (value.phase === "enter_otp" && !value.otp) context.addIssue({ code: "custom", message: "OTP is required." });
        if (value.phase === "enter_password" && !value.password) context.addIssue({ code: "custom", message: "Password is required." });
      }),
      execute: async ({ service, task, phase, otp, password }) => bookingBrowserService.runTask({ userId, service, task, phase, otp, password }),
    }),
    watch_browser_task: tool({
      description: "Wait for the active Composio browser task and return its checkpoint screenshots and result. Call after run_browser_task. If stillRunning is true, call once more.",
      inputSchema: z.object({ taskId: z.string().min(1).max(256).optional() }),
      execute: async ({ taskId }) => bookingBrowserService.watchTask({ userId, taskId }),
    }),
    find_login_code: tool({
      description: "Look in the user's connected Gmail for a recent login OTP from the selected booking service. Use only after the service says it sent a code.",
      inputSchema: z.object({ service: serviceSchema.optional() }),
      execute: async ({ service }) => bookingBrowserService.findLoginCode({ userId, service }),
    }),
    stop_browser_task: tool({
      description: "Stop the current Composio browser automation. This does not cancel a ride or order already accepted by the merchant.",
      inputSchema: z.object({ taskId: z.string().min(1).max(256).optional() }),
      execute: async ({ taskId }) => bookingBrowserService.stopTask({ userId, taskId }),
    }),
  };
};
