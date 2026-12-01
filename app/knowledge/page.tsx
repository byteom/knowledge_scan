import type { Metadata } from "next";
import { KnowledgeList } from "./knowledge-list";

export const metadata: Metadata = { title: "Knowledge profile" };

export default function KnowledgePage() {
  return <KnowledgeList />;
}
