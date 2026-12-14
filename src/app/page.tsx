import { Suspense } from "react";
import { DropLanding } from "@/components/landing/DropLanding";
import { SampleDeepLink } from "@/components/landing/SampleDeepLink";
import { PageShell } from "@/components/shell/PageShell";

export default function LandingPage() {
  return (
    <PageShell screen="landing">
      <Suspense fallback={null}>
        <SampleDeepLink />
      </Suspense>
      <DropLanding />
    </PageShell>
  );
}
