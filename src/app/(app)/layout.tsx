import { AppProvider } from "@/data/AppProvider";
import { AppRoot } from "@/ui/Shell";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppProvider>
      <AppRoot>{children}</AppRoot>
    </AppProvider>
  );
}
