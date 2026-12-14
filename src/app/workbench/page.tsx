"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { Workspace } from "@/components/openui/Workspace";
import { PageShell } from "@/components/shell/PageShell";
import { useWorkbench } from "@/store/workbench";

export default function WorkbenchPage() {
  return (
    <PageShell screen="workbench">
      <WorkbenchRoute />
    </PageShell>
  );
}

function WorkbenchRoute() {
  const router = useRouter();
  const workerStatus = useWorkbench((state) => state.workerStatus);
  const resumeSession = useWorkbench((state) => state.resumeSession);
  const restoreAttempted = useRef(false);

  useEffect(() => {
    // A hard reload lands here with an empty store: restore once per mount, and
    // never re-attempt after the user leaves the workbench from this route.
    if (workerStatus !== "idle") {
      restoreAttempted.current = true;
      return;
    }
    if (restoreAttempted.current) return;
    restoreAttempted.current = true;

    // Not gated on mount state on purpose: a development re-mount must not
    // strand the restoring panel when nothing is persisted.
    void resumeSession().then((ok) => {
      // A superseded restore can reject after a new DB load started: never
      // redirect away from a load the user just triggered.
      if (!ok && useWorkbench.getState().workerStatus === "idle") {
        router.replace("/");
      }
    });
  }, [resumeSession, router, workerStatus]);

  if (workerStatus === "ready" || workerStatus === "loading" || workerStatus === "error") {
    return <Workspace />;
  }

  return (
    <div className="mx-auto w-full max-w-[1360px] px-4 pt-5 sm:px-8">
      <section aria-busy="true" className="panel rounded-card px-5 py-10 text-center">
        <p role="status" className="type-compact text-[var(--text-muted)]">
          Restoring database…
        </p>
      </section>
    </div>
  );
}
