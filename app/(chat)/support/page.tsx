import type { Metadata } from "next";
import SupportPage from "@/components/support/support-page";

export const metadata: Metadata = {
  title: "Help & feedback | Sakhi AI",
};

export default function Page() {
  return <SupportPage />;
}
