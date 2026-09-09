export type BookingService =
  | "uber"
  | "ola"
  | "rapido"
  | "blinkit"
  | "zepto"
  | "instamart";

export type BookingPhase =
  | "prepare"
  | "enter_otp"
  | "enter_password"
  | "complete"
  | "status";

export type BookingCheckpoint = "otp" | "password" | "confirm" | "bot_wall" | "error";

export type BookingScreenshot = {
  url: string;
  alt: string;
};

export type BookingEvidence = {
  taskId?: string;
  sessionId?: string;
  liveUrl?: string;
  status?: string;
  currentUrl?: string;
  currentGoal?: string;
  currentStep?: number;
  summary?: string;
  waitingForOtp: boolean;
  waitingForPassword: boolean;
  usedForgotPassword: boolean;
  quoteReady: boolean;
  screenshots: BookingScreenshot[];
};

const BOOKING_SERVICES: BookingService[] = [
  "uber",
  "ola",
  "rapido",
  "blinkit",
  "zepto",
  "instamart",
];

const SERVICE_ALIASES: Record<BookingService, string[]> = {
  uber: ["uber"],
  ola: ["ola", "olacabs"],
  rapido: ["rapido"],
  blinkit: ["blinkit", "grofers"],
  zepto: ["zepto", "zeptonow"],
  instamart: ["instamart", "swiggy"],
};

const SERVICE_SENDERS: Record<BookingService, string[]> = {
  uber: ["uber.com", "uber"],
  ola: ["olacabs.com", "olamoney.com", "ola"],
  rapido: ["rapido.bike", "rapido"],
  blinkit: ["blinkit.com", "grofers.com", "blinkit"],
  zepto: ["zeptonow.com", "zepto.in", "zepto"],
  instamart: ["swiggy.com", "instamart"],
};

const ID_KEYS = [
  "taskid",
  "task_id",
  "watch_task_id",
  "browsertaskid",
  "browser_task_id",
  "jobid",
  "job_id",
];
const SESSION_KEYS = [
  "sessionid",
  "session_id",
  "browsersessionid",
  "browser_session_id",
];
const LIVE_URL_KEYS = [
  "liveurl",
  "live_url",
  "sessionliveurl",
  "debuggerurl",
  "liveviewurl",
  "live_view_url",
];
const CURRENT_URL_KEYS = ["currenturl", "current_url", "url"];
const GOAL_KEYS = ["currentgoal", "current_goal", "goal"];
const STATUS_KEYS = ["status", "state"];
const STEP_KEYS = ["currentstep", "current_step", "step", "stepnumber"];
const SUMMARY_KEYS = ["output", "summary", "result", "message", "text"];
const SCREENSHOT_KEYS = [
  "screenshot",
  "screenshoturl",
  "screenshot_url",
  "imageurl",
  "image_url",
  "image",
  "src",
];

const OTP_NEARBY =
  /\b(otp|one[-\s]?time|verification|login code|security code|passcode|pin)\b/i;

export const isBookingService = (value: string): value is BookingService =>
  BOOKING_SERVICES.includes(value as BookingService);

export const inferBookingService = (
  value?: string,
): BookingService | undefined => {
  if (!value) {
    return undefined;
  }

  const haystack = value.toLowerCase();
  return BOOKING_SERVICES.find((service) =>
    SERVICE_ALIASES[service].some((alias) => haystack.includes(alias)),
  );
};

export const getBookingServiceLabel = (service?: BookingService) => {
  if (service === "instamart") return "Instamart";
  if (service === "uber") return "Uber";
  if (service === "ola") return "Ola";
  if (service === "rapido") return "Rapido";
  if (service === "blinkit") return "Blinkit";
  if (service === "zepto") return "Zepto";
  return "the browser";
};

export const getBookingStartUrl = (service?: BookingService) => {
  if (service === "uber") return "https://www.uber.com/in/en/ride/";
  if (service === "ola") return "https://www.olacabs.com";
  if (service === "rapido") return "https://www.rapido.bike";
  if (service === "blinkit") return "https://blinkit.com";
  if (service === "zepto") return "https://www.zeptonow.com";
  if (service === "instamart") return "https://www.swiggy.com/instamart";
  return undefined;
};

export const buildGmailOtpQuery = (service?: BookingService) => {
  const senders = service
    ? SERVICE_SENDERS[service]
    : Object.values(SERVICE_SENDERS).flat();
  const fromClause = senders
    .map((sender) => (sender.includes(".") ? `from:${sender}` : sender))
    .join(" OR ");

  return `newer_than:30m (${fromClause}) (OTP OR "verification code" OR "one time" OR "login code" OR "security code")`;
};

