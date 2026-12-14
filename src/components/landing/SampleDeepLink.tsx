"use client";

import { useEffect, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { SAMPLE_CATALOG } from "@/lib/db/samples";
import { useWorkbench } from "@/store/workbench";

/**
 * Opens `/?sample=crm` (and friends) straight into the workbench. Lives behind its own
 * Suspense boundary so the landing route stays fully static.
 */
export function SampleDeepLink() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const load = useWorkbench((state) => state.load);
  const handledRef = useRef<string | null>(null);

  useEffect(() => {
    const raw = searchParams.get("sample");
    if (!raw) return;
    const match = SAMPLE_CATALOG.find((entry) => entry.id === raw);
    if (!match || handledRef.current === match.id) return;
    handledRef.current = match.id;
    load(match.id);
    router.replace("/workbench");
  }, [load, router, searchParams]);

  return null;
}
