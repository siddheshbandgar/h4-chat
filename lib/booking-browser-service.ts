import { createComposioSession } from "@/lib/composio";
import {
  buildGmailOtpQuery,
  detectWaitingForOtp,
  detectWaitingForPassword,
  extractBookingEvidence,
  extractIndianPhone,
  extractLoginCode,
  getBookingServiceLabel,
  getBookingStartUrl,
  type BookingEvidence,
  type BookingPhase,
  type BookingService,
} from "@/lib/booking-evidence";
import browserSessionService from "@/lib/services/browser-session-service";

const CREATE_TASK_TOOL = "BROWSER_TOOL_CREATE_TASK";
const WATCH_TASK_TOOL = "BROWSER_TOOL_WATCH_TASK";
const STOP_TASK_TOOL = "BROWSER_TOOL_STOP_TASK";
const FETCH_EMAILS_TOOL = "GMAIL_FETCH_EMAILS";
const WATCH_POLL_MS = 3_000;
const WATCH_TIMEOUT_MS = 120_000;
const OTP_POLL_ATTEMPTS = 12;
const OTP_POLL_MS = 5_000;

type ExecuteResult = { data?: unknown; error?: unknown };

const buildTaskPrompt = ({
  task,
  phase,
  otp,
  password,
  service,
  phone,
}: {
  task: string;
  phase: BookingPhase;
  otp?: string;
  password?: string;
  service?: BookingService;
  phone?: string;
}) => {
  const label = getBookingServiceLabel(service);
  const shared = [
    `Operate ${label} in the existing cloud-browser session.`,
    "Use the website and dismiss ordinary cookie or location popups.",
    "Preserve every detail the user specified. When a grocery brand, pack size, or quantity is unspecified, choose one common mainstream option in a standard household size and show that choice in the final cart instead of asking first.",
    "When several close product matches exist, prefer an in-stock, well-rated everyday option at a moderate price. Do not add premium, bulk, promotional, sponsored, age-restricted, or unrelated products by default.",
    "For rides, use the user's saved/current pickup when available and show all ride categories and prices before asking them to choose. Never guess between materially different destination addresses.",
    "If the user changes an item, quantity, address, or ride choice after seeing the result, update it and return a fresh final screenshot.",
    "Never reset or recover an account password.",
    "Do not place an order, request a ride, or pay unless this is the complete phase.",
    phone
      ? `Use this Indian mobile number for login when needed: ${phone}.`
      : "Use the account already signed in. If login needs a mobile number that is not available, stop with WAITING_FOR_PHONE.",
  ];

  const phaseInstructions: Record<BookingPhase, string[]> = {
    prepare: [
      "Complete the requested setup immediately. Ask no preference questions inside the website when a reasonable default can be selected and reviewed later.",
      "For a ride: enter the exact pickup and destination, wait for every available cab category and live fare to load, and keep the fare comparison visible.",
      "For groceries: search for every requested item, add the requested quantities or one unit when quantity is unspecified, choose sensible brand and pack-size defaults when unspecified, open the cart, verify all requested items are visible, and keep the complete cart visible.",
      "If login is required, request the OTP and stop immediately with WAITING_FOR_OTP. If the only valid login path requires a password, stop with WAITING_FOR_PASSWORD.",
      "When the fare comparison or verified cart is visible, capture a screenshot and finish with READY_FOR_CONFIRMATION. Return an itemized text summary and total if visible.",
    ],
    enter_otp: [
      `Enter this exact OTP: ${otp ?? ""}.`,
      "Continue the original task until the full fare comparison or verified cart is visible, capture a screenshot, and finish with READY_FOR_CONFIRMATION.",
    ],
    enter_password: [
      `Enter this password only in the site's password field: ${password ?? ""}.`,
      "Continue the original task until the full fare comparison or verified cart is visible, capture a screenshot, and finish with READY_FOR_CONFIRMATION.",
    ],
    complete: [
      "The user explicitly confirmed the currently visible fare or cart. Re-check that the route/items and total still match, then perform the final booking or order action.",
      "Never enter or invent a UPI PIN, card OTP, CVV, or bank authentication value.",
      "For a ride: wait for the confirmed trip screen and, when available, the trip OTP, vehicle model/name, registration number, driver name, and pickup status. Capture the clearest confirmation screenshot and return those details.",
      "For groceries: wait for the order-confirmation screen, capture it, and return the order number, total, and ETA if visible.",
      "Finish with BOOKING_COMPLETED only after the merchant confirms the ride or order. Otherwise finish with BOOKING_NOT_CONFIRMED and explain the exact blocking screen.",
    ],
    status: [
      "Open the current active ride or grocery order, refresh once if necessary, capture the latest status screenshot, and return the visible driver, vehicle, trip OTP, ETA, or delivery details. Do not make changes. Finish with STATUS_CAPTURED.",
    ],
  };

  return [...shared, ...phaseInstructions[phase], `User request: ${task}`].join(
    " ",
  );
};