export const extractLoginCode = (text?: string) => {
  if (!text) {
    return undefined;
  }

  const matches = [...text.matchAll(/\b(\d{4,6})\b/g)];
  if (matches.length === 0) {
    return undefined;
  }

  const ranked = matches
    .map((match) => {
      const code = match[1];
      const index = match.index ?? 0;
      const window = text.slice(Math.max(0, index - 48), index + code.length + 48);
      const nearKeyword = OTP_NEARBY.test(window);
      const looksLikeYear = /^(19|20)\d{2}$/.test(code);
      return { code, nearKeyword, looksLikeYear };
    })
    .filter((item) => !item.looksLikeYear)
    .sort((left, right) => Number(right.nearKeyword) - Number(left.nearKeyword));

  return ranked[0]?.code;
};

export const detectWaitingForOtp = (text?: string) =>
  Boolean(
    text &&
      /waiting[_ ]for[_ ]otp|otp (screen|field|sent)|enter (the )?otp|verification code/i.test(
        text,
      ),
  );

export const detectWaitingForPassword = (text?: string) =>
  Boolean(
    text &&
      /waiting[_ ]for[_ ]password|password (field|screen|required)|enter (your |the )?password|email and password/i.test(
        text,
      ) &&
      !detectWaitingForOtp(text),
  );

export const detectForgotPassword = (text?: string) =>
  Boolean(
    text &&
      /forgot password|reset password|account recovery|recover (your )?account/i.test(
        text,
      ),
  );

export const detectQuoteReady = (text?: string) =>
  Boolean(
    text &&
      /(READY_FOR_CONFIRMATION|\b(cart|fare|quote|subtotal|to pay|grand total|estimated fare|trip fare)\b)/i.test(
        text,
      ) &&
      !detectWaitingForOtp(text) &&
      !detectWaitingForPassword(text),
  );

export const extractIndianPhone = (text?: string) => {
  if (!text) {
    return undefined;
  }

  const match = text.match(/(?:\+91[\s-]?|0)?([6-9]\d{9})\b/);
  return match?.[1];
};

