import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "SkoSpy — منصة إحصائيات WarEra العربية لكل الدول",
  description: "منصة عربية شاملة لإحصائيات لعبة WarEra لكل الدول.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ar" dir="rtl">
      <body>{children}</body>
    </html>
  );
}
