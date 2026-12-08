import type { Metadata } from "next";
import { Atkinson_Hyperlegible, Public_Sans, Source_Serif_4 } from "next/font/google";
import "./globals.css";

const atkinson = Atkinson_Hyperlegible({
  variable: "--font-atkinson",
  subsets: ["latin"],
  weight: ["400", "700"],
});

const sans = Public_Sans({ variable: "--font-sans", subsets: ["latin"] });
const serif = Source_Serif_4({ variable: "--font-serif", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "ThinkAgora",
  description: "Tutor socrático virtual de la EPN",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className={`${sans.variable} ${serif.variable} ${atkinson.variable}`}>
      <body>{children}</body>
    </html>
  );
}