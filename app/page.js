"use client";

import { useEffect, useMemo, useRef, useState } from "react";

function formatSourceLabel(source) {
  if (!source?.source) return "Source";
  const idx = typeof source.chunkIndex === "number" ? ` · chunk ${source.chunkIndex}` : "";
  const score = typeof source.score === "number" ? ` · score ${source.score.toFixed(3)}` : "";
  return `${source.source}${idx}${score}`;
}

export default function Home() {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [isQuerying, setIsQuerying] = useState(false);
  const [queryError, setQueryError] = useState(null);

  const [ingestFile, setIngestFile] = useState(null);
  const [isIngesting, setIsIngesting] = useState(false);
  const [ingestStatus, setIngestStatus] = useState(null);

  const threadEndRef = useRef(null);
  const threadRef = useRef(null);

  const canSend = useMemo(() => input.trim().length > 0 && !isQuerying, [input, isQuerying]);
  const canUpload = useMemo(
    () => Boolean(ingestFile) && !isIngesting,
    [ingestFile, isIngesting],
  );

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, isQuerying]);

  async function onUpload(e) {
    e?.preventDefault?.();
    if (!ingestFile || isIngesting) return;

    setIngestStatus(null);
    setQueryError(null);
    setIsIngesting(true);

    try {
      const fd = new FormData();
      fd.append("file", ingestFile);

      const res = await fetch("/api/ingest", {
        method: "POST",
        body: fd,
      });

      const json = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(json?.error || `Ingest failed (${res.status})`);
      }

      setIngestStatus({
        type: "success",
        text: `Ingested ${json.file ?? ingestFile.name} (${json.chunks ?? "?"} chunks)`
      });
      setIngestFile(null);
    } catch (err) {
      setIngestStatus({ type: "error", text: err?.message || "Ingest failed" });
    } finally {
      setIsIngesting(false);
    }
  }

  async function onSend(e) {
    e?.preventDefault?.();
    const question = input.trim();
    if (!question || isQuerying) return;

    setQueryError(null);
    setInput("");
    const userMsg = { id: crypto.randomUUID(), role: "user", text: question };
    const assistantId = crypto.randomUUID();
    const assistantMsg = { id: assistantId, role: "assistant", text: "", sources: [] };

    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    setIsQuerying(true);

    try {
      const res = await fetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question }),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || `Query failed (${res.status})`);
      }

      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                text: json?.answer ?? "",
                sources: Array.isArray(json?.sources) ? json.sources : [],
              }
            : m,
        ),
      );
    } catch (err) {
      const msg = err?.message || "Query failed";
      setQueryError(msg);
      setMessages((prev) =>
        prev.map((m) => (m.id === assistantId ? { ...m, text: msg, sources: [] } : m)),
      );
    } finally {
      setIsQuerying(false);
    }
  }

  return (
    <div className="flex flex-1 flex-col min-h-screen bg-zinc-50 text-zinc-900 dark:bg-black dark:text-zinc-50">
      <header className="sticky top-0 z-10 border-b border-black/10 bg-zinc-50/80 backdrop-blur dark:border-white/10 dark:bg-black/60">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-4 py-3">
          <div className="flex flex-col">
            <div className="text-sm font-semibold tracking-tight">RAG Q&amp;A</div>
            <div className="text-xs text-zinc-600 dark:text-zinc-400">
              Upload PDFs, then ask questions grounded in your documents.
            </div>
          </div>

          <form onSubmit={onUpload} className="flex items-center gap-2">
            <label className="flex items-center gap-2 rounded-lg border border-black/10 bg-white px-3 py-2 text-xs dark:border-white/10 dark:bg-zinc-950">
              <input
                type="file"
                accept="application/pdf"
                className="text-xs"
                disabled={isIngesting}
                onChange={(e) => setIngestFile(e.target.files?.[0] ?? null)}
              />
            </label>
            <button
              type="submit"
              disabled={!canUpload}
              className="rounded-lg bg-zinc-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-50 dark:bg-white dark:text-black"
            >
              {isIngesting ? "Uploading…" : "Upload PDF"}
            </button>
          </form>
        </div>

        {(ingestStatus?.text || queryError) && (
          <div className="mx-auto w-full max-w-5xl px-4 pb-3">
            {ingestStatus?.text && (
              <div
                className={`rounded-lg px-3 py-2 text-xs ${
                  ingestStatus.type === "success"
                    ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : "bg-rose-500/10 text-rose-700 dark:text-rose-300"
                }`}
              >
                {ingestStatus.text}
              </div>
            )}
            {queryError && (
              <div className="mt-2 rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                {queryError}
              </div>
            )}
          </div>
        )}
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 py-4">
        <div
          ref={threadRef}
          className="flex-1 overflow-y-auto rounded-xl border border-black/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-950"
        >
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
              <div className="text-sm font-medium">No messages yet</div>
              <div className="max-w-md text-xs text-zinc-600 dark:text-zinc-400">
                Upload a PDF to ingest it, then ask a question below. Answers will include the source chunks used.
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex w-full flex-col ${m.role === "user" ? "items-end" : "items-start"}`}
                >
                  <div
                    className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm leading-6 ${
                      m.role === "user"
                        ? "bg-zinc-900 text-white dark:bg-white dark:text-black"
                        : "bg-zinc-100 text-zinc-900 dark:bg-zinc-900 dark:text-zinc-50"
                    }`}
                  >
                    {m.role === "assistant" && isQuerying && !m.text ? (
                      <div className="flex items-center gap-2">
                        <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-current opacity-60" />
                        <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-current opacity-60 [animation-delay:150ms]" />
                        <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-current opacity-60 [animation-delay:300ms]" />
                        <span className="text-xs opacity-70">Thinking…</span>
                      </div>
                    ) : (
                      m.text
                    )}
                  </div>

                  {m.role === "assistant" && Array.isArray(m.sources) && m.sources.length > 0 && (
                    <details className="mt-2 w-full max-w-[85%]">
                      <summary className="cursor-pointer text-xs text-zinc-600 dark:text-zinc-400">
                        Sources used ({m.sources.length})
                      </summary>
                      <div className="mt-2 flex flex-col gap-2">
                        {m.sources.map((s, idx) => (
                          <div
                            key={`${s.source ?? "src"}-${s.chunkIndex ?? idx}-${idx}`}
                            className="rounded-lg border border-black/10 bg-white px-3 py-2 text-xs text-zinc-800 dark:border-white/10 dark:bg-zinc-950 dark:text-zinc-200"
                          >
                            <div className="font-medium">{formatSourceLabel(s)}</div>
                            <div className="mt-1 whitespace-pre-wrap text-zinc-600 dark:text-zinc-400">{s.text}</div>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              ))}
              <div ref={threadEndRef} />
            </div>
          )}
        </div>
      </main>

      <footer className="sticky bottom-0 border-t border-black/10 bg-zinc-50/80 backdrop-blur dark:border-white/10 dark:bg-black/60">
        <div className="mx-auto w-full max-w-5xl px-4 py-3">
          <form onSubmit={onSend} className="flex items-end gap-2">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask a question about your uploaded PDFs…"
              rows={1}
              className="min-h-[44px] flex-1 resize-none rounded-xl border border-black/10 bg-white px-4 py-3 text-sm leading-5 outline-none focus:border-zinc-400 dark:border-white/10 dark:bg-zinc-950 dark:focus:border-zinc-600"
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  onSend(e);
                }
              }}
              disabled={isQuerying}
            />
            <button
              type="submit"
              disabled={!canSend}
              className="h-[44px] rounded-xl bg-zinc-900 px-4 text-sm font-medium text-white disabled:opacity-50 dark:bg-white dark:text-black"
            >
              {isQuerying ? "Sending…" : "Send"}
            </button>
          </form>
          <div className="mt-2 text-[11px] text-zinc-600 dark:text-zinc-400">
            Tip: Press Enter to send, Shift+Enter for a new line.
          </div>
        </div>
      </footer>
    </div>
  );
}
