// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { BrowserEvidenceCard } from "@/components/booking/browser-evidence-card";

afterEach(cleanup);

describe("BrowserEvidenceCard", () => {
  it("shows checkpoint screenshots and summary", () => {
    render(
      createElement(BrowserEvidenceCard, {
        part: {
          output: {
            status: "finished",
            summary: "READY_FOR_CONFIRMATION: Uber Go ₹218; Auto ₹164",
            screenshots: [
              {
                screenshot_url: "https://cdn.example/fare-comparison.png",
                alt: "Uber fare comparison",
              },
            ],
          },
        },
      }),
    );
    expect(screen.getByAltText("Final prices or cart")).toBeTruthy();
    expect(screen.queryByText("Ready for confirmation")).toBeNull();
    expect(screen.queryByText(/Uber Go/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Enlarge final prices or cart" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByAltText("Final prices or cart enlarged")).toBeTruthy();
  });

  it("does not render intermediate OTP checkpoints", () => {
    const { container } = render(
      createElement(BrowserEvidenceCard, {
        part: {
          output: {
            output: "WAITING_FOR_OTP",
            screenshots: [
              { screenshot_url: "https://cdn.example/otp.png" },
            ],
          },
        },
      }),
    );
    expect(container.innerHTML).toBe("");
  });
});
