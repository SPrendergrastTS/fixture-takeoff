"use client";

import * as React from "react";
import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { useTheme } from "next-themes";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

const THEME_OPTIONS = [
  { value: "light", label: "Light", icon: SunIcon },
  { value: "dark", label: "Dark", icon: MoonIcon },
  { value: "system", label: "Auto", icon: MonitorIcon },
] as const;

type ThemeOption = (typeof THEME_OPTIONS)[number]["value"];

export function ThemeSettings() {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  const activeTheme: ThemeOption =
    theme === "light" || theme === "dark" || theme === "system" ? theme : "system";

  return (
    <Card>
      <CardHeader>
        <CardTitle>Appearance</CardTitle>
        <CardDescription>
          Choose how Takeoff looks on this device. Auto follows your system
          light or dark preference.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {mounted ? (
          <ToggleGroup
            multiple={false}
            value={[activeTheme]}
            onValueChange={(value) => {
              const next = value[0];
              if (next === "light" || next === "dark" || next === "system") {
                setTheme(next);
              }
            }}
            variant="outline"
            spacing={0}
            aria-label="Theme"
          >
            {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
              <ToggleGroupItem key={value} value={value} className="gap-2 px-4">
                <Icon className="size-4" />
                {label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        ) : (
          <div
            className="h-9 w-64 animate-pulse rounded-lg bg-muted"
            aria-hidden
          />
        )}
      </CardContent>
    </Card>
  );
}
