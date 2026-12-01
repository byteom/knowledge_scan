"use client";

// Monaco is heavy, so it is loaded lazily and only when a code answer is actually needed.
import dynamic from "next/dynamic";
import { useTheme } from "next-themes";
import { Skeleton } from "@/components/ui/skeleton";

const Monaco = dynamic(() => import("@monaco-editor/react"), {
  ssr: false,
  loading: () => <Skeleton className="h-72 w-full" />,
});

const LANG_ALIASES: Record<string, string> = {
  js: "javascript",
  ts: "typescript",
  py: "python",
  golang: "go",
  "c++": "cpp",
  cs: "csharp",
  "c#": "csharp",
  sh: "shell",
  bash: "shell",
  postgres: "sql",
  postgresql: "sql",
  yml: "yaml",
  text: "plaintext",
};

export function CodeEditor({
  value,
  onChange,
  language,
  height = 300,
  readOnly = false,
}: {
  value: string;
  onChange?: (v: string) => void;
  language?: string | null;
  height?: number;
  readOnly?: boolean;
}) {
  const { resolvedTheme } = useTheme();
  const lang = (language ?? "plaintext").toLowerCase();
  return (
    <div className="overflow-hidden rounded-md border">
      <Monaco
        height={height}
        language={LANG_ALIASES[lang] ?? lang}
        value={value}
        theme={resolvedTheme === "dark" ? "vs-dark" : "light"}
        onChange={(v) => onChange?.(v ?? "")}
        options={{
          readOnly,
          minimap: { enabled: false },
          fontSize: 13,
          lineNumbersMinChars: 3,
          scrollBeyondLastLine: false,
          wordWrap: "on",
          tabSize: 2,
          automaticLayout: true,
          padding: { top: 8 },
        }}
      />
    </div>
  );
}
