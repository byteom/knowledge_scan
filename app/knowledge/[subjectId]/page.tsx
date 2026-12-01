import { Suspense } from "react";
import type { Metadata } from "next";
import { Skeleton } from "@/components/ui/skeleton";
import { SubjectView } from "./subject-view";

export const metadata: Metadata = { title: "Subject profile" };

export default function SubjectPage({ params }: PageProps<"/knowledge/[subjectId]">) {
  return (
    <Suspense
      fallback={
        <div className="space-y-3">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-24 w-full rounded-lg" />
          <Skeleton className="h-64 w-full rounded-lg" />
        </div>
      }
    >
      <SubjectView params={params} />
    </Suspense>
  );
}
