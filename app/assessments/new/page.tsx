import { Suspense } from "react";
import type { Metadata } from "next";
import { Skeleton } from "@/components/ui/skeleton";
import { NewAssessmentForm } from "./new-assessment-form";

export const metadata: Metadata = { title: "New assessment" };

export default function NewAssessmentPage() {
  return (
    <Suspense fallback={<Skeleton className="h-[600px] w-full" />}>
      <NewAssessmentForm />
    </Suspense>
  );
}
