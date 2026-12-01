import type { Metadata } from "next";
import { GapsView } from "./gaps-view";

export const metadata: Metadata = { title: "Knowledge gaps" };

export default function GapsPage() {
  return <GapsView />;
}
