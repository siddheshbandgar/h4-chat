"use client";

import { Loader2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { WhatsAppLogo } from "@/lib/brand-logos";

const SUPPORT_BOT_URL =
  "https://www.magicalcx.com/chat/bed12cea-a0fa-4e6e-b6b8-5160857b60dc?widget=true";
const WHATSAPP_SUPPORT_NUMBER = "918956366659";
const WHATSAPP_MESSAGE =
  "Hi, I need help with Sakhi AI.";

export default function SupportPage() {
  const [isLoading, setIsLoading] = useState(true);
  const whatsappUrl = `https://wa.me/${WHATSAPP_SUPPORT_NUMBER}?text=${encodeURIComponent(WHATSAPP_MESSAGE)}`;

  return (
    <main className="h-full min-h-0 overflow-y-auto bg-background px-3 py-4 sm:px-6 sm:py-6">
      <div className="mx-auto grid min-h-full w-full max-w-[900px] items-center gap-8 lg:grid-cols-[410px_minmax(0,1fr)] lg:gap-14">
        <div className="relative h-[min(760px,calc(100dvh-6rem))] min-h-[520px] w-full max-w-[410px] justify-self-center overflow-hidden rounded-2xl border bg-card shadow-sm lg:justify-self-start">
          {isLoading ? (
            <div className="absolute inset-0 grid place-items-center bg-card">
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                <span>Loading support...</span>
              </div>
            </div>
          ) : null}
          <iframe
            src={SUPPORT_BOT_URL}
            title="Sakhi support chat"
            allow="microphone; camera; clipboard-write"
            className="h-full w-full border-0 bg-card"
            onLoad={() => setIsLoading(false)}
          />
        </div>

        <aside className="w-full max-w-sm justify-self-center pb-4 lg:max-w-none lg:justify-self-stretch lg:pb-0">
          <h1 className="text-xl font-semibold tracking-tight">
            Get help in the chat
          </h1>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            Report an issue or ask for a feature. Sakhi will work through it
            with you and help resolve it directly in the chat.
          </p>

          <div className="my-7 flex items-center gap-3" aria-hidden="true">
            <div className="h-px flex-1 bg-border" />
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              or
            </span>
            <div className="h-px flex-1 bg-border" />
          </div>

          <h2 className="text-xl font-semibold tracking-tight">
            Chat on Whatsapp
          </h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            Prefer WhatsApp? Message us directly about the issue.
          </p>

          <Button
            asChild
            variant="outline"
            size="lg"
            className="mt-4 h-10 w-fit justify-start rounded-full px-5 text-sm"
          >
            <a href={whatsappUrl} target="_blank" rel="noopener noreferrer">
              <WhatsAppLogo className="size-5" />
              Continue on WhatsApp
            </a>
          </Button>
        </aside>
      </div>
    </main>
  );
}
