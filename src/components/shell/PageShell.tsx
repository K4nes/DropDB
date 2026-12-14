"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Topbar } from "@/components/shell/Topbar";
import { useWorkbench, type Screen } from "@/store/workbench";

interface PageShellProps {
  screen: Screen;
  children: ReactNode;
}

export function PageShell({ screen, children }: PageShellProps) {
  const mainRef = useRef<HTMLElement>(null);
  const fileLabel = useWorkbench((state) => state.fileLabel);

  useEffect(() => {
    useWorkbench.getState().setScreen(screen);
  }, [screen]);

  useEffect(() => {
    if (screen !== "workbench") return;
    const active = document.activeElement;
    if (active === null || active === document.body) {
      mainRef.current?.focus({ preventScroll: true });
    }
  }, [screen, fileLabel]);

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-[100] focus:rounded-control focus:bg-[var(--cta-bg)] focus:px-3 focus:py-1.5 focus:text-[0.8125rem] focus:font-medium focus:text-[var(--cta-fg)]"
      >
        Skip to content
      </a>
      <Topbar screen={screen} />
      <main
        id="main-content"
        ref={mainRef}
        tabIndex={-1}
        className="flex-1 scroll-mt-4 outline-none"
      >
        {children}
      </main>
    </div>
  );
}
