import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ధృవ AI | Preliminary Scrutiny",
  description: "Demo application for preliminary electricity title-transfer document scrutiny.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="te"
      className="h-full antialiased"
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
