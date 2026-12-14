import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Workbench — DropDB",
  description: "Explore, filter and clean the database you dropped, in your browser.",
};

export default function WorkbenchLayout({ children }: { children: ReactNode }) {
  return children;
}
