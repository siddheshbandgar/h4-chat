import { describe, expect, it } from "vitest";
import {
  buildGmailOtpQuery,
  detectWaitingForOtp,
  extractBookingEvidence,
  extractLoginCode,
  inferBookingService,
} from "@/lib/booking-evidence";

describe("booking evidence", () => {
  it("extracts a 6-digit OTP near verification language", () => {
    expect(
      extractLoginCode(
        "Your Blinkit verification code is 814392. Do not share it.",
      ),
    ).toBe("814392");
  });

  it("ignores years when ranking OTP candidates", () => {
    expect(
      extractLoginCode("OTP 5521 sent on 2026-09-05 for your Uber login"),
    ).toBe("5521");
  });

  it("pulls screenshots and a live URL from a watch payload", () => {
    const evidence = extractBookingEvidence({
      data: JSON.stringify({
        status: "finished",
        current_step: 7,
        session_id: "sess_1",
        task_id: "task_9",
        liveUrl: "https://live.example/session",
        current_url: "https://blinkit.com/cart",
        steps: [
          {
            screenshot_url: "https://cdn.example/step-1.png",
            alt: "Search",
          },
          {
            screenshot: "https://cdn.example/cart.png",
            caption: "My Cart",
          },
        ],
        output: "WAITING_FOR_OTP on the login screen",
      }),
    });

    expect(evidence.sessionId).toBe("sess_1");
    expect(evidence.taskId).toBe("task_9");
    expect(evidence.liveUrl).toBe("https://live.example/session");
    expect(evidence.currentStep).toBe(7);
    expect(evidence.waitingForOtp).toBe(true);
    expect(evidence.screenshots.map((shot) => shot.url)).toEqual([
      "https://cdn.example/step-1.png",
      "https://cdn.example/cart.png",
    ]);
  });

  it("builds a recent Gmail query for Blinkit", () => {
    expect(buildGmailOtpQuery("blinkit")).toContain("newer_than:30m");
    expect(buildGmailOtpQuery("blinkit")).toContain("blinkit.com");
  });

  it("infers grocery and cab services from free text", () => {
    expect(inferBookingService("book a cab on uber to the airport")).toBe(
      "uber",
    );
    expect(inferBookingService("add milk on zepto")).toBe("zepto");
  });

  it("detects an OTP wait from agent text", () => {
    expect(detectWaitingForOtp("WAITING_FOR_OTP")).toBe(true);
    expect(detectWaitingForOtp("cart total is 557")).toBe(false);
    expect(extractBookingEvidence({ waitingForOtp: true }).waitingForOtp).toBe(
      true,
    );
  });

  it("reads screenshots from persisted tool previews", () => {
    const evidence = extractBookingEvidence({
      output: {
        preview: JSON.stringify({
          status: "finished",
          summary: "Fare comparison ready",
          screenshots: [
            {
              url: "https://cdn.example/fare.png",
              alt: "Fare comparison",
            },
          ],
        }),
        truncated: false,
      },
    });

    expect(evidence.summary).toBe("Fare comparison ready");
    expect(evidence.screenshots).toEqual([
      { url: "https://cdn.example/fare.png", alt: "Fare comparison" },
    ]);
  });
});
