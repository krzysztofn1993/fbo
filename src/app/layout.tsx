import type { Metadata } from "next";
import { Inter, Roboto_Slab } from "next/font/google";
import "./globals.css";

// Fetched at build time and served by the app itself; the browser never
// contacts Google. `latin-ext` carries the Polish letters.
const inter = Inter({
  subsets: ["latin", "latin-ext"],
  display: "swap",
  variable: "--font-inter",
});

const robotoSlab = Roboto_Slab({
  subsets: ["latin", "latin-ext"],
  display: "swap",
  variable: "--font-roboto-slab",
});

export const metadata: Metadata = {
  title: "FBO",
  description: "Samodzielnie hostowana aplikacja do finansów domowych.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // Dark only: the theme's light values are not used yet.
    <html
      lang="pl"
      className={`dark ${inter.variable} ${robotoSlab.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
