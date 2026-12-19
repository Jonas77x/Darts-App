import { Red_Hat_Display } from "next/font/google";
import { AppProvider } from "@/data/AppProvider";
import { AppRoot } from "@/ui/Shell";

const rhd = Red_Hat_Display({ subsets: ["latin"], variable: "--font-rhd", display: "swap" });

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`${rhd.variable} contents`}>
      <AppProvider>
        <AppRoot>{children}</AppRoot>
      </AppProvider>
    </div>
  );
}
