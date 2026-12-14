"use client";

import { useEffect, type ReactNode } from "react";
import { Topbar } from "@/components/shell/Topbar";
import { useWorkbench, type Screen } from "@/store/workbench";

interface PageShellProps {
  /** Route-derived screen; the store copy is not route-aware on its own. */
  screen: Screen;
  children: ReactNode;
}

export function PageShell({ screen, children }: PageShellProps) {
  // Pathname hooks are off limits outside Suspense under cacheComponents, so
  // each route states its own screen and the store follows.
  useEffect(() => {
    useWorkbench.getState().setScreen(screen);
  }, [screen]);

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-[100] focus:rounded-control focus:bg-[var(--cta-bg)] focus:px-3 focus:py-1.5 focus:text-[0.8125rem] focus:font-medium focus:text-[var(--cta-fg)]"
      >
        Skip to content
      </a>
      <Topbar screen={screen} />
      <main id="main-content" tabIndex={-1} className="flex-1 outline-none">
        {children}
      </main>
    </div>
  );
}