export const extractBookingEvidence = (value: unknown): BookingEvidence => {
  const nodes = flattenNodes(value);
  const screenshots = dedupeScreenshots(
    nodes.flatMap((node) => collectScreenshots(node)),
  ).slice(-6);

  const taskId = firstString(nodes, ID_KEYS);
  const sessionId = firstString(nodes, SESSION_KEYS);
  const liveUrl = firstHttpUrl(nodes, LIVE_URL_KEYS);
  const currentUrl = firstHttpUrl(nodes, CURRENT_URL_KEYS);
  const currentGoal = firstString(nodes, GOAL_KEYS);
  const status = firstString(nodes, STATUS_KEYS)?.toLowerCase();
  const currentStep = firstNumber(nodes, STEP_KEYS);
  const summary = firstString(nodes, SUMMARY_KEYS);
  const combinedText = [summary, currentGoal, currentUrl]
    .filter(Boolean)
    .join(" ");
  const waitingForOtp =
    nodes.some((node) => detectWaitingForOtp(collectText(node))) ||
    nodes.some((node) => hasTrueFlag(node, ["waitingforotp", "waiting_for_otp"]));
  const waitingForPassword =
    nodes.some((node) => detectWaitingForPassword(collectText(node))) ||
    nodes.some((node) =>
      hasTrueFlag(node, ["waitingforpassword", "waiting_for_password"]),
    );
  const usedForgotPassword = nodes.some((node) =>
    detectForgotPassword(collectText(node)),
  );
  const quoteReady =
    detectQuoteReady(combinedText) ||
    nodes.some((node) => hasTrueFlag(node, ["quoteready", "quote_ready"]));

  return {
    ...(taskId ? { taskId } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(liveUrl ? { liveUrl } : {}),
    ...(status ? { status } : {}),
    ...(currentUrl ? { currentUrl } : {}),
    ...(summary ? { summary: summary.slice(0, 1200) } : {}),
    ...(currentGoal ? { currentGoal } : {}),
    ...(currentStep !== undefined ? { currentStep } : {}),
    waitingForOtp,
    waitingForPassword,
    usedForgotPassword,
    quoteReady,
    screenshots,
  };
};

export const getBookingEvidenceFromToolPart = (part: unknown) => {
  if (!part || typeof part !== "object") {
    return undefined;
  }

  const record = part as Record<string, unknown>;
  const evidence = extractBookingEvidence({
    output: record.output,
    result: record.result,
  });

  if (
    !evidence.liveUrl &&
    evidence.screenshots.length === 0 &&
    !evidence.waitingForOtp &&
    !evidence.waitingForPassword
  ) {
    return undefined;
  }

  return evidence;
};

const flattenNodes = (value: unknown): unknown[] => {
  const nodes: unknown[] = [];
  const visit = (node: unknown, depth: number) => {
    if (node === undefined || node === null || depth > 8) {
      return;
    }

    if (typeof node === "string") {
      const parsed = parseJsonValue(node);
      if (parsed !== undefined) {
        visit(parsed, depth + 1);
        return;
      }
      nodes.push(node);
      return;
    }

    nodes.push(node);

    if (Array.isArray(node)) {
      for (const item of node) {
        visit(item, depth + 1);
      }
      return;
    }

    if (typeof node === "object") {
      const record = node as Record<string, unknown>;
      if ("data" in record) {
        visit(record.data, depth + 1);
      }
      for (const item of Object.values(record)) visit(item, depth + 1);
    }
  };

  visit(value, 0);
  return nodes;
};

const collectScreenshots = (value: unknown): BookingScreenshot[] => {
  if (typeof value === "string") {
    return isHttpUrl(value) && looksLikeImageUrl(value)
      ? [{ url: value, alt: "Browser screenshot" }]
      : [];
  }

  if (Array.isArray(value)) {
    return value.flatMap(collectScreenshots);
  }

  if (!value || typeof value !== "object") {
    return [];
  }

  const record = value as Record<string, unknown>;
  const shots: BookingScreenshot[] = [];

  for (const [key, nested] of Object.entries(record)) {
    const normalizedKey = normalizeKey(key);
    if (
      (SCREENSHOT_KEYS.includes(normalizedKey) ||
        (normalizedKey === "url" &&
          isHttpUrl(nested) &&
          looksLikeImageUrl(nested))) &&
      isHttpUrl(nested)
    ) {
      shots.push({
        url: nested,
        alt:
          (typeof record.alt === "string" && record.alt) ||
          (typeof record.caption === "string" && record.caption) ||
          "Browser screenshot",
      });
    }
  }

  if (Array.isArray(record.screenshots)) {
    shots.push(...record.screenshots.flatMap(collectScreenshots));
  }
  if (Array.isArray(record.steps)) {
    shots.push(...record.steps.flatMap(collectScreenshots));
  }
  if (Array.isArray(record.outputFiles)) {
    shots.push(...record.outputFiles.flatMap(collectScreenshots));
  }

  return shots;
};

const firstString = (nodes: unknown[], keys: string[]) => {
  for (const node of nodes) {
    if (!node || typeof node !== "object" || Array.isArray(node)) {
      continue;
    }

    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (keys.includes(normalizeKey(key)) && typeof value === "string") {
        const trimmed = value.trim();
        if (trimmed) {
          return trimmed;
        }
      }
    }
  }

  return undefined;
};

const firstHttpUrl = (nodes: unknown[], keys: string[]) => {
  for (const node of nodes) {
    if (!node || typeof node !== "object" || Array.isArray(node)) {
      continue;
    }

    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (keys.includes(normalizeKey(key)) && isHttpUrl(value)) {
        return value;
      }
    }
  }

  return undefined;
};

const firstNumber = (nodes: unknown[], keys: string[]) => {
  for (const node of nodes) {
    if (!node || typeof node !== "object" || Array.isArray(node)) continue;
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (keys.includes(normalizeKey(key)) && typeof value === "number") return value;
    }
  }
  return undefined;
};

const hasTrueFlag = (value: unknown, keys: string[]) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  return Object.entries(value as Record<string, unknown>).some(
    ([key, nested]) => keys.includes(normalizeKey(key)) && nested === true,
  );
};

const collectText = (value: unknown): string => {
  if (typeof value === "string") {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map(collectText).join(" ");
  }

  if (!value || typeof value !== "object") {
    return "";
  }

  return Object.values(value as Record<string, unknown>)
    .filter((item) => typeof item === "string")
    .join(" ");
};

const dedupeScreenshots = (screenshots: BookingScreenshot[]) => {
  const seen = new Set<string>();
  return screenshots.filter((screenshot) => {
    if (seen.has(screenshot.url)) {
      return false;
    }
    seen.add(screenshot.url);
    return true;
  });
};

const parseJsonValue = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    return undefined;
  }

  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return undefined;
  }
};

const isHttpUrl = (value: unknown): value is string =>
  typeof value === "string" && /^https?:\/\//i.test(value.trim());

const looksLikeImageUrl = (url: string) =>
  /\.(avif|gif|jpe?g|png|webp)(\?|$)/i.test(url) ||
  /screenshot|image|img|media/i.test(url);

const normalizeKey = (key: string) => key.toLowerCase().replace(/[\s-]/g, "");
