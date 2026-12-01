import type { Metadata } from "next";
import { RevisionView } from "./revision-view";

export const metadata: Metadata = { title: "Revision & retest" };

export default function RevisionPage() {
  return <RevisionView />;
}
