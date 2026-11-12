// Purpose: root HTML shell — admin theme (Settings → Appearance) as CSS variables, Inter fallback font, light/dark/system class, SW.
import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { RegisterSW } from "@/components/pwa/RegisterSW";
import { ThemeProvider } from "@/components/ThemeProvider";
import { getAppearance, themeCss } from "@/server/services/appearance";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"], display: "swap" });

// Rendered per request so a theme saved in Settings → Appearance shows everywhere without a redeploy
// (the theme itself is cached 30 s per server instance).
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Open Drive",
  description: "Open Drive - private team portal",
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Platform theme from Settings → Appearance; every value is validated server-side before it reaches CSS.
  const css = themeCss(await getAppearance());
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <style id="od-theme" dangerouslySetInnerHTML={{ __html: css }} />
      </head>
      <body className={`${inter.variable} antialiased`}>
        <ThemeProvider>
          <RegisterSW />
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
