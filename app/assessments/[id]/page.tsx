import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { AssessmentView } from "./assessment-view";

export default function AssessmentPage({ params }: PageProps<"/assessments/[id]">) {
  return (
    <Suspense fallback={<Skeleton className="h-[600px] w-full" />}>
      <AssessmentView params={params} />
    </Suspense>
  );
}
