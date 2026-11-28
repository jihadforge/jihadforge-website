import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { defaultSocialImage, isIndexableDeployment, siteOrigin } from "@/lib/site-url";
import AppShell from "./components/AppShell";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL(siteOrigin),
  robots: isIndexableDeployment ? undefined : { index: false, follow: false },
  openGraph: { siteName: "JihadForge", type: "website", images: [defaultSocialImage] },
  twitter: { card: "summary_large_image", images: [defaultSocialImage] },
  title: "JihadForge | Built With Purpose",
  description:
    "Premium modest performance wear built for discipline, strength, and purpose.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full">
        <AppShell staging={process.env.JIHADFORGE_STAGING === "1"}>{children}</AppShell>
      </body>
    </html>
  );
}