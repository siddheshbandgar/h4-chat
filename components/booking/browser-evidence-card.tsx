"use client";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { getBookingEvidenceFromToolPart } from "@/lib/booking-evidence";

export function BrowserEvidenceCard({ part }: { part: unknown }) {
  const evidence = getBookingEvidenceFromToolPart(part);
  if (!evidence) return null;
  const bookingCompleted = /BOOKING_COMPLETED/i.test(evidence.summary ?? "");
  const readyForConfirmation =
    evidence.quoteReady || /READY_FOR_CONFIRMATION/i.test(evidence.summary ?? "");
  const statusCaptured = /STATUS_CAPTURED/i.test(evidence.summary ?? "");
  const screenshot = evidence.screenshots.at(-1);
  if (!screenshot || (!bookingCompleted && !readyForConfirmation && !statusCaptured))
    return null;
  const alt = bookingCompleted
    ? "Booking confirmation"
    : readyForConfirmation
      ? "Final prices or cart"
      : "Latest booking status";

  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          className="mt-3 block w-full max-w-xl cursor-zoom-in overflow-hidden rounded-xl border bg-muted text-left shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`Enlarge ${alt.toLowerCase()}`}
        >
          {/* Composio returns short-lived CDN URLs whose hosts are unknown at build time. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={screenshot.url}
            alt={alt}
            className="max-h-[55dvh] w-full object-contain sm:max-h-[60vh]"
            loading="lazy"
            referrerPolicy="no-referrer"
          />
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[96dvh] max-w-[96vw] overflow-auto border-white/15 bg-black p-2 text-white sm:max-w-6xl">
        <DialogTitle className="sr-only">{alt}</DialogTitle>
        <DialogDescription className="sr-only">
          Enlarged screenshot from the completed browser step.
        </DialogDescription>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={screenshot.url}
          alt={`${alt} enlarged`}
          className="max-h-[90dvh] w-full object-contain"
          referrerPolicy="no-referrer"
        />
      </DialogContent>
    </Dialog>
  );
}
