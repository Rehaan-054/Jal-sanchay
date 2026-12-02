import React, { useEffect, useRef, useState } from "react";
import { Bot, RotateCcw, Send, X } from "lucide-react";
import { analyzeRag, chatRag } from "../../services/api";

function FormattedText({ text }) {
  const parts = String(text || "").split(/(\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((part, idx) => {
        if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
          return (
            <strong key={idx} className="font-semibold">
              {part.slice(2, -2)}
            </strong>
          );
        }
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      })}
    </>
  );
}

export default function DemoCurveAssistant({
  open,
  onClose,
  activePond,
  timeseries,
  seriesStats,
  filters,
  compareYears = [],
  compareSeriesMap = {},
}) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isAnalyzed, setIsAnalyzed] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [analyzeError, setAnalyzeError] = useState(null);
  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);

  const rawData = Array.isArray(timeseries) ? timeseries : [];
  const selectedPoint = activePond?.centroid || null;

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isSending]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const analyzeData = async () => {
    if (rawData.length === 0) return;
    setIsAnalyzing(true);
    setAnalyzeError(null);

    try {
      const responseJson = await analyzeRag({
        data: rawData,
        location: selectedPoint,
        dateRange: filters ? `${filters.start_date} to ${filters.end_date}` : undefined,
        compareYears,
      });

      if (!responseJson.success) {
        throw new Error(responseJson.error || "Analysis failed");
      }

      const analysis = responseJson.analysis || {};
      const greeting =
        analysis.summary ||
        `Indexed ${rawData.length} Sentinel-2 observations. Ask about peak/low dates, seasonal cycles, decline windows, anomalies, or pond moisture proxies.`;

      setIsAnalyzed(true);
      setMessages([{ role: "assistant", text: greeting }]);
      setTimeout(() => inputRef.current?.focus(), 60);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Analysis connection error";
      setAnalyzeError(msg);
      setMessages([
        {
          role: "assistant",
          text: `Could not connect to the analysis service.\n\nError: ${msg}`,
          isError: true,
        },
      ]);
    } finally {
      setIsAnalyzing(false);
    }
  };

  useEffect(() => {
    if (open && rawData.length > 0) {
      setIsAnalyzed(false);
      analyzeData();
    } else if (open && rawData.length === 0) {
      setIsAnalyzed(false);
      setAnalyzeError(null);
      setMessages([
        {
          role: "assistant",
          text: "Select an AOI or load Sentinel-2 observations first so Curve Analyst AI can inspect your time series.",
        },
      ]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, rawData.length, selectedPoint?.lat, selectedPoint?.lng]);

  const sendMessage = async (overrideText) => {
    const trimmed = (typeof overrideText === "string" ? overrideText : input).trim();
    if (!trimmed || isSending || rawData.length === 0) return;

    setMessages((prev) => [...prev, { role: "user", text: trimmed }]);
    if (typeof overrideText !== "string") setInput("");
    setIsSending(true);

    try {
      const compareSeriesPayload = {};
      compareYears.forEach((yr) => {
        if (Array.isArray(compareSeriesMap[yr])) {
          compareSeriesPayload[yr] = compareSeriesMap[yr];
        }
      });

      const responseJson = await chatRag({
        question: trimmed,
        context: {
          curve: rawData,
          stats: seriesStats?.ndvi || null,
          location: selectedPoint,
          dateRange: filters ? `${filters.start_date} to ${filters.end_date}` : undefined,
          compareYears,
          compareSeries: compareSeriesPayload,
          analysis: messages?.[0]?.text || "",
          history: messages.slice(-6).map((m) => ({ role: m.role, text: m.text })),
        },
      });

      if (!responseJson.success) {
        throw new Error(responseJson.error || "Chat request failed");
      }

      let reply = responseJson.answer;
      if (typeof reply === "object") {
        reply = reply.answer || JSON.stringify(reply);
      }

      setMessages((prev) => [...prev, { role: "assistant", text: reply }]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Chat error";
      setMessages((prev) => [
        ...prev,
        { role: "assistant", text: `Error: ${msg}`, isError: true },
      ]);
    } finally {
      setIsSending(false);
    }
  };

  if (!open) return null;

  const quickPrompts = [
    "Peak & lowest NDVI dates?",
    "Seasonal behavior (Kharif vs Rabi)?",
    "Vegetation decline & anomalies?",
    "NDWI & NSMI water proxy trends?",
    ...(compareYears.length > 0 ? ["Compare selected years ΔNDVI?"] : []),
  ];

  return (
    <aside
      aria-label="Curve Analyst AI Assistant"
      className="no-print fixed bottom-4 right-4 z-[1050] w-[410px] max-w-[calc(100vw-2rem)] h-[540px] max-h-[calc(100vh-5rem)] rounded-xl border border-slate-300 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] shadow-2xl flex flex-col overflow-hidden animate-sheetUp"
    >
      {/* Header matching ChartModal ChatbotPanel */}
      <div className="px-4 py-3 bg-[#061b32] text-white flex items-center justify-between gap-2 shrink-0 border-b border-white/10">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-white/15 flex items-center justify-center text-[#bdeec8] shrink-0">
            <Bot className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div
              className="text-white font-bold text-sm leading-tight truncate"
              style={{ fontFamily: "Georgia, serif" }}
            >
              Curve Analyst AI
            </div>
            <div className="text-[#bce5e5] text-[11px] font-mono tabular-nums truncate">
              {isAnalyzing
                ? "Analyzing curve..."
                : isAnalyzed
                  ? `${rawData.length} pts${selectedPoint ? ` · ${selectedPoint.lat.toFixed(3)}°N` : ""}`
                  : analyzeError
                    ? "Connection error"
                    : rawData.length > 0
                      ? "Ready"
                      : "Waiting for observations"}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={analyzeData}
            disabled={isAnalyzing || rawData.length === 0}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/25 text-white border border-white/20 cursor-pointer disabled:opacity-40 transition-colors"
            title="Reset & re-analyze curve"
            aria-label="Reset conversation"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${isAnalyzing ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-red-600 text-white border border-white/20 text-xs font-semibold cursor-pointer transition-colors"
            aria-label="Close AI chat"
          >
            <X className="w-3.5 h-3.5" />
            <span>Close</span>
          </button>
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5 bg-[#f4f8f7] dark:bg-[#07111e]">
        {isAnalyzing && messages.length === 0 && (
          <div className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] px-3.5 py-2.5 text-xs text-[#0b4d78] dark:text-[#7dd3fc] font-medium">
            Analyzing curve metrics...
          </div>
        )}

        {messages.map((msg, idx) => (
          <div
            key={idx}
            className={`flex items-start gap-2 ${msg.role === "user" ? "flex-row-reverse" : "flex-row"}`}
          >
            {msg.role === "assistant" && (
              <div className="w-7 h-7 rounded-lg bg-[#061b32] text-[#bdeec8] flex items-center justify-center shrink-0 mt-0.5">
                <Bot className="w-3.5 h-3.5" />
              </div>
            )}
            <div
              className={`max-w-[85%] px-3.5 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap break-words ${
                msg.role === "user"
                  ? "bg-[#061b32] dark:bg-[#0b4d78] text-white rounded-l-xl rounded-br-xl"
                  : msg.isError
                    ? "bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900 rounded-r-xl rounded-bl-xl"
                    : "bg-white dark:bg-[#0b192b] text-[#061b32] dark:text-slate-100 border border-slate-200 dark:border-[#1b324d] rounded-r-xl rounded-bl-xl"
              }`}
            >
              <FormattedText text={msg.text} />
            </div>
          </div>
        ))}

        {isSending && (
          <div className="text-xs text-[#0b4d78] dark:text-[#7dd3fc] font-medium px-2">
            Generating response...
          </div>
        )}

        {analyzeError && !isAnalyzing && (
          <div className="text-center pt-1">
            <button
              type="button"
              onClick={analyzeData}
              className="bg-white dark:bg-[#0b192b] border border-slate-300 dark:border-[#1b324d] rounded-lg px-3 py-1.5 text-xs text-[#0b4d78] dark:text-[#7dd3fc] font-semibold cursor-pointer"
            >
              Retry Connection
            </button>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Quick Prompts */}
      {isAnalyzed && (
        <div className="px-3 py-2 bg-white dark:bg-[#0b192b] border-t border-slate-200 dark:border-[#1b324d] flex gap-1.5 overflow-x-auto shrink-0">
          {quickPrompts.map((prompt) => (
            <button
              key={prompt}
              type="button"
              disabled={isSending}
              onClick={() => sendMessage(prompt)}
              className="px-2.5 py-1 rounded-md bg-[#f4f8f7] dark:bg-[#07111e] hover:bg-[#e6f2f8] dark:hover:bg-[#132944] border border-slate-200 dark:border-[#1b324d] text-[#061b32] dark:text-slate-200 text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
            >
              {prompt}
            </button>
          ))}
        </div>
      )}

      {/* Input Row */}
      <div className="px-3 py-2.5 border-t border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] flex gap-2 items-end shrink-0">
        <textarea
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              sendMessage();
            }
          }}
          placeholder={
            rawData.length === 0
              ? "Load satellite observations first..."
              : isAnalyzed
                ? "Ask about peaks, trends, seasons, or ponds..."
                : "Analyzing curve..."
          }
          disabled={!isAnalyzed || isSending || rawData.length === 0}
          rows={1}
          className="flex-1 resize-none border border-slate-300 dark:border-[#1b324d] focus:border-[#0b4d78] focus:outline-none rounded-lg px-3 py-2 text-xs text-[#061b32] dark:text-slate-100 bg-white dark:bg-[#07111e] disabled:opacity-50 leading-snug max-h-20 overflow-y-auto"
        />
        <button
          type="button"
          onClick={() => sendMessage()}
          disabled={!isAnalyzed || !input.trim() || isSending}
          className="w-9 h-9 rounded-lg bg-[#061b32] hover:bg-[#0b4d78] dark:bg-[#0b4d78] dark:hover:bg-[#0284c7] disabled:opacity-45 disabled:cursor-not-allowed text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          aria-label="Send message"
        >
          <Send className="w-4 h-4" />
        </button>
      </div>
    </aside>
  );
}
