"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Building2,
  LayoutDashboard,
  Layers,
  MapPin,
  Receipt,
  Truck,
} from "lucide-react";
import { cn } from "@/lib/utils";

const nav = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/properties", label: "Properties", icon: Layers },
  { href: "/financials", label: "Financials", icon: Receipt },
  { href: "/markets", label: "Markets", icon: MapPin },
  { href: "/suppliers", label: "Suppliers", icon: Truck },
] as const;

function NavLink({
  href,
  label,
  icon: Icon,
  mobile = false,
  active,
}: (typeof nav)[number] & { mobile?: boolean; active: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-2 rounded-lg text-sm font-medium outline-none transition-colors",
        "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar",
        mobile
          ? "shrink-0 whitespace-nowrap px-3 py-2"
          : "px-3 py-2",
        active
          ? "bg-sidebar-accent text-sidebar-accent-foreground shadow-sm"
          : "text-sidebar-foreground/85 hover:bg-sidebar-accent/80 hover:text-sidebar-accent-foreground",
      )}
    >
      <Icon className="size-4 shrink-0 opacity-90" aria-hidden />
      <span>{label}</span>
    </Link>
  );
}

function navActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "";

  return (
    <div className="bg-muted/30 flex min-h-screen w-full flex-col md:flex-row">
      {/* Mobile: horizontal nav */}
      <div className="bg-sidebar/95 border-border supports-[backdrop-filter]:bg-sidebar/80 sticky top-0 z-20 flex border-b backdrop-blur-md md:hidden">
        <div className="flex w-full items-stretch gap-2 px-3 py-2.5">
          <div className="border-sidebar-border flex items-center border-r pr-2">
            <Building2
              className="text-sidebar-primary size-7 shrink-0"
              aria-hidden
            />
          </div>
          <div className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {nav.map((item) => (
              <NavLink
                key={item.href}
                {...item}
                mobile
                active={navActive(pathname, item.href)}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Desktop sidebar */}
      <aside className="border-border bg-sidebar text-sidebar-foreground sticky top-0 z-10 hidden h-screen w-[240px] shrink-0 flex-col border-r shadow-[inset_-1px_0_0_0] shadow-black/[0.03] md:flex dark:shadow-black/20">
        <div className="border-sidebar-border flex items-center gap-3 border-b px-4 py-5">
          <div className="bg-sidebar-primary/10 text-sidebar-primary flex size-10 items-center justify-center rounded-xl">
            <Building2 className="size-5" aria-hidden />
          </div>
          <div className="min-w-0">
            <p className="text-foreground text-sm font-semibold leading-tight">
              Parkfolio
            </p>
            <p className="text-muted-foreground text-xs">Portfolio</p>
          </div>
        </div>
        <nav className="flex flex-1 flex-col gap-0.5 p-2" aria-label="Main">
          {nav.map((item) => (
            <NavLink
              key={item.href}
              {...item}
              active={navActive(pathname, item.href)}
            />
          ))}
        </nav>
        <div className="border-sidebar-border text-muted-foreground space-y-0.5 border-t p-4 text-xs leading-relaxed">
          <p>Sample data for development.</p>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <main className="flex-1 px-4 py-6 sm:px-6 sm:py-8 md:px-8 md:py-10">
          {children}
        </main>
      </div>
    </div>
  );
}
