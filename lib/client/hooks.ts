"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { db, DEFAULT_SETTINGS, getSettings } from "@/lib/db";
import { computeSubtopicMastery, summarizeSubject, type SubjectSummary, type SubtopicMastery } from "@/lib/domain/mastery";
import type { AppSettings, MasteryEvidence, Subject, TopicNode } from "@/lib/domain/types";

export function useSettings(): AppSettings {
  return useLiveQuery(() => getSettings(), [], DEFAULT_SETTINGS);
}

export type SubjectKnowledge = {
  subject: Subject;
  topics: TopicNode[];
  masteries: Map<string, SubtopicMastery>;
  summary: SubjectSummary;
  evidence: MasteryEvidence[];
};

/** Knowledge profile for all subjects (or one), derived from stored evidence. */
export function useKnowledge(subjectId?: string): SubjectKnowledge[] | undefined {
  const settings = useSettings();
  return useLiveQuery(async () => {
    const subjects = subjectId ? [await db.subjects.get(subjectId)].filter((s): s is Subject => !!s) : await db.subjects.orderBy("updatedAt").reverse().toArray();
    return Promise.all(
      subjects.map(async (subject) => {
        const [topics, evidence] = await Promise.all([
          db.topics.where("subjectId").equals(subject.id).sortBy("order"),
          db.evidence.where("subjectId").equals(subject.id).toArray(),
        ]);
        const masteries = new Map(
          topics.filter((t) => t.level === 2).map((t) => [t.id, computeSubtopicMastery(t.id, evidence, { thresholds: settings.masteryThresholds })]),
        );
        return { subject, topics, masteries, summary: summarizeSubject(topics, masteries), evidence };
      }),
    );
  }, [subjectId, settings.masteryThresholds]);
}
