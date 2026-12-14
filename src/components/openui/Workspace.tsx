"use client";

import { Renderer } from "@openuidev/react-lang";
import type { ReactNode } from "react";
import { SqlDrawer } from "@/components/openui/SqlDrawer";
import { SessionBar } from "@/components/openui/SessionBar";
import { WorkbenchSkeleton, LocalHealthPanel, dropDbLibrary } from "@/components/openui/registry";
import { ExplorerView } from "@/components/workbench/ExplorerView";
import { IntentCanvas } from "@/components/workbench/IntentCanvas";
import { SchemaView } from "@/components/workbench/SchemaView";
import { useWorkbench } from "@/store/workbench";

export function Workspace() {
  const tab = useWorkbench((state) => state.tab);
  const drawer = useWorkbench((state) => state.drawer);
  const program = useWorkbench((state) => state.openUiProgram);
  const status = useWorkbench((state) => state.openUiStatus);
  const setOpenUiErrors = useWorkbench((state) => state.setOpenUiErrors);

  const hasProgram = typeof program === "string" && program.trim() !== "";

  let content: ReactNode;
  if (tab === "explorer") {
    // Local sql.js views stay usable before, during, and after any model call.
    content = <ExplorerView />;
  } else if (tab === "schema") {
    content = <SchemaView />;
  } else if (hasProgram) {
    content = (
      <Renderer
        response={program}
        library={dropDbLibrary}
        isStreaming={status === "streaming"}
        onError={(errors) => setOpenUiErrors(errors.map((error) => error.message))}
      />
    );
  } else if (status === "streaming") {
    content = <WorkbenchSkeleton />;
  } else if (tab === "cleanup") {
    // No program yet: the local health readout keeps the tab actionable without a model call.
    content = (
      <div className="space-y-6">
        <SessionBar />
        <LocalHealthPanel hasMutations={false} />
      </div>
    );
  } else {
    content = <IntentCanvas />;
  }

  return (
    <>
      {/* The animated wrapper must not contain the fixed dock: keep the drawer a sibling. */}
      <div
        className="screen-enter mx-auto w-full max-w-[1360px] px-4 pt-5 sm:px-8"
        style={{ paddingBottom: drawer ? 324 : 40 }}
      >
        {content}
      </div>
      <SqlDrawer />
    </>
  );
}
