"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useState } from "react";
import { useTheme } from "next-themes";
import {
  BookOpenCheck,
  ChartNoAxesColumn,
  CircleAlert,
  History,
  Info,
  LayoutDashboard,
  Menu,
  Moon,
  Plus,
  RefreshCcw,
  Settings,
  Sun,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { JobRunner } from "@/components/job-runner";

const NAV = [
  { href: "/about", label: "About", icon: Info },
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/assessments/new", label: "New Assessment", icon: Plus },
  { href: "/knowledge", label: "My Knowledge", icon: ChartNoAxesColumn },
  { href: "/gaps", label: "Knowledge Gaps", icon: CircleAlert },
  { href: "/history", label: "Assessment History", icon: History },
  { href: "/revision", label: "Revision & Retest", icon: RefreshCcw },
  { href: "/settings", label: "Settings", icon: Settings },
];

// usePathname is runtime data; the Suspense fallback renders the same links without highlighting.
function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <Suspense fallback={<NavList pathname={null} onNavigate={onNavigate} />}>
      <ActiveNav onNavigate={onNavigate} />
    </Suspense>
  );
}

function ActiveNav({ onNavigate }: { onNavigate?: () => void }) {
  return <NavList pathname={usePathname()} onNavigate={onNavigate} />;
}

function NavList({ pathname, onNavigate }: { pathname: string | null; onNavigate?: () => void }) {
  return (
    <nav className="flex flex-col gap-0.5">
      {NAV.map(({ href, label, icon: Icon }) => {
        const active = pathname !== null && (href === "/" ? pathname === "/" : pathname === href || (pathname.startsWith(href + "/") && href !== "/assessments/new"));
        return (
          <Link
            key={href}
            href={href}
            onClick={onNavigate}
            className={cn(
              "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
              active && "bg-accent font-medium text-foreground",
            )}
          >
            <Icon className="size-4 shrink-0" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  return (
    <Button variant="ghost" size="icon" aria-label="Toggle theme" onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
      <Sun className="size-4 dark:hidden" />
      <Moon className="hidden size-4 dark:block" />
    </Button>
  );
}

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2 px-2.5 text-sm font-semibold tracking-tight">
      <BookOpenCheck className="size-4 text-primary" />
      Knowledge Scan
    </Link>
  );
}

function PageSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-8 w-56" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-20" />)}
      </div>
      <Skeleton className="h-72 w-full" />
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-56 shrink-0 flex-col gap-4 border-r bg-sidebar px-2 py-4 lg:flex">
        <Brand />
        <NavLinks />
        <div className="mt-auto flex items-center justify-between px-1">
          <span className="text-xs text-muted-foreground">Stored on this device</span>
          <ThemeToggle />
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-12 items-center justify-between border-b bg-background/95 px-3 backdrop-blur lg:hidden">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Open navigation">
                <Menu className="size-4" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-64 bg-sidebar p-3">
              <SheetTitle className="sr-only">Navigation</SheetTitle>
              <div className="mb-4 mt-1">
                <Brand />
              </div>
              <NavLinks onNavigate={() => setOpen(false)} />
            </SheetContent>
          </Sheet>
          <Brand />
          <ThemeToggle />
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
          {/* Pages read browser-local data and the clock, so they render at request time inside this boundary. */}
          <Suspense fallback={<PageSkeleton />}>{children}</Suspense>
        </main>
      </div>
      <JobRunner />
    </div>
  );
}