class BookingBrowserService {
  async runTask({
    userId,
    task,
    phase = "prepare",
    service,
    startUrl,
    otp,
    password,
  }: {
    userId: string;
    task: string;
    phase?: BookingPhase;
    service?: BookingService;
    startUrl?: string;
    otp?: string;
    password?: string;
  }) {
    const stored = await browserSessionService.getSession(userId);
    if (stored.taskId) {
      await this.stopTask({ userId, taskId: stored.taskId }).catch(
        () => undefined,
      );
    }

    const phone = extractIndianPhone(task) ?? stored.bookingPhone;
    if (phone && phone !== stored.bookingPhone) {
      await browserSessionService.saveSession(userId, { bookingPhone: phone });
    }

    const arguments_: Record<string, unknown> = {
      task: buildTaskPrompt({ task, phase, otp, password, service, phone }),
      startUrl: startUrl ?? getBookingStartUrl(service),
      ...(stored.sessionId ? { sessionId: stored.sessionId } : {}),
    };

    let created = await this.execute(userId, CREATE_TASK_TOOL, arguments_);
    if (created.error && arguments_.sessionId) {
      delete arguments_.sessionId;
      created = await this.execute(userId, CREATE_TASK_TOOL, arguments_);
    }

    const evidence = extractBookingEvidence(created);
    if (created.error && !evidence.taskId) {
      return {
        ok: false,
        phase,
        service,
        provider: "browser_tool" as const,
        error: stringifyError(created.error),
        message: "Could not start the Composio browser task.",
      };
    }

    if (evidence.sessionId || evidence.taskId) {
      await browserSessionService.saveSession(userId, {
        sessionId: evidence.sessionId ?? stored.sessionId,
        ...(evidence.taskId ? { taskId: evidence.taskId } : {}),
      });
    }

    return {
      ok: !created.error,
      phase,
      service,
      provider: "browser_tool" as const,
      taskId: evidence.taskId,
      status: evidence.status ?? "started",
      message: "Browser task started. Watch it to receive the next screenshot checkpoint.",
    };
  }

  async watchTask({ userId, taskId }: { userId: string; taskId?: string }) {
    const stored = await browserSessionService.getSession(userId);
    const resolvedTaskId = taskId ?? stored.taskId;
    if (!resolvedTaskId) {
      return { ok: false, error: "no_active_task", message: "No browser task is running." };
    }

    const startedAt = Date.now();
    let currentStep = 0;
    let latest = extractBookingEvidence({ taskId: resolvedTaskId });
    const screenshots = new Map<string, { url: string; alt: string }>();

    while (Date.now() - startedAt < WATCH_TIMEOUT_MS) {
      const watched = await this.execute(userId, WATCH_TASK_TOOL, {
        taskId: resolvedTaskId,
        lastStepSeen: currentStep,
      });
      const evidence = extractBookingEvidence(watched);
      latest = mergeEvidence(latest, evidence);
      for (const screenshot of evidence.screenshots) screenshots.set(screenshot.url, screenshot);
      currentStep = Math.max(currentStep, evidence.currentStep ?? currentStep);

      if (watched.error) {
        return {
          ok: false,
          provider: "browser_tool" as const,
          taskId: resolvedTaskId,
          error: stringifyError(watched.error),
          screenshots: [...screenshots.values()].slice(-4),
        };
      }

      if (normalizeWatchStatus(evidence.status) !== "started") break;
      await sleep(WATCH_POLL_MS);
    }

    const status = normalizeWatchStatus(latest.status);
    const summary = latest.summary ?? latest.currentGoal;
    const waitingForOtp = latest.waitingForOtp || detectWaitingForOtp(summary);
    const waitingForPassword =
      latest.waitingForPassword || detectWaitingForPassword(summary);
    if (status !== "started") {
      await browserSessionService.saveSession(userId, {
        sessionId: latest.sessionId ?? stored.sessionId,
        taskId: null,
      });
    }

    return {
      ok: !["failed", "stopped"].includes(status),
      provider: "browser_tool" as const,
      taskId: resolvedTaskId,
      status,
      screenshots: [...screenshots.values()].slice(-3),
      summary,
      waitingForOtp,
      waitingForPassword,
      quoteReady: latest.quoteReady,
      stillRunning: status === "started",
      next: waitingForOtp
        ? "Call find_login_code. If no code is found, ask the user for it. Then continue with phase enter_otp."
        : waitingForPassword
          ? "Ask the user for the password, then continue with phase enter_password."
          : status === "started"
            ? "The task is still running. Call watch_browser_task once more."
            : "Show the returned screenshot and summary. Wait for explicit user confirmation before phase complete.",
    };
  }

