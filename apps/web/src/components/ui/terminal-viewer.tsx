"use client";

import * as React from "react";
import Ansi from "ansi-to-react";
import {
  Search,
  Copy,
  Check,
  ArrowDown,
  Terminal,
  WrapText,
  ChevronUp,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { Input } from "./input";

const MAX_RING_BUFFER_LINES = 10000;
const INITIAL_VISIBLE_TAIL = 500;
const LOAD_MORE_STEP = 500;

function stripAnsi(text: string): string {
  return text.replace(
    /[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g,
    ""
  );
}

function getLineAccentClass(plainLine: string): string {
  const trimmed = plainLine.trimStart();
  if (
    trimmed.startsWith("[worker:error]") ||
    trimmed.startsWith("[guardrail:halt]") ||
    trimmed.includes("Execution failed:") ||
    trimmed.includes("Traceback")
  ) {
    return "border-l-rose-500/70 bg-rose-500/[0.06] text-rose-100";
  }
  if (
    trimmed.startsWith("[task:complete]") ||
    trimmed.startsWith("[baseline:pass]")
  ) {
    return "border-l-signal-500/60 bg-signal-500/[0.04]";
  }
  if (trimmed.startsWith("[task:rerun]")) {
    return "border-l-signal-300/70 bg-signal-500/[0.05]";
  }
  if (
    trimmed.startsWith("[agent:llm]") ||
    trimmed.startsWith("[agent:reviewer]")
  ) {
    return "border-l-stone-400/40";
  }
  if (trimmed.startsWith("[tool:")) {
    return "border-l-amber-400/40";
  }
  if (
    trimmed.startsWith("[workspace:") ||
    trimmed.startsWith("[sandbox:") ||
    trimmed.startsWith("[baseline:") ||
    trimmed.startsWith("[publish:")
  ) {
    return "border-l-stone-600/60";
  }
  return "border-l-transparent";
}

export interface TerminalViewerProps {
  logs: string[];
  isStreaming?: boolean;
  className?: string;
  title?: string;
}

export function TerminalViewer({
  logs,
  isStreaming = false,
  className,
  title = "Sandbox Execution Log",
}: TerminalViewerProps) {
  const [searchQuery, setSearchQuery] = React.useState("");
  const [copied, setCopied] = React.useState(false);
  const [wrapLines, setWrapLines] = React.useState(true);
  const [isPinned, setIsPinned] = React.useState(true);
  const [unreadCount, setUnreadCount] = React.useState(0);
  const [tailLimit, setTailLimit] = React.useState(INITIAL_VISIBLE_TAIL);

  const parentRef = React.useRef<HTMLDivElement>(null);
  const prevLogCountRef = React.useRef<number>(logs.length);

  // Apply ring buffer cap
  const cappedLogs = React.useMemo(() => {
    if (logs.length <= MAX_RING_BUFFER_LINES) return logs;
    return logs.slice(logs.length - MAX_RING_BUFFER_LINES);
  }, [logs]);

  // Filter logs based on search query (case insensitive search over plain text)
  const filteredIndices = React.useMemo(() => {
    if (!searchQuery.trim()) {
      return null;
    }
    const q = searchQuery.toLowerCase();
    const indices: number[] = [];
    for (let i = 0; i < cappedLogs.length; i++) {
      if (stripAnsi(cappedLogs[i]).toLowerCase().includes(q)) {
        indices.push(i);
      }
    }
    return indices;
  }, [cappedLogs, searchQuery]);

  const totalMatchingCount =
    filteredIndices !== null ? filteredIndices.length : cappedLogs.length;

  // Render rows in normal document flow so wrapped lines never overlap.
  // For very large streams, window the tail while keeping a load-earlier control.
  const visibleSlice = React.useMemo(() => {
    if (filteredIndices !== null) {
      const start = Math.max(0, filteredIndices.length - tailLimit);
      return {
        indices: filteredIndices.slice(start),
        hiddenCount: start,
      };
    }
    const start = Math.max(0, cappedLogs.length - tailLimit);
    const indices: number[] = [];
    for (let i = start; i < cappedLogs.length; i++) {
      indices.push(i);
    }
    return {
      indices,
      hiddenCount: start,
    };
  }, [cappedLogs.length, filteredIndices, tailLimit]);

  // Track scroll position to engage or disengage auto scroll pin
  const handleScroll = React.useCallback(() => {
    const el = parentRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom > 40) {
      if (isPinned) setIsPinned(false);
    } else {
      if (!isPinned) {
        setIsPinned(true);
        setUnreadCount(0);
      }
    }
  }, [isPinned]);

  // Reset scroll & unread state cleanly when logs are cleared (e.g., on task re-run),
  // and auto-scroll cleanly to bottom when new lines arrive while pinned.
  React.useEffect(() => {
    const prevCount = prevLogCountRef.current;
    prevLogCountRef.current = cappedLogs.length;
    const el = parentRef.current;

    if (cappedLogs.length === 0 || cappedLogs.length < prevCount) {
      setTailLimit(INITIAL_VISIBLE_TAIL);
      setIsPinned(true);
      setUnreadCount(0);
      if (el) {
        el.scrollTop = 0;
      }
      return;
    }

    const delta = Math.max(0, cappedLogs.length - prevCount);
    if (delta === 0) return;

    if (isPinned) {
      requestAnimationFrame(() => {
        if (parentRef.current) {
          parentRef.current.scrollTop = parentRef.current.scrollHeight;
        }
      });
    } else {
      setUnreadCount((prev) => prev + delta);
    }
  }, [cappedLogs.length, isPinned]);

  const scrollToBottom = React.useCallback(() => {
    setIsPinned(true);
    setUnreadCount(0);
    requestAnimationFrame(() => {
      if (parentRef.current) {
        parentRef.current.scrollTop = parentRef.current.scrollHeight;
      }
    });
  }, []);

  // Copy plain text to clipboard
  const handleCopy = React.useCallback(async () => {
    const linesToCopy =
      filteredIndices !== null
        ? filteredIndices.map((idx) => stripAnsi(cappedLogs[idx]))
        : cappedLogs.map((line) => stripAnsi(line));
    await navigator.clipboard.writeText(linesToCopy.join("\n"));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [cappedLogs, filteredIndices]);

  return (
    <div
      className={cn(
        "flex flex-col h-full min-w-0 rounded-xl border border-border bg-stone-950 font-mono text-xs overflow-hidden shadow-sm",
        className
      )}
    >
      {/* Responsive Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-2.5 border-b border-border bg-stone-900/60 backdrop-blur">
        <div className="flex items-center gap-2 min-w-0">
          <Terminal className="h-4 w-4 text-signal-400 shrink-0" />
          <span className="font-semibold text-stone-200 truncate">{title}</span>
          {isStreaming && (
            <span className="flex items-center gap-1.5 text-[10px] text-signal-400 font-mono px-2 py-0.5 rounded-full bg-signal-500/10 border border-signal-500/20 shrink-0">
              <span className="h-1.5 w-1.5 rounded-full bg-signal-400 animate-pulse" />
              Live
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {/* Search bar */}
          <div className="relative flex-1 sm:flex-none sm:w-52 md:w-60 min-w-[140px]">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-stone-500" />
            <Input
              type="text"
              placeholder="Search logs..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="h-7 pl-8 pr-2 text-xs bg-stone-900/80 border-stone-800 text-stone-200"
            />
          </div>

          {/* Line wrap toggle */}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setWrapLines((v) => !v)}
            aria-pressed={wrapLines}
            className={cn(
              "h-7 px-2 text-xs hover:bg-stone-800",
              wrapLines
                ? "text-signal-300 bg-signal-500/10"
                : "text-stone-400 hover:text-stone-100"
            )}
            title={wrapLines ? "Disable line wrapping" : "Wrap long lines"}
          >
            <WrapText className="h-3.5 w-3.5 sm:mr-1" />
            <span className="hidden md:inline">
              {wrapLines ? "Wrap" : "No Wrap"}
            </span>
          </Button>

          {/* Copy button */}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleCopy}
            className="h-7 px-2.5 text-xs text-stone-400 hover:text-stone-100 hover:bg-stone-800"
            title="Copy clean log lines"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-signal-400 mr-1" />
                <span className="text-signal-400">Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 mr-1" />
                <span>Copy</span>
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Scrollable Terminal Log Canvas (normal flow, zero overlapping lines) */}
      <div
        ref={parentRef}
        onScroll={handleScroll}
        className="flex-1 overflow-auto py-2 text-stone-300 relative select-text min-h-[260px]"
      >
        {totalMatchingCount === 0 ? (
          <div className="flex items-center justify-center h-full text-stone-500 italic py-12 px-4 text-center">
            {searchQuery
              ? "No matching log lines found"
              : "Waiting for log stream..."}
          </div>
        ) : (
          <div className="flex flex-col min-w-0">
            {visibleSlice.hiddenCount > 0 && (
              <div className="px-3 pb-2">
                <button
                  type="button"
                  onClick={() => setTailLimit((prev) => prev + LOAD_MORE_STEP)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-stone-800 bg-stone-900/70 px-2.5 py-1 text-[11px] text-stone-300 hover:bg-stone-800 transition-colors cursor-pointer"
                >
                  <ChevronUp className="h-3 w-3" />
                  Load earlier lines ({visibleSlice.hiddenCount} hidden)
                </button>
              </div>
            )}

            {visibleSlice.indices.map((originalIndex) => {
              const rawLine = cappedLogs[originalIndex] || "";
              const plain = stripAnsi(rawLine);
              const accentClass = getLineAccentClass(plain);

              return (
                <div
                  key={originalIndex}
                  className={cn(
                    "flex items-start gap-2 sm:gap-3 px-2 sm:px-3 py-[3px] border-l-2 hover:bg-stone-900/60 transition-colors font-mono text-[11px] sm:text-xs leading-[1.55]",
                    accentClass
                  )}
                >
                  <span className="w-9 sm:w-11 shrink-0 select-none text-right tabular-nums text-stone-600 text-[10px] sm:text-[11px] pt-[1px]">
                    {originalIndex + 1}
                  </span>
                  <span
                    className={cn(
                      "flex-1 min-w-0",
                      wrapLines
                        ? "whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
                        : "whitespace-pre"
                    )}
                  >
                    {rawLine ? <Ansi>{rawLine}</Ansi> : " "}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* Floating scroll to bottom button when unpinned */}
        {!isPinned && totalMatchingCount > 0 && (
          <button
            onClick={scrollToBottom}
            type="button"
            className="sticky bottom-3 float-right mr-3 z-10 flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-signal-500/20 border border-signal-500/40 text-signal-300 shadow-lg text-xs font-medium hover:bg-signal-500/30 transition-all"
          >
            <ArrowDown className="h-3.5 w-3.5" />
            <span>Scroll to bottom</span>
            {unreadCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-signal-500 text-stone-950 text-[10px] font-bold">
                +{unreadCount}
              </span>
            )}
          </button>
        )}
      </div>

      {/* Responsive Terminal Footer Info */}
      <div className="px-3 sm:px-4 py-1.5 border-t border-stone-800 bg-stone-900/40 flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-500">
        <span>
          {visibleSlice.hiddenCount > 0
            ? `Showing ${visibleSlice.indices.length} of ${totalMatchingCount} lines`
            : `Showing ${totalMatchingCount} ${totalMatchingCount === 1 ? "line" : "lines"}`}
          {filteredIndices !== null && ` (filtered from ${cappedLogs.length})`}
        </span>
        <span className="flex items-center gap-3">
          <span>Auto scroll: {isPinned ? "Locked" : "Paused"}</span>
          <span>
            Buffer: {cappedLogs.length}/{MAX_RING_BUFFER_LINES}
          </span>
        </span>
      </div>
    </div>
  );
}
