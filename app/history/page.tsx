import type { Metadata } from "next";
import { HistoryView } from "./history-view";

export const metadata: Metadata = { title: "Assessment history" };

export default function HistoryPage() {
  return <HistoryView />;
}
