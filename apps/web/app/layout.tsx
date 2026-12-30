import type { ReactNode } from "react";
import { Inter } from "next/font/google";
import { AuthProvider } from "../lib/auth-context.tsx";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const metadata = {
  title: "ListToVisit",
  description: "AI sales automation for Indian real estate brokers"
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="font-sans">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