  async stopTask({ userId, taskId }: { userId: string; taskId?: string }) {
    const stored = await browserSessionService.getSession(userId);
    const resolvedTaskId = taskId ?? stored.taskId;
    if (!resolvedTaskId) return { ok: true, message: "No browser task to stop." };
    const stopped = await this.execute(userId, STOP_TASK_TOOL, { taskId: resolvedTaskId });
    await browserSessionService.saveSession(userId, {
      sessionId: stored.sessionId,
      taskId: null,
    });
    return {
      ok: !stopped.error,
      taskId: resolvedTaskId,
      error: stringifyError(stopped.error),
    };
  }

  async findLoginCode({ userId, service }: { userId: string; service?: BookingService }) {
    for (let attempt = 0; attempt < OTP_POLL_ATTEMPTS; attempt += 1) {
      const fetched = await this.execute(userId, FETCH_EMAILS_TOOL, {
        query: buildGmailOtpQuery(service),
        max_results: 8,
        verbose: true,
        include_payload: true,
      });
      if (isAuthError(fetched.error)) {
        return { found: false, askUser: true, message: "Gmail is not connected. Ask the user for the OTP." };
      }
      const code = extractLoginCode(collectText(fetched.data));
      if (code) {
        return { found: true, code, service, message: "Continue the browser task with phase enter_otp." };
      }
      if (attempt < OTP_POLL_ATTEMPTS - 1) await sleep(OTP_POLL_MS);
    }
    return { found: false, askUser: true, message: "No recent OTP was found in Gmail. Ask the user for it." };
  }

  private async execute(userId: string, toolSlug: string, arguments_: Record<string, unknown>): Promise<ExecuteResult> {
    try {
      const session = await createComposioSession(userId);
      return (await session.execute(
        toolSlug,
        Object.fromEntries(Object.entries(arguments_).filter(([, value]) => value !== undefined)),
      )) as ExecuteResult;
    } catch (error) {
      return { error };
    }
  }
}

const mergeEvidence = (previous: BookingEvidence, next: BookingEvidence): BookingEvidence => ({
  ...previous,
  ...Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined)),
  screenshots: [...previous.screenshots, ...next.screenshots],
  waitingForOtp: previous.waitingForOtp || next.waitingForOtp,
  waitingForPassword: previous.waitingForPassword || next.waitingForPassword,
  usedForgotPassword: previous.usedForgotPassword || next.usedForgotPassword,
  quoteReady: previous.quoteReady || next.quoteReady,
});

const collectText = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(collectText).join("\n");
  if (!value || typeof value !== "object") return "";
  return Object.values(value as Record<string, unknown>).map(collectText).join("\n");
};

const stringifyError = (error: unknown) =>
  typeof error === "string"
    ? error
    : error instanceof Error
      ? error.message
      : error
        ? "Browser tool failed."
        : undefined;

const isAuthError = (error: unknown) =>
  /auth|connect|unauthorized|not connected|forbidden|401|403/i.test(stringifyError(error) ?? "");

const normalizeWatchStatus = (status?: string) => {
  const normalized = status?.toLowerCase() ?? "";
  if (["completed", "complete", "finished", "success", "succeeded"].includes(normalized)) return "finished";
  if (["failed", "error", "timed_out", "timeout"].includes(normalized)) return "failed";
  if (["stopped", "cancelled", "canceled"].includes(normalized)) return "stopped";
  return "started";
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const bookingBrowserService = new BookingBrowserService();
export default bookingBrowserService;
