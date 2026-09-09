import { afterEach, describe, expect, it } from "vitest";
import { createBookingTools, isBookingBetaEnabled } from "@/lib/booking-tools";

const original = {
  enabled: process.env.BOOKING_ENABLED,
  key: process.env.COMPOSIO_API_KEY,
  ids: process.env.BOOKING_BETA_USER_IDS,
  emails: process.env.BOOKING_BETA_EMAILS,
};

afterEach(() => {
  process.env.BOOKING_ENABLED = original.enabled;
  process.env.COMPOSIO_API_KEY = original.key;
  process.env.BOOKING_BETA_USER_IDS = original.ids;
  process.env.BOOKING_BETA_EMAILS = original.emails;
});

describe("booking beta gate", () => {
  it("allows normalized emails and configured UIDs only", () => {
    process.env.BOOKING_ENABLED = "true";
    process.env.COMPOSIO_API_KEY = "test";
    process.env.BOOKING_BETA_USER_IDS = "uid-1";
    process.env.BOOKING_BETA_EMAILS = "founder@example.com";

    expect(isBookingBetaEnabled({ userId: "uid-1" })).toBe(true);
    expect(
      isBookingBetaEnabled({
        userId: "uid-2",
        email: "Founder@Example.com",
      }),
    ).toBe(true);
    expect(
      isBookingBetaEnabled({ userId: "uid-3", email: "other@example.com" }),
    ).toBe(false);
  });

  it("exposes all six services only when enabled", () => {
    process.env.BOOKING_ENABLED = "true";
    process.env.COMPOSIO_API_KEY = "test";
    process.env.BOOKING_BETA_EMAILS = "founder@example.com";
    const tools = createBookingTools({
      userId: "uid",
      email: "founder@example.com",
    });
    expect(Object.keys(tools).sort()).toEqual([
      "find_login_code",
      "run_browser_task",
      "stop_browser_task",
      "watch_browser_task",
    ]);
    expect(createBookingTools({ userId: "other" })).toEqual({});
  });
});
