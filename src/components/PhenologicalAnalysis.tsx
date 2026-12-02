import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { Link } from "react-router-dom";
import * as XLSX from "xlsx";
import {
  Chart as ChartJS,
  LineElement,
  LineController,
  BarElement,
  BarController,
  PointElement,
  ScatterController,
  CategoryScale,
  LinearScale,
  TimeScale,
  Legend,
  Tooltip,
  Filler,
  type ChartData,
  type ChartOptions,
} from "chart.js";
import "chartjs-adapter-date-fns";
import { Chart } from "react-chartjs-2";
import {
  ArrowLeft,
  Upload,
  FileSpreadsheet,
  FileText,
  Database,
  RotateCcw,
  TrendingUp,
  TrendingDown,
  Minus,
  Droplets,
  Sprout,
  CloudSun,
  Trees,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Send,
  CalendarRange,
  ArrowRight,
  Bot,
} from "lucide-react";
import { getTimeseries, getPhenologyImpactSummary } from "../services/api";

ChartJS.register(
  LineElement,
  LineController,
  BarElement,
  BarController,
  PointElement,
  ScatterController,
  CategoryScale,
  LinearScale,
  TimeScale,
  Legend,
  Tooltip,
  Filler
);

interface ParsedPoint {
  date: Date;
  ndvi: number | null;
  ndwi?: number | null;
  nsmi?: number | null;
  masked?: boolean;
}

interface ExportMeta {
  point?: { lat: number; lng: number };
  start_date?: string;
  end_date?: string;
  indexType?: string;
  compareYears?: Array<string | number>;
  compareSeriesMap?: Record<string, Array<Record<string, unknown>>>;
}

interface SeasonMetrics {
  pos: { x: number; y: number };
  sos: { x: number; y: number };
  eos: { x: number; y: number };
  mat: { x: number; y: number };
  sen: { x: number; y: number };
  sosDate: string;
  posDate: string;
  eosDate: string;
  sosDoy: number;
  posDoy: number;
  eosDoy: number;
  amp: number;
  los: number;
  auc: number;
  label: string;
}

function getDayOfYear(d: Date): number {
  const start = new Date(d.getFullYear(), 0, 0);
  const diff = d.getTime() - start.getTime();
  return Math.floor(diff / (1000 * 60 * 60 * 24));
}

function formatShortDate(ts: number): string {
  return new Date(ts).toISOString().split("T")[0];
}

function FormattedNarrative({ text }: { text: string }) {
  const lines = String(text || "").split("\n");
  return (
    <div className="space-y-2">
      {lines.map((line, lIdx) => {
        if (!line.trim()) return <div key={lIdx} className="h-1" />;
        const parts = line.split(/(\*\*[^*]+\*\*)/g);
        return (
          <p key={lIdx} className="m-0 text-sm leading-relaxed text-[#1e293b]">
            {parts.map((part, pIdx) =>
              part.startsWith("**") && part.endsWith("**") && part.length > 4 ? (
                <strong key={pIdx} className="font-semibold text-[#061b32]">
                  {part.slice(2, -2)}
                </strong>
              ) : (
                <React.Fragment key={pIdx}>{part}</React.Fragment>
              )
            )}
          </p>
        );
      })}
    </div>
  );
}

// --- Savitzky-Golay Algorithm ---
const SG_COEFFS: Record<number, { c: number[]; norm: number }> = {
  5: { c: [-3, 12, 17, 12, -3], norm: 35 },
  7: { c: [-2, 3, 6, 7, 6, 3, -2], norm: 21 },
  9: { c: [-21, 14, 39, 54, 59, 54, 39, 14, -21], norm: 231 },
  11: { c: [-36, 9, 44, 69, 84, 89, 84, 69, 44, 9, -36], norm: 429 },
  13: { c: [-11, 0, 9, 16, 21, 24, 25, 24, 21, 16, 9, 0, -11], norm: 143 },
  15: { c: [-78, -13, 42, 87, 122, 147, 162, 167, 162, 147, 122, 87, 42, -13, -78], norm: 1105 },
};

function applySavitzkyGolay(values: number[], windowSize: number): number[] {
  const cfg = SG_COEFFS[windowSize];
  if (!cfg || values.length < windowSize) return values;
  const { c, norm } = cfg;
  const half = Math.floor(windowSize / 2);
  const result = new Array<number>(values.length);
  for (let i = 0; i < values.length; i++) {
    if (i < half || i >= values.length - half) {
      result[i] = values[i];
      continue;
    }
    let sum = 0;
    for (let j = 0; j < windowSize; j++) {
      sum += c[j] * values[i - half + j];
    }
    result[i] = sum / norm;
  }
  return result;
}

// --- Multi-Season Phenology Extraction ---
function extractMultiSeasonPhenology(dates: Date[], sgValues: number[]): SeasonMetrics[] {
  const n = sgValues.length;
  const seasons: SeasonMetrics[] = [];
  const minPeakProminence = 0.08;
  const minDaysBetweenCycles = 50 * 24 * 60 * 60 * 1000;

  // 1. Find local maxima (Peaks)
  const peaks: number[] = [];
  for (let i = 2; i < n - 2; i++) {
    if (
      sgValues[i] >= sgValues[i - 1] &&
      sgValues[i] > sgValues[i + 1] &&
      sgValues[i] >= sgValues[i - 2] &&
      sgValues[i] > sgValues[i + 2]
    ) {
      peaks.push(i);
    }
  }

  // 2. Filter peaks by time distance (keeping strongest peak if two are closer than threshold)
  const validPeaks: number[] = [];
  for (const p of peaks) {
    if (
      validPeaks.length === 0 ||
      dates[p].getTime() - dates[validPeaks[validPeaks.length - 1]].getTime() > minDaysBetweenCycles
    ) {
      validPeaks.push(p);
    } else if (sgValues[p] > sgValues[validPeaks[validPeaks.length - 1]]) {
      validPeaks[validPeaks.length - 1] = p;
    }
  }

  // 3. Extract metrics per valid peak
  validPeaks.forEach((posIdx, idx) => {
    const startSearch = idx === 0 ? 0 : validPeaks[idx - 1];
    const endSearch = idx === validPeaks.length - 1 ? n - 1 : validPeaks[idx + 1];

    let baseLeftIdx = posIdx;
    for (let i = posIdx; i >= startSearch; i--) {
      if (sgValues[i] < sgValues[baseLeftIdx]) baseLeftIdx = i;
    }

    let baseRightIdx = posIdx;
    for (let i = posIdx; i <= endSearch; i++) {
      if (sgValues[i] < sgValues[baseRightIdx]) baseRightIdx = i;
    }

    const ampLeft = sgValues[posIdx] - sgValues[baseLeftIdx];
    const ampRight = sgValues[posIdx] - sgValues[baseRightIdx];

    if (ampLeft < minPeakProminence && ampRight < minPeakProminence) return;
    if (Math.min(ampLeft, ampRight) < 0.04) return;

    const amplitude = (ampLeft + ampRight) / 2;
    const tGreenup = sgValues[baseLeftIdx] + ampLeft * 0.2;
    const tMaturity = sgValues[baseLeftIdx] + ampLeft * 0.8;
    const tSenescence = sgValues[baseRightIdx] + ampRight * 0.8;
    const tDormancy = sgValues[baseRightIdx] + ampRight * 0.2;

    let guIdx = baseLeftIdx;
    let matIdx = posIdx;
    let senIdx = posIdx;
    let dorIdx = baseRightIdx;

    for (let i = baseLeftIdx; i <= posIdx; i++) {
      if (sgValues[i] >= tGreenup) {
        guIdx = i;
        break;
      }
    }
    for (let i = baseLeftIdx; i <= posIdx; i++) {
      if (sgValues[i] >= tMaturity) {
        matIdx = i;
        break;
      }
    }
    for (let i = posIdx; i <= baseRightIdx; i++) {
      if (sgValues[i] <= tSenescence) {
        senIdx = i;
        break;
      }
    }
    for (let i = posIdx; i <= baseRightIdx; i++) {
      if (sgValues[i] <= tDormancy) {
        dorIdx = i;
        break;
      }
    }

    const msPerDay = 1000 * 60 * 60 * 24;
    const los = Math.max(1, (dates[dorIdx].getTime() - dates[guIdx].getTime()) / msPerDay);
    let auc = 0;
    for (let i = guIdx; i <= dorIdx; i++) auc += sgValues[i];

    const posDateObj = dates[posIdx];
    const m = posDateObj.getMonth();
    const seasonTag = m >= 6 && m <= 10 ? "Kharif" : m >= 11 || m <= 2 ? "Rabi" : "Zaid";
    const cropYear = `${seasonTag} ${posDateObj.getFullYear()}`;

    seasons.push({
      pos: { x: posDateObj.getTime(), y: sgValues[posIdx] },
      sos: { x: dates[guIdx].getTime(), y: sgValues[guIdx] },
      eos: { x: dates[dorIdx].getTime(), y: sgValues[dorIdx] },
      mat: { x: dates[matIdx].getTime(), y: sgValues[matIdx] },
      sen: { x: dates[senIdx].getTime(), y: sgValues[senIdx] },
      sosDate: formatShortDate(dates[guIdx].getTime()),
      posDate: formatShortDate(posDateObj.getTime()),
      eosDate: formatShortDate(dates[dorIdx].getTime()),
      sosDoy: getDayOfYear(dates[guIdx]),
      posDoy: getDayOfYear(posDateObj),
      eosDoy: getDayOfYear(dates[dorIdx]),
      amp: parseFloat(amplitude.toFixed(3)),
      los: Math.round(los),
      auc: parseFloat(auc.toFixed(2)),
      label: cropYear,
    });
  });

  return seasons;
}

// --- Sample Data Generator (10 Years of Data to simulate 2015-2025) ---
function generateNoisySample(): Array<Record<string, string | number>> {
  const data: Array<Record<string, string | number>> = [];
  const baseDate = new Date("2015-06-01");
  for (let i = 0; i < 450; i++) {
    const date = new Date(baseDate);
    date.setDate(date.getDate() + i * 8);
    const improvementFactor = i / 450;
    const seasonal =
      0.15 +
      improvementFactor * 0.1 +
      (0.3 + improvementFactor * 0.2) * Math.sin((i / 45.6) * Math.PI * 2 - Math.PI / 2);

    let noise = (Math.random() - 0.5) * 0.12;
    if (Math.random() > 0.88) noise -= 0.2;

    data.push({
      "system:time_start": date.toISOString().split("T")[0],
      NDVI: Math.max(0.05, Number((seasonal + noise).toFixed(4))),
    });
  }
  return data;
}

function LayerToggleButton({
  active,
  color,
  label,
  onClick,
}: {
  active: boolean;
  color: string;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0b4d78] ${
        active
          ? "bg-white text-[#061b32] border-slate-300 shadow-xs"
          : "bg-slate-100/70 text-slate-500 border-transparent hover:text-slate-700 hover:bg-slate-100"
      }`}
    >
      <span
        aria-hidden="true"
        className="w-2.5 h-2.5 rounded-full shrink-0"
        style={{
          backgroundColor: active ? color : "#94a3b8",
        }}
      />
      <span>{label}</span>
    </button>
  );
}

export function PhenologicalAnalysis() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [parsedData, setParsedData] = useState<ParsedPoint[]>([]);
  const [ndviKey, setNdviKey] = useState("NDVI");
  const [sgWindow, setSgWindow] = useState(9);
  const [isDragging, setIsDragging] = useState(false);
  const [status, setStatus] = useState<{ msg: string; tone: "idle" | "ok" | "err" }>({
    msg: "Ready for data.",
    tone: "idle",
  });
  const [exportMeta, setExportMeta] = useState<ExportMeta | null>(null);

  // Layer visibility toggles matching HTML tasks
  const [smoothingLayers, setSmoothingLayers] = useState({ sg: true, raw: true });
  const [basicLayers, setBasicLayers] = useState({
    curve: true,
    pos: true,
    sos: true,
    eos: true,
  });
  const [advLayers, setAdvLayers] = useState({
    curve: true,
    greenup: true,
    maturity: true,
    senescence: true,
    dormancy: true,
  });
  const [aucAmpLayers, setAucAmpLayers] = useState({ auc: true, amp: true });
  const [losVisible, setLosVisible] = useState(true);

  // Interactive AI Impact Summary & Multi-year Expansion state
  const [focusLens, setFocusLens] = useState<
    "overview" | "phenology_shifts" | "water_sdg" | "data_gaps"
  >("overview");
  const [aiNarrative, setAiNarrative] = useState<string>("");
  const [aiSource, setAiSource] = useState<string>("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiQuestion, setAiQuestion] = useState("");
  const [expandingYears, setExpandingYears] = useState(false);
  const [isSimulatedDemo, setIsSimulatedDemo] = useState(false);

  const processData = useCallback(
    (rows: Array<Record<string, unknown>>, meta?: ExportMeta | null) => {
      if (!rows || rows.length === 0) {
        setStatus({ msg: "File is empty.", tone: "err" });
        return;
      }

      const keys = Object.keys(rows[0]);
      if (keys.length < 2) {
        setStatus({ msg: "Data must contain at least 2 columns.", tone: "err" });
        return;
      }

      const detectedNdviKey =
        keys.find((k) => k.toLowerCase() === "ndvi") ||
        keys.find((k) => k.toLowerCase().includes("ndvi")) ||
        keys[1];
      const detectedDateKey =
        keys.find((k) => k.toLowerCase().includes("date") || k.toLowerCase().includes("time")) ||
        keys.find((k) => k !== detectedNdviKey) ||
        keys[0];
      const detectedNdwiKey = keys.find((k) => k.toLowerCase() === "ndwi");
      const detectedNsmiKey = keys.find((k) => k.toLowerCase() === "nsmi");

      const validPoints: ParsedPoint[] = [];
      let nonNullCount = 0;
      rows.forEach((row) => {
        const rawDate = row[detectedDateKey];
        const parsedDate =
          rawDate instanceof Date ? rawDate : new Date(String(rawDate ?? ""));
        if (Number.isNaN(parsedDate.getTime())) return;

        const rawNdviVal = row[detectedNdviKey];
        const parsedNdvi =
          rawNdviVal === null || rawNdviVal === undefined || rawNdviVal === ""
            ? NaN
            : parseFloat(String(rawNdviVal));
        const parsedNdwi = detectedNdwiKey ? parseFloat(String(row[detectedNdwiKey] ?? "")) : NaN;
        const parsedNsmi = detectedNsmiKey ? parseFloat(String(row[detectedNsmiKey] ?? "")) : NaN;

        if (!Number.isNaN(parsedNdvi)) {
          nonNullCount++;
          validPoints.push({
            date: parsedDate,
            ndvi: parsedNdvi,
            ndwi: Number.isNaN(parsedNdwi) ? null : parsedNdwi,
            nsmi: Number.isNaN(parsedNsmi) ? null : parsedNsmi,
            masked: false,
          });
        } else {
          // Preserve missing / cloud-masked observation dates in raw series without inventing fill values
          validPoints.push({
            date: parsedDate,
            ndvi: null,
            ndwi: null,
            nsmi: null,
            masked: true,
          });
        }
      });

      if (nonNullCount === 0) {
        setStatus({ msg: "No valid Date & NDVI rows found in dataset.", tone: "err" });
        return;
      }

      validPoints.sort((a, b) => a.date.getTime() - b.date.getTime());
      setNdviKey(detectedNdviKey);
      setParsedData(validPoints);
      setExportMeta(meta ?? null);
      setIsSimulatedDemo(Boolean((meta as ExportMeta & { isSimulatedDemo?: boolean })?.isSimulatedDemo));
      setStatus({
        msg: (meta as ExportMeta & { isSimulatedDemo?: boolean })?.isSimulatedDemo
          ? `Loaded ${nonNullCount} SIMULATED DEMO observations (not real Sentinel-2 data).`
          : `Loaded ${nonNullCount} valid / ${validPoints.length} total records${meta?.point ? " from Indices dashboard" : ""}.`,
        tone: "ok",
      });
    },
    []
  );

  // Auto-load exported dataset from Indices tab if available (never auto-load simulated sample data)
  useEffect(() => {
    try {
      const rawExport = localStorage.getItem("exported_phenology_data");
      if (rawExport) {
        const parsed = JSON.parse(rawExport);
        if (Array.isArray(parsed?.data) && parsed.data.length > 0) {
          processData(parsed.data, {
            point: parsed.point,
            start_date: parsed.start_date,
            end_date: parsed.end_date,
            indexType: parsed.indexType,
            compareYears: parsed.compareYears,
            compareSeriesMap: parsed.compareSeriesMap,
          });
        }
      }
    } catch {
      // ignore invalid storage payload
    }
  }, [processData]);

  const handleFile = (file: File) => {
    setStatus({ msg: `Reading ${file.name}...`, tone: "idle" });
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const result = e.target?.result;
        if (!result) throw new Error("Empty buffer");
        const data = new Uint8Array(result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: "array", cellDates: true });
        const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet);
        processData(rows, null);
      } catch {
        setStatus({ msg: "Error reading file format.", tone: "err" });
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleDownloadExcelTemplate = () => {
    const sampleTemplate = [{ "system:time_start": "Jan 01, 2021", ndvi: 0.251 }];
    const ws = XLSX.utils.json_to_sheet(sampleTemplate);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Data");
    XLSX.writeFile(wb, "ndvi_template.xlsx");
  };

  const handleDownloadCsvTemplate = () => {
    const csv = 'system:time_start,ndvi\n"Jan 01, 2021",0.251\n';
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "ndvi_template.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleLoadSample = () => {
    processData(generateNoisySample(), { isSimulatedDemo: true } as ExportMeta);
  };

  const handleExpandExportedToMultiYear = async () => {
    const pt = exportMeta?.point || { lat: 17.025, lng: 81.85 };
    setExpandingYears(true);
    try {
      const json = await getTimeseries({
        point: pt,
        start_date: "2015-01-01",
        end_date: "2025-12-31",
        index_type: exportMeta?.indexType || "NDVI",
      });
      if (!json.success || !Array.isArray(json.data) || json.data.length === 0) {
        throw new Error(json.error || "No Sentinel-2 observations returned for 2015–2025.");
      }
      processData(json.data, {
        ...exportMeta,
        point: pt,
        start_date: "2015-01-01",
        end_date: "2025-12-31",
        indexType: exportMeta?.indexType || "NDVI",
      });
    } catch (err) {
      setStatus({
        msg: err instanceof Error ? err.message : "Failed to expand exported point via GEE backend.",
        tone: "err",
      });
    } finally {
      setExpandingYears(false);
    }
  };

  const handleReset = () => {
    localStorage.removeItem("exported_phenology_data");
    setParsedData([]);
    setExportMeta(null);
    setIsSimulatedDemo(false);
    setAiNarrative("");
    setStatus({ msg: "Ready for data.", tone: "idle" });
  };

  // --- Computed Series, Start-to-End Shifts, Moisture & Readiness ---
  const computed = useMemo(() => {
    if (parsedData.length === 0) return null;
    const validPoints = parsedData.filter(
      (d): d is ParsedPoint & { ndvi: number } => typeof d.ndvi === "number" && Number.isFinite(d.ndvi)
    );
    if (validPoints.length === 0) return null;

    const validDates = validPoints.map((d) => d.date);
    const validRawValues = validPoints.map((d) => d.ndvi);

    // Guard Savitzky-Golay smoothing & cycle extraction when valid unmasked observations are insufficient
    const availableWindows = [15, 13, 11, 9, 7, 5];
    const effectiveSgWindow =
      validPoints.length < 5
        ? 0
        : validPoints.length >= sgWindow
          ? sgWindow
          : availableWindows.find((w) => w <= validPoints.length) || 5;
    const insufficientObservations = validPoints.length < 5;

    const sgValues =
      effectiveSgWindow >= 5 ? applySavitzkyGolay(validRawValues, effectiveSgWindow) : validRawValues;

    // Raw trace keeps all dates including null masked periods (spanGaps: false)
    const rawData = parsedData.map((d) => ({ x: d.date.getTime(), y: d.ndvi }));
    const sgData =
      effectiveSgWindow >= 5
        ? validPoints.map((d, i) => ({ x: d.date.getTime(), y: sgValues[i] }))
        : [];
    const seasons = insufficientObservations
      ? []
      : extractMultiSeasonPhenology(validDates, sgValues);

    // Strict scientific raw statistics from unsmoothed valid observations ONLY
    const sortedRaw = [...validRawValues].sort((a, b) => a - b);
    const mid = Math.floor(sortedRaw.length / 2);
    const rawMedianNum =
      sortedRaw.length % 2 === 1 ? sortedRaw[mid] : (sortedRaw[mid - 1] + sortedRaw[mid]) / 2;
    const rawMeanNum = validRawValues.reduce((s, v) => s + v, 0) / validRawValues.length;
    const rawMinNum = sortedRaw[0];
    const rawMaxNum = sortedRaw[sortedRaw.length - 1];
    const maskedObsCount = parsedData.length - validPoints.length;

    const peakNdvi = Math.max(...sgValues).toFixed(3);
    const avgAmp = seasons.length
      ? (seasons.reduce((s, c) => s + c.amp, 0) / seasons.length).toFixed(3)
      : "--";
    const avgLos = seasons.length
      ? Math.round(seasons.reduce((s, c) => s + c.los, 0) / seasons.length)
      : "--";
    const avgAuc = seasons.length
      ? (seasons.reduce((s, c) => s + c.auc, 0) / seasons.length).toFixed(2)
      : "--";

    // Moisture co-variables from Indices export
    const ndwiVals = validPoints.map((p) => p.ndwi).filter((v): v is number => typeof v === "number");
    const nsmiVals = validPoints.map((p) => p.nsmi).filter((v): v is number => typeof v === "number");
    const moistureSummary = {
      meanNdwi: ndwiVals.length
        ? (ndwiVals.reduce((a, b) => a + b, 0) / ndwiVals.length).toFixed(3)
        : null,
      meanNsmi: nsmiVals.length
        ? (nsmiVals.reduce((a, b) => a + b, 0) / nsmiVals.length).toFixed(3)
        : null,
    };

    // Visible Start-to-End (First Cycle vs Final Cycle) Differences of SOS, POS, EOS
    let startToEndDiff = null as null | {
      firstLabel: string;
      lastLabel: string;
      firstSosDate: string;
      lastSosDate: string;
      sosDoyDeltaDays: number;
      sosNdviDelta: string;
      firstPosDate: string;
      lastPosDate: string;
      posDoyDeltaDays: number;
      posNdviDelta: string;
      firstEosDate: string;
      lastEosDate: string;
      eosDoyDeltaDays: number;
      eosNdviDelta: string;
      losDeltaDays: number;
      ampDelta: string;
      aucDelta: string;
      aucPctChange: string;
    };

    if (seasons.length >= 2) {
      const first = seasons[0];
      const last = seasons[seasons.length - 1];
      const cyclicDoyDelta = (d2: number, d1: number) => {
        let diff = d2 - d1;
        if (diff > 182) diff -= 365;
        if (diff < -182) diff += 365;
        return diff;
      };
      const aucPct = first.auc !== 0 ? ((last.auc - first.auc) / first.auc) * 100 : 0;

      startToEndDiff = {
        firstLabel: first.label,
        lastLabel: last.label,
        firstSosDate: first.sosDate,
        lastSosDate: last.sosDate,
        sosDoyDeltaDays: cyclicDoyDelta(last.sosDoy, first.sosDoy),
        sosNdviDelta: (last.sos.y - first.sos.y).toFixed(3),
        firstPosDate: first.posDate,
        lastPosDate: last.posDate,
        posDoyDeltaDays: cyclicDoyDelta(last.posDoy, first.posDoy),
        posNdviDelta: (last.pos.y - first.pos.y).toFixed(3),
        firstEosDate: first.eosDate,
        lastEosDate: last.eosDate,
        eosDoyDeltaDays: cyclicDoyDelta(last.eosDoy, first.eosDoy),
        eosNdviDelta: (last.eos.y - first.eos.y).toFixed(3),
        losDeltaDays: last.los - first.los,
        ampDelta: (last.amp - first.amp).toFixed(3),
        aucDelta: (last.auc - first.auc).toFixed(2),
        aucPctChange: aucPct.toFixed(1),
      };
    }

    const spanDays =
      (parsedData[parsedData.length - 1].date.getTime() - parsedData[0].date.getTime()) /
      (1000 * 60 * 60 * 24);
    const readiness = {
      hasMultiYear: seasons.length >= 3,
      hasStartEndPair: seasons.length >= 2,
      hasHighCadence: validPoints.length >= 24 && spanDays / validPoints.length <= 24,
      hasMoisture: nsmiVals.length > 0 || ndwiVals.length > 0,
      cyclesCount: seasons.length,
      spanYears: (spanDays / 365).toFixed(1),
    };

    const dateRangeLabel = `${formatShortDate(parsedData[0].date.getTime())} to ${formatShortDate(
      parsedData[parsedData.length - 1].date.getTime()
    )}`;

    return {
      rawData,
      sgData,
      seasons,
      insufficientObservations,
      effectiveSgWindow,
      summaryStats: {
        peakNdvi,
        avgAmp,
        avgLos,
        avgAuc,
        rawMean: rawMeanNum.toFixed(4),
        rawMedian: rawMedianNum.toFixed(4),
        rawMin: rawMinNum.toFixed(4),
        rawMax: rawMaxNum.toFixed(4),
        validObsCount: validPoints.length,
        maskedObsCount,
      },
      startToEndDiff,
      moistureSummary,
      readiness,
      dateRangeLabel,
    };
  }, [parsedData, sgWindow]);

  // --- AI Impact Narrative Evaluation (local quantitative status for SDG metrics) ---
  const impactAnalysis = useMemo(() => {
    if (!computed) return null;
    const seasons = computed.seasons;
    if (seasons.length < 3) {
      return { status: "insufficient" as const, seasonsCount: seasons.length };
    }
    const half = Math.floor(seasons.length / 2);
    const earlySeasons = seasons.slice(0, half);
    const recentSeasons = seasons.slice(half);
    const avgAucEarly =
      earlySeasons.reduce((sum, s) => sum + s.auc, 0) / earlySeasons.length;
    const avgAucRecent =
      recentSeasons.reduce((sum, s) => sum + s.auc, 0) / recentSeasons.length;
    const percentChange = ((avgAucRecent - avgAucEarly) / avgAucEarly) * 100;

    return {
      status:
        percentChange > 3
          ? ("improvement" as const)
          : percentChange >= -3
          ? ("stable" as const)
          : ("decline" as const),
      percentChange,
      earlyRange: `${earlySeasons[0].label}–${earlySeasons[earlySeasons.length - 1].label}`,
      recentRange: `${recentSeasons[0].label}–${recentSeasons[recentSeasons.length - 1].label}`,
    };
  }, [computed]);

  const fetchAiImpactSummary = useCallback(
    async (lensOverride?: typeof focusLens, questionOverride?: string) => {
      if (!computed) return;
      const activeLens = lensOverride || focusLens;
      setAiLoading(true);
      try {
        const json = await getPhenologyImpactSummary({
          exportMeta: exportMeta
            ? {
                point: exportMeta.point,
                start_date: exportMeta.start_date,
                end_date: exportMeta.end_date,
                indexType: exportMeta.indexType,
              }
            : null,
          summaryStats: computed.summaryStats,
          seasons: computed.seasons.map((s) => ({
            label: s.label,
            sosDate: s.sosDate,
            posDate: s.posDate,
            eosDate: s.eosDate,
            sosNdvi: s.sos.y.toFixed(3),
            posNdvi: s.pos.y.toFixed(3),
            eosNdvi: s.eos.y.toFixed(3),
            los: s.los,
            amp: s.amp,
            auc: s.auc,
          })),
          startToEndDiff: computed.startToEndDiff,
          readiness: computed.readiness,
          focusLens: activeLens,
          customQuestion: questionOverride || "",
          rawCount: parsedData.length,
          dateRangeLabel: computed.dateRangeLabel,
          moistureSummary: computed.moistureSummary,
        });
        if (json.success && json.narrative) {
          setAiNarrative(json.narrative);
          setAiSource(json.source || "telemetry-synthesizer");
        }
      } catch {
        setAiNarrative("Unable to reach AI impact evaluation service.");
      } finally {
        setAiLoading(false);
      }
    },
    [computed, exportMeta, focusLens, parsedData.length]
  );

  // Automatically generate AI narrative when dataset or smoothing changes
  useEffect(() => {
    if (computed) {
      fetchAiImpactSummary(focusLens, "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parsedData, sgWindow]);

  // --- Chart.js Shared Options (Jal Sanchay Light Institutional Theme) ---
  const sharedTimeOptions: ChartOptions = useMemo(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: { mode: "index", intersect: false },
      },
      interaction: { mode: "index", intersect: false },
      scales: {
        x: {
          type: "time",
          time: { displayFormats: { month: "MMM yyyy" } },
          grid: { color: "#e2e8f0" },
          ticks: {
            color: "#475569",
            font: { family: "'JetBrains Mono', monospace", size: 11 },
          },
          title: {
            display: true,
            text: "Date",
            color: "#64748b",
            font: { size: 11, weight: 600 },
          },
        },
        y: {
          grid: { color: "#e2e8f0" },
          ticks: {
            color: "#475569",
            font: { family: "'JetBrains Mono', monospace", size: 11 },
          },
          title: {
            display: true,
            text: "NDVI (Unitless)",
            color: "#64748b",
            font: { size: 11, weight: 600 },
          },
        },
      },
    }),
    []
  );

  const scatterHoverOptions: ChartOptions = useMemo(
    () => ({
      ...sharedTimeOptions,
      plugins: {
        legend: { display: false },
        tooltip: { mode: "nearest", intersect: true },
      },
    }),
    [sharedTimeOptions]
  );

  return (
    <div
      className="min-h-[calc(100vh-70px)] bg-[#f4f8f7] text-[#061b32] pb-16"
      style={{ fontFamily: "'Plus Jakarta Sans', Arial, sans-serif" }}
    >
      <div className="max-w-[1240px] mx-auto px-5 sm:px-8 pt-8">
        {/* Top Header */}
        <header className="flex flex-col xl:flex-row xl:items-end justify-between gap-6 border-b border-slate-200 pb-6 mb-7">
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-2.5 mb-2.5 text-xs">
              <Link
                to="/dashboard"
                className="inline-flex items-center gap-1.5 font-semibold text-[#0b4d78] hover:text-[#061b32] transition-colors whitespace-nowrap"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Indices Dashboard</span>
              </Link>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span className="font-medium text-[#536878]">
                Agri-Intelligence &amp; Phenology Workspace
              </span>
            </div>

            <h1
              className="text-2xl sm:text-[2rem] font-bold text-[#061b32] m-0 leading-tight tracking-tight"
              style={{ fontFamily: "Georgia, serif", textWrap: "balance" }}
            >
              Universal NDVI Multi-Cycle Phenology
            </h1>
            <p className="text-sm text-[#536878] mt-2 leading-relaxed m-0">
              Upload a 2-column dataset or inspect exported Indices series. Applies Savitzky-Golay
              filtering and extracts multi-season PhenoFit stages, AUC, Amplitude, LOS, and SDG
              impact narratives.
            </p>

            {exportMeta && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-[#0b4d78] font-medium tabular-nums">
                <span>Active Export: {exportMeta.indexType || "NDVI"}</span>
                {exportMeta.point && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {exportMeta.point.lat.toFixed(4)}°N, {exportMeta.point.lng.toFixed(4)}°E
                    </span>
                  </>
                )}
                {exportMeta.start_date && exportMeta.end_date && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {exportMeta.start_date} to {exportMeta.end_date}
                    </span>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Upload & Sample Action Cluster */}
          <div className="flex flex-col items-start xl:items-end gap-2.5 shrink-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <div
                role="button"
                tabIndex={0}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragEnter={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  if (e.dataTransfer.files?.[0]) {
                    handleFile(e.dataTransfer.files[0]);
                  }
                }}
                className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-dashed text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                  isDragging
                    ? "border-[#0b4d78] bg-[#e6f2f8] text-[#061b32]"
                    : "border-slate-300 bg-white text-[#536878] hover:border-[#0b4d78] hover:text-[#061b32]"
                }`}
              >
                <Upload className="w-4 h-4 text-[#0b4d78]" />
                <span>Drop .xlsx / .csv</span>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleFile(file);
                  e.target.value = "";
                }}
              />

              <button
                type="button"
                onClick={handleLoadSample}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#061b32] hover:bg-[#0b4d78] text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer shadow-xs"
                title="Load mathematically generated demonstration series (NOT real satellite data)"
              >
                <Database className="w-3.5 h-3.5" />
                <span>Load Simulated Demo Data</span>
              </button>

              {parsedData.length > 0 && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-600 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
                  title="Clear current dataset"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs text-[#536878]">
              <span>Format Templates:</span>
              <button
                type="button"
                onClick={handleDownloadExcelTemplate}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:border-[#0b4d78] hover:text-[#061b32] text-xs font-medium transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-[#2d9b6f]" />
                <span>Excel (.xlsx)</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadCsvTemplate}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:border-[#0b4d78] hover:text-[#061b32] text-xs font-medium transition-colors cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5 text-[#0b4d78]" />
                <span>CSV (.csv)</span>
              </button>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span
                className={`font-mono text-xs tabular-nums ${
                  status.tone === "ok"
                    ? "text-[#059669] font-semibold"
                    : status.tone === "err"
                    ? "text-red-600 font-semibold"
                    : "text-[#536878]"
                }`}
              >
                {status.msg}
              </span>
            </div>
          </div>
        </header>

        {/* Empty State / Format Requirements Panel */}
        {!computed && (
          <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-xs">
            <h2 className="text-lg font-semibold text-[#061b32] m-0">
              Format Requirements (2 Columns)
            </h2>
            <p className="text-xs text-[#536878] mt-1 mb-4">
              Headers do not have to match verbatim. The parser auto-detects the Date and NDVI
              columns, or you can click Load Sample Multi-Year Data above.
            </p>
            <div className="overflow-x-auto max-w-md">
              <table className="w-full border-collapse text-xs font-mono tabular-nums">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="text-left py-2 px-3 font-semibold uppercase tracking-wide">
                      system:time_start
                    </th>
                    <th className="text-left py-2 px-3 font-semibold uppercase tracking-wide text-[#059669]">
                      NDVI
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b border-slate-100">
                    <td className="py-2 px-3 text-[#061b32]">Jan 15, 2021</td>
                    <td className="py-2 px-3 text-[#059669] font-medium">0.151</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 text-[#061b32]">Feb 02, 2021</td>
                    <td className="py-2 px-3 text-[#059669] font-medium">0.182</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Explicit Banner when Simulated Demo Data is Loaded */}
        {isSimulatedDemo && (
          <div className="mb-6 bg-amber-50 border-2 border-amber-400 rounded-xl p-4 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-900 leading-relaxed">
              <strong className="text-sm font-bold block">
                SIMULATED DEMO DATA — NOT REAL SENTINEL-2 OBSERVATIONS
              </strong>
              <span>
                You are inspecting mathematically generated sample values for algorithm demonstration.
                Export real Google Earth Engine observations from the Indices dashboard or upload a
                Sentinel-2 CSV/XLSX dataset for genuine analysis.
              </span>
            </div>
          </div>
        )}

        {/* Analysis Tasks 1 - 5 */}
        {computed && (
          <div className="space-y-6">
            {computed.insufficientObservations && (
              <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 flex items-start gap-2.5 text-xs text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>
                  Insufficient unmasked observations ({computed.summaryStats.validObsCount} valid,{" "}
                  {computed.summaryStats.maskedObsCount} cloud-masked) to run Savitzky-Golay smoothing
                  or extract SOS/POS/EOS phenological cycles (minimum 5 valid observations required).
                  Raw statistics below remain strictly accurate.
                </span>
              </div>
            )}
            {/* Summary Metrics Strip (Scientific Raw Statistics vs. SG Smoothed Phenology) */}
            <section className="space-y-3">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
                  <div className="text-xs font-medium text-[#536878]">Crop Cycles Detected</div>
                  <div className="text-2xl font-bold text-[#061b32] mt-1.5 font-mono tabular-nums">
                    {computed.seasons.length}
                  </div>
                  <div className="text-xs text-[#536878] mt-1 tabular-nums">
                    {computed.summaryStats.validObsCount} valid / {parsedData.length} dates (
                    {computed.summaryStats.maskedObsCount} masked)
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
                  <div className="text-xs font-medium text-[#536878]">Peak Smoothed NDVI</div>
                  <div className="text-2xl font-bold text-[#059669] mt-1.5 font-mono tabular-nums">
                    {computed.summaryStats.peakNdvi}
                  </div>
                  <div className="text-xs text-[#536878] mt-1">Savitzky-Golay filtered</div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
                  <div className="text-xs font-medium text-[#536878]">Mean Amplitude &amp; LOS</div>
                  <div className="text-2xl font-bold text-[#0b4d78] mt-1.5 font-mono tabular-nums">
                    {computed.summaryStats.avgAmp}
                  </div>
                  <div className="text-xs text-[#536878] mt-1 tabular-nums">
                    Avg LOS: {computed.summaryStats.avgLos} days
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
                  <div className="text-xs font-medium text-[#536878]">Mean Seasonal AUC</div>
                  <div className="text-2xl font-bold text-[#061b32] mt-1.5 font-mono tabular-nums">
                    {computed.summaryStats.avgAuc}
                  </div>
                  <div className="text-xs text-[#536878] mt-1">Biomass proxy integral</div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs font-mono tabular-nums">
                <div>
                  <span className="font-sans text-[#536878] block text-[11px]">Raw Mean NDVI</span>
                  <strong className="text-[#061b32] text-sm">{computed.summaryStats.rawMean}</strong>
                </div>
                <div>
                  <span className="font-sans text-[#536878] block text-[11px]">Raw Median NDVI</span>
                  <strong className="text-[#0b4d78] text-sm">{computed.summaryStats.rawMedian}</strong>
                </div>
                <div>
                  <span className="font-sans text-[#536878] block text-[11px]">Raw Min / Max</span>
                  <strong className="text-[#061b32] text-sm">
                    {computed.summaryStats.rawMin} / {computed.summaryStats.rawMax}
                  </strong>
                </div>
                <div>
                  <span className="font-sans text-[#536878] block text-[11px]">Valid Observations</span>
                  <strong className="text-[#059669] text-sm">{computed.summaryStats.validObsCount}</strong>
                </div>
                <div>
                  <span className="font-sans text-[#536878] block text-[11px]">Missing / Cloud Masked</span>
                  <strong className="text-amber-700 text-sm">{computed.summaryStats.maskedObsCount}</strong>
                </div>
              </div>
            </section>

            {/* Interactive AI-Based Auto-Generated Impact Summary & SDG Alignment */}
            <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 shadow-xs">
              <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
                <div>
                  <h2 className="text-lg font-semibold text-[#061b32] m-0 leading-snug">
                    Auto-Generated Impact Summary &amp; SDG Alignment
                  </h2>
                  <p className="text-xs text-[#536878] mt-1 mb-0 leading-relaxed">
                    Interactive AI evaluation tailored to the{" "}
                    {exportMeta?.point
                      ? `exported point (${exportMeta.point.lat.toFixed(4)}°N, ${exportMeta.point.lng.toFixed(4)}°E)`
                      : "loaded dataset"}
                    , inspecting seasonal SOS/POS/EOS progression, readiness prerequisites, and SDG alignment.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {exportMeta?.point && !computed.readiness.hasMultiYear && (
                    <button
                      type="button"
                      onClick={handleExpandExportedToMultiYear}
                      disabled={expandingYears}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#059669] hover:bg-[#047857] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {expandingYears ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CalendarRange className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {expandingYears
                          ? "Fetching 2015–2025..."
                          : "Expand Exported Point to 2015–2025"}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => fetchAiImpactSummary(focusLens, "")}
                    disabled={aiLoading}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:border-[#0b4d78] text-[#061b32] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${aiLoading ? "animate-spin" : ""}`} />
                    <span>Regenerate Summary</span>
                  </button>
                </div>
              </div>

              {/* Data Readiness & Prerequisite Detector */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 mb-4">
                <div className="bg-[#f4f8f7] border border-slate-200 rounded-lg px-3 py-2.5 flex items-start gap-2">
                  {computed.readiness.hasMultiYear ? (
                    <CheckCircle2 className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  )}
                  <div className="text-xs leading-snug">
                    <div className="font-semibold text-[#061b32]">Multi-Year Span</div>
                    <div className="text-[#536878] tabular-nums mt-0.5">
                      {computed.readiness.cyclesCount} cycles ({computed.readiness.spanYears} yrs ·
                      need ≥3)
                    </div>
                  </div>
                </div>

                <div className="bg-[#f4f8f7] border border-slate-200 rounded-lg px-3 py-2.5 flex items-start gap-2">
                  {computed.readiness.hasHighCadence ? (
                    <CheckCircle2 className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  )}
                  <div className="text-xs leading-snug">
                    <div className="font-semibold text-[#061b32]">Observation Cadence</div>
                    <div className="text-[#536878] tabular-nums mt-0.5">
                      {parsedData.length} scenes loaded (need ≥24)
                    </div>
                  </div>
                </div>

                <div className="bg-[#f4f8f7] border border-slate-200 rounded-lg px-3 py-2.5 flex items-start gap-2">
                  {computed.readiness.hasStartEndPair ? (
                    <CheckCircle2 className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  )}
                  <div className="text-xs leading-snug">
                    <div className="font-semibold text-[#061b32]">SOS / POS / EOS Pairs</div>
                    <div className="text-[#536878] tabular-nums mt-0.5">
                      {computed.readiness.hasStartEndPair
                        ? "Start-to-End shift ready"
                        : "Need ≥2 cycles for diff"}
                    </div>
                  </div>
                </div>

                <div className="bg-[#f4f8f7] border border-slate-200 rounded-lg px-3 py-2.5 flex items-start gap-2">
                  {computed.readiness.hasMoisture ? (
                    <CheckCircle2 className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  )}
                  <div className="text-xs leading-snug">
                    <div className="font-semibold text-[#061b32]">Moisture Co-Variables</div>
                    <div className="text-[#536878] tabular-nums mt-0.5">
                      {computed.readiness.hasMoisture
                        ? `NSMI ${computed.moistureSummary.meanNsmi ?? "--"} · NDWI ${computed.moistureSummary.meanNdwi ?? "--"}`
                        : "Export from Indices for NSMI"}
                    </div>
                  </div>
                </div>
              </div>

              {/* Interactive Focus Lens Tabs */}
              <div className="flex flex-wrap items-center gap-1.5 mb-3">
                {[
                  { id: "overview", label: "Executive Summary" },
                  { id: "phenology_shifts", label: "SOS · POS · EOS Shifts" },
                  { id: "water_sdg", label: "Water & SDG Evidence" },
                  { id: "data_gaps", label: "Requirements & Gaps" },
                ].map((tab) => {
                  const active = focusLens === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setFocusLens(tab.id as typeof focusLens);
                        fetchAiImpactSummary(tab.id as typeof focusLens, "");
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-200 cursor-pointer border whitespace-nowrap ${
                        active
                          ? "bg-[#061b32] text-white border-[#061b32] shadow-xs"
                          : "bg-white text-[#536878] border-slate-200 hover:border-[#0b4d78] hover:text-[#061b32]"
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* AI Narrative Output + Interactive Follow-Up Bar */}
              <div className="bg-[#f4f8f7] border border-slate-200 rounded-xl p-5 space-y-4">
                {aiLoading ? (
                  <div className="flex items-center gap-2.5 text-sm text-[#536878] py-2">
                    <RefreshCw className="w-4 h-4 animate-spin text-[#0b4d78]" />
                    <span>Analyzing exported phenological shifts and SDG evidence...</span>
                  </div>
                ) : aiNarrative ? (
                  <div key={focusLens} className="animate-tabSwitch">
                    <FormattedNarrative text={aiNarrative} />
                  </div>
                ) : (
                  <div className="text-xs text-[#536878]">Generating impact evaluation...</div>
                )}

                {/* Ask AI about exported phenology */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!aiQuestion.trim() || aiLoading) return;
                    fetchAiImpactSummary(focusLens, aiQuestion.trim());
                  }}
                  className="flex flex-wrap sm:flex-nowrap items-center gap-2 pt-3 border-t border-slate-200"
                >
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#0b4d78] shrink-0">
                    <Bot className="w-4 h-4" />
                    <span>Ask AI:</span>
                  </div>
                  <input
                    type="text"
                    value={aiQuestion}
                    onChange={(e) => setAiQuestion(e.target.value)}
                    placeholder="Ask about SOS/POS/EOS changes, farm pond impact, or missing data..."
                    className="flex-1 min-w-[200px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-[#061b32] focus:outline-none focus:border-[#0b4d78]"
                  />
                  <button
                    type="submit"
                    disabled={aiLoading || !aiQuestion.trim()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#061b32] hover:bg-[#0b4d78] disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Analyze</span>
                  </button>
                </form>

                {/* Dynamic Telemetry-Grounded SDG Alignment Grid */}
                <div className="pt-4 border-t border-slate-200">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <h3 className="text-sm font-semibold text-[#061b32] m-0">
                      Sustainable Development Goals (SDGs) Alignment
                    </h3>
                    <span className="text-xs font-mono tabular-nums text-[#536878]">
                      {aiSource === "gemini-4-hydrogen" ? "Gemini AI Grounded" : "Telemetry Grounded"}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex items-start gap-2.5">
                      <Sprout className="w-4 h-4 text-[#dc2626] shrink-0 mt-0.5" />
                      <div className="text-xs leading-relaxed text-[#1e293b]">
                        <strong className="text-[#061b32]">SDG 2 · Zero Hunger:</strong> Mean
                        seasonal AUC is{" "}
                        <strong className="font-mono tabular-nums">
                          {computed.summaryStats.avgAuc}
                        </strong>{" "}
                        {computed.startToEndDiff
                          ? `(${Number(computed.startToEndDiff.aucPctChange) >= 0 ? "+" : ""}${computed.startToEndDiff.aucPctChange}% from ${computed.startToEndDiff.firstLabel} to ${computed.startToEndDiff.lastLabel}), quantifying crop biomass output.`
                          : "representing seasonal standing biomass productivity."}
                      </div>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex items-start gap-2.5">
                      <Droplets className="w-4 h-4 text-[#0284c7] shrink-0 mt-0.5" />
                      <div className="text-xs leading-relaxed text-[#1e293b]">
                        <strong className="text-[#061b32]">
                          SDG 6 · Clean Water &amp; Sanitation:
                        </strong>{" "}
                        {computed.moistureSummary.meanNsmi
                          ? `Mean 20m SWIR moisture index NSMI ${computed.moistureSummary.meanNsmi} (proxy, not direct root-zone soil moisture) and 10m surface water NDWI ${computed.moistureSummary.meanNdwi} indicate observed surface spectral wetness.`
                          : "Export companion NDWI (10m) & NSMI (20m) from the Indices tab to inspect surface water & SWIR moisture proxies."}
                      </div>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex items-start gap-2.5">
                      <CloudSun className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
                      <div className="text-xs leading-relaxed text-[#1e293b]">
                        <strong className="text-[#061b32]">SDG 13 · Climate Action:</strong>{" "}
                        Average Length of Season is{" "}
                        <strong className="font-mono tabular-nums">
                          {computed.summaryStats.avgLos} days
                        </strong>{" "}
                        {computed.startToEndDiff
                          ? `(shifted ${computed.startToEndDiff.losDeltaDays >= 0 ? "+" : ""}${computed.startToEndDiff.losDeltaDays} days start-to-end). Observed multi-season shifts should be paired with rainfall & control plots before attributing pond impact.`
                          : "measuring growing-season duration across detected cycles."}
                      </div>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex items-start gap-2.5">
                      <Trees className="w-4 h-4 text-[#16a34a] shrink-0 mt-0.5" />
                      <div className="text-xs leading-relaxed text-[#1e293b]">
                        <strong className="text-[#061b32]">SDG 15 · Life on Land:</strong> Peak
                        smoothed NDVI reaches{" "}
                        <strong className="font-mono tabular-nums">
                          {computed.summaryStats.peakNdvi}
                        </strong>{" "}
                        {impactAnalysis && impactAnalysis.status !== "insufficient"
                          ? `with ${impactAnalysis.percentChange >= 0 ? "+" : ""}${impactAnalysis.percentChange.toFixed(1)}% early-vs-recent biomass change across ${impactAnalysis.earlyRange} vs ${impactAnalysis.recentRange}.`
                          : "reflecting vegetative land-cover canopy density."}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Noise Reduction (Savitzky-Golay Filter) */}
            <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 shadow-xs">
              <div className="mb-4">
                <h2 className="text-lg font-semibold text-[#061b32] m-0 leading-snug">
                  Noise Reduction (Savitzky-Golay Filter)
                </h2>
                <p className="text-xs text-[#536878] mt-1 mb-0 leading-relaxed">
                  Isolates true vegetative signal from atmospheric and cloud noise over the full time
                  series.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 bg-[#f4f8f7] border border-slate-200 rounded-lg px-4 py-2.5 mb-5">
                <div className="flex flex-wrap items-center gap-2">
                  <LayerToggleButton
                    active={smoothingLayers.sg}
                    color="#0284c7"
                    label="SG Filtered"
                    onClick={() => setSmoothingLayers((s) => ({ ...s, sg: !s.sg }))}
                  />
                  <LayerToggleButton
                    active={smoothingLayers.raw}
                    color="#10b981"
                    label="Raw Data"
                    onClick={() => setSmoothingLayers((s) => ({ ...s, raw: !s.raw }))}
                  />
                </div>

                <div className="hidden sm:block w-px h-5 bg-slate-300" />

                <div className="flex items-center gap-3 flex-1 min-w-[220px] max-w-sm">
                  <label
                    htmlFor="sgWindowSlider"
                    className="text-xs font-semibold text-[#061b32] whitespace-nowrap"
                  >
                    SG Window Size:
                  </label>
                  <input
                    id="sgWindowSlider"
                    type="range"
                    min={5}
                    max={15}
                    step={2}
                    value={sgWindow}
                    onChange={(e) => setSgWindow(Number(e.target.value))}
                    className="flex-1 accent-[#0b4d78] cursor-pointer"
                  />
                  <span className="font-mono text-xs tabular-nums bg-white border border-slate-200 px-2.5 py-1 rounded text-[#061b32] whitespace-nowrap">
                    {sgWindow} points
                  </span>
                </div>
              </div>

              <div className="relative h-[340px] w-full">
                <Chart
                  type="line"
                  data={
                    {
                      datasets: [
                        {
                          label: "SG Filtered",
                          data: computed.sgData,
                          borderColor: "#0284c7",
                          borderWidth: 2.8,
                          pointRadius: 0,
                          fill: false,
                          tension: 0.4,
                          hidden: !smoothingLayers.sg,
                        },
                        {
                          label: `Raw ${ndviKey} (Gaps Preserved)`,
                          data: computed.rawData,
                          borderColor: "rgba(16, 185, 129, 0.55)",
                          backgroundColor: "rgba(16, 185, 129, 0.08)",
                          borderWidth: 1.5,
                          borderDash: [5, 5],
                          pointBackgroundColor: "rgba(16, 185, 129, 0.85)",
                          pointRadius: 2.5,
                          spanGaps: false,
                          fill: false,
                          tension: 0.1,
                          hidden: !smoothingLayers.raw,
                        },
                      ],
                    } as ChartData<"line">
                  }
                  options={sharedTimeOptions as ChartOptions<"line">}
                />
              </div>
            </section>

            {/* Multi-Cycle Identification (SOS, POS, EOS) */}
            <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 shadow-xs">
              <div className="mb-4">
                <h2 className="text-lg font-semibold text-[#061b32] m-0 leading-snug">
                  Multi-Cycle Identification (SOS, POS, EOS)
                </h2>
                <p className="text-xs text-[#536878] mt-1 mb-0 leading-relaxed">
                  Identifies independent crop cycles. POS = Peak, SOS = Start (20% amplitude), EOS =
                  End (20% amplitude).
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 bg-[#f4f8f7] border border-slate-200 rounded-lg px-4 py-2.5 mb-5">
                <LayerToggleButton
                  active={basicLayers.curve}
                  color="#0284c7"
                  label="Smoothed Curve"
                  onClick={() => setBasicLayers((s) => ({ ...s, curve: !s.curve }))}
                />
                <LayerToggleButton
                  active={basicLayers.pos}
                  color="#dc2626"
                  label="POS (Peak)"
                  onClick={() => setBasicLayers((s) => ({ ...s, pos: !s.pos }))}
                />
                <LayerToggleButton
                  active={basicLayers.sos}
                  color="#d97706"
                  label="SOS (Start)"
                  onClick={() => setBasicLayers((s) => ({ ...s, sos: !s.sos }))}
                />
                <LayerToggleButton
                  active={basicLayers.eos}
                  color="#7c3aed"
                  label="EOS (End)"
                  onClick={() => setBasicLayers((s) => ({ ...s, eos: !s.eos }))}
                />
              </div>

              <div className="relative h-[340px] w-full">
                <Chart
                  type="line"
                  data={
                    {
                      datasets: [
                        {
                          type: "line",
                          label: "Smoothed Curve",
                          data: computed.sgData,
                          borderColor: "#0284c7",
                          borderWidth: 2,
                          pointRadius: 0,
                          tension: 0.4,
                          hidden: !basicLayers.curve,
                        },
                        {
                          type: "scatter",
                          label: "POS (Peak)",
                          data: computed.seasons.map((s) => s.pos),
                          backgroundColor: "#dc2626",
                          borderColor: "#ffffff",
                          borderWidth: 1.5,
                          pointRadius: 6,
                          pointStyle: "circle",
                          hidden: !basicLayers.pos,
                        },
                        {
                          type: "scatter",
                          label: "SOS (Start)",
                          data: computed.seasons.map((s) => s.sos),
                          backgroundColor: "#d97706",
                          borderColor: "#ffffff",
                          borderWidth: 1.5,
                          pointRadius: 6,
                          pointStyle: "triangle",
                          hidden: !basicLayers.sos,
                        },
                        {
                          type: "scatter",
                          label: "EOS (End)",
                          data: computed.seasons.map((s) => s.eos),
                          backgroundColor: "#7c3aed",
                          borderColor: "#ffffff",
                          borderWidth: 1.5,
                          pointRadius: 6,
                          pointStyle: "rect",
                          hidden: !basicLayers.eos,
                        },
                      ],
                    } as ChartData<"line" | "scatter">
                  }
                  options={scatterHoverOptions}
                />
              </div>

              {/* Visible Start-to-End Differences of SOS, POS, EOS */}
              {computed.seasons.length > 0 && (
                <div className="mt-6 pt-5 border-t border-slate-200 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[#061b32] m-0">
                      Start-to-End Cycle Progression (SOS · POS · EOS Differences)
                    </h3>
                    {computed.startToEndDiff && (
                      <span className="text-xs font-mono tabular-nums text-[#0b4d78] font-medium">
                        {computed.startToEndDiff.firstLabel}{" "}
                        <ArrowRight className="inline w-3.5 h-3.5 mx-1" />{" "}
                        {computed.startToEndDiff.lastLabel}
                      </span>
                    )}
                  </div>

                  {computed.startToEndDiff ? (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div className="bg-[#f4f8f7] border border-slate-200 rounded-lg p-3.5">
                        <div className="text-xs font-semibold text-[#d97706]">
                          SOS (Start of Season) Shift
                        </div>
                        <div className="text-lg font-bold text-[#061b32] font-mono tabular-nums mt-1">
                          {computed.startToEndDiff.sosDoyDeltaDays > 0
                            ? `+${computed.startToEndDiff.sosDoyDeltaDays} days later`
                            : computed.startToEndDiff.sosDoyDeltaDays < 0
                              ? `${Math.abs(computed.startToEndDiff.sosDoyDeltaDays)} days earlier`
                              : "0 days shift"}
                        </div>
                        <div className="text-xs text-[#536878] font-mono tabular-nums mt-1">
                          {computed.startToEndDiff.firstSosDate} → {computed.startToEndDiff.lastSosDate}{" "}
                          · ΔNDVI{" "}
                          {Number(computed.startToEndDiff.sosNdviDelta) >= 0 ? "+" : ""}
                          {computed.startToEndDiff.sosNdviDelta}
                        </div>
                      </div>

                      <div className="bg-[#f4f8f7] border border-slate-200 rounded-lg p-3.5">
                        <div className="text-xs font-semibold text-[#dc2626]">
                          POS (Peak of Season) Shift
                        </div>
                        <div className="text-lg font-bold text-[#061b32] font-mono tabular-nums mt-1">
                          Peak{" "}
                          {Number(computed.startToEndDiff.posNdviDelta) >= 0 ? "+" : ""}
                          {computed.startToEndDiff.posNdviDelta} NDVI
                        </div>
                        <div className="text-xs text-[#536878] font-mono tabular-nums mt-1">
                          {computed.startToEndDiff.firstPosDate} → {computed.startToEndDiff.lastPosDate}{" "}
                          · {computed.startToEndDiff.posDoyDeltaDays >= 0 ? "+" : ""}
                          {computed.startToEndDiff.posDoyDeltaDays}d DOY
                        </div>
                      </div>

                      <div className="bg-[#f4f8f7] border border-slate-200 rounded-lg p-3.5">
                        <div className="text-xs font-semibold text-[#7c3aed]">
                          EOS (End of Season) &amp; LOS Shift
                        </div>
                        <div className="text-lg font-bold text-[#061b32] font-mono tabular-nums mt-1">
                          LOS{" "}
                          {computed.startToEndDiff.losDeltaDays >= 0 ? "+" : ""}
                          {computed.startToEndDiff.losDeltaDays} days
                        </div>
                        <div className="text-xs text-[#536878] font-mono tabular-nums mt-1">
                          EOS: {computed.startToEndDiff.firstEosDate} →{" "}
                          {computed.startToEndDiff.lastEosDate} (
                          {computed.startToEndDiff.eosDoyDeltaDays >= 0 ? "+" : ""}
                          {computed.startToEndDiff.eosDoyDeltaDays}d)
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="bg-[#f4f8f7] border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-[#536878]">
                      <span>
                        Only 1 cycle detected in this window. Expand to multiple years to inspect
                        Start-to-End SOS, POS, and EOS shifts.
                      </span>
                      {exportMeta?.point && (
                        <button
                          type="button"
                          onClick={handleExpandExportedToMultiYear}
                          disabled={expandingYears}
                          className="px-3 py-1.5 rounded-lg bg-[#061b32] hover:bg-[#0b4d78] text-white text-xs font-semibold cursor-pointer"
                        >
                          {expandingYears ? "Loading..." : "Expand to 2015–2025"}
                        </button>
                      )}
                    </div>
                  )}

                  {/* Cycle-by-Cycle Table */}
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full border-collapse text-xs font-mono tabular-nums">
                      <thead>
                        <tr className="bg-[#f4f8f7] border-b border-slate-200 text-[#536878]">
                          <th className="text-left py-2.5 px-3 font-sans font-semibold">Cycle</th>
                          <th className="text-left py-2.5 px-3 font-sans font-semibold">
                            SOS (Date / NDVI)
                          </th>
                          <th className="text-left py-2.5 px-3 font-sans font-semibold">
                            POS (Date / Peak)
                          </th>
                          <th className="text-left py-2.5 px-3 font-sans font-semibold">
                            EOS (Date / NDVI)
                          </th>
                          <th className="text-right py-2.5 px-3 font-sans font-semibold">LOS</th>
                          <th className="text-right py-2.5 px-3 font-sans font-semibold">Amp</th>
                          <th className="text-right py-2.5 px-3 font-sans font-semibold">AUC</th>
                        </tr>
                      </thead>
                      <tbody>
                        {computed.seasons.map((s, idx) => {
                          const isStart = idx === 0;
                          const isEnd = idx === computed.seasons.length - 1 && idx > 0;
                          return (
                            <tr
                              key={`${s.label}-${idx}`}
                              className={`border-b border-slate-100 last:border-b-0 ${
                                isStart
                                  ? "bg-amber-50/40"
                                  : isEnd
                                    ? "bg-emerald-50/40"
                                    : "bg-white hover:bg-slate-50/60"
                              }`}
                            >
                              <td className="py-2 px-3 font-sans font-semibold text-[#061b32]">
                                {s.label}
                                {isStart && (
                                  <span className="ml-2 text-[11px] font-medium text-amber-700">
                                    (Start)
                                  </span>
                                )}
                                {isEnd && (
                                  <span className="ml-2 text-[11px] font-medium text-[#059669]">
                                    (End)
                                  </span>
                                )}
                              </td>
                              <td className="py-2 px-3 text-[#1e293b]">
                                {s.sosDate}{" "}
                                <span className="text-[#d97706]">({s.sos.y.toFixed(3)})</span>
                              </td>
                              <td className="py-2 px-3 text-[#1e293b]">
                                {s.posDate}{" "}
                                <span className="text-[#dc2626] font-semibold">
                                  ({s.pos.y.toFixed(3)})
                                </span>
                              </td>
                              <td className="py-2 px-3 text-[#1e293b]">
                                {s.eosDate}{" "}
                                <span className="text-[#7c3aed]">({s.eos.y.toFixed(3)})</span>
                              </td>
                              <td className="py-2 px-3 text-right text-[#061b32]">{s.los}d</td>
                              <td className="py-2 px-3 text-right text-[#061b32]">
                                {s.amp.toFixed(3)}
                              </td>
                              <td className="py-2 px-3 text-right font-semibold text-[#059669]">
                                {s.auc.toFixed(2)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </section>

            {/* Detailed Phenological Stages */}
            <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 shadow-xs">
              <div className="mb-4">
                <h2 className="text-lg font-semibold text-[#061b32] m-0 leading-snug">
                  Detailed Phenological Stages
                </h2>
                <p className="text-xs text-[#536878] mt-1 mb-0 leading-relaxed">
                  Maps the 4 critical growth phases: Greenup (20%), Maturity (80%), Senescence (80%
                  descending), Dormancy (20% descending).
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 bg-[#f4f8f7] border border-slate-200 rounded-lg px-4 py-2.5 mb-5">
                <LayerToggleButton
                  active={advLayers.curve}
                  color="#0284c7"
                  label="Smoothed Curve"
                  onClick={() => setAdvLayers((s) => ({ ...s, curve: !s.curve }))}
                />
                <LayerToggleButton
                  active={advLayers.greenup}
                  color="#d97706"
                  label="Greenup"
                  onClick={() => setAdvLayers((s) => ({ ...s, greenup: !s.greenup }))}
                />
                <LayerToggleButton
                  active={advLayers.maturity}
                  color="#059669"
                  label="Maturity"
                  onClick={() => setAdvLayers((s) => ({ ...s, maturity: !s.maturity }))}
                />
                <LayerToggleButton
                  active={advLayers.senescence}
                  color="#ea580c"
                  label="Senescence"
                  onClick={() => setAdvLayers((s) => ({ ...s, senescence: !s.senescence }))}
                />
                <LayerToggleButton
                  active={advLayers.dormancy}
                  color="#7c3aed"
                  label="Dormancy"
                  onClick={() => setAdvLayers((s) => ({ ...s, dormancy: !s.dormancy }))}
                />
              </div>

              <div className="relative h-[340px] w-full">
                <Chart
                  type="line"
                  data={
                    {
                      datasets: [
                        {
                          type: "line",
                          label: "Smoothed Curve",
                          data: computed.sgData,
                          borderColor: "#0284c7",
                          borderWidth: 2,
                          pointRadius: 0,
                          tension: 0.4,
                          hidden: !advLayers.curve,
                        },
                        {
                          type: "scatter",
                          label: "Greenup",
                          data: computed.seasons.map((s) => s.sos),
                          backgroundColor: "#d97706",
                          borderColor: "#ffffff",
                          borderWidth: 1.5,
                          pointRadius: 6,
                          pointStyle: "triangle",
                          hidden: !advLayers.greenup,
                        },
                        {
                          type: "scatter",
                          label: "Maturity",
                          data: computed.seasons.map((s) => s.mat),
                          backgroundColor: "#059669",
                          borderColor: "#ffffff",
                          borderWidth: 1.5,
                          pointRadius: 6,
                          pointStyle: "circle",
                          hidden: !advLayers.maturity,
                        },
                        {
                          type: "scatter",
                          label: "Senescence",
                          data: computed.seasons.map((s) => s.sen),
                          backgroundColor: "#ea580c",
                          borderColor: "#ffffff",
                          borderWidth: 1.5,
                          pointRadius: 6,
                          pointStyle: "circle",
                          hidden: !advLayers.senescence,
                        },
                        {
                          type: "scatter",
                          label: "Dormancy",
                          data: computed.seasons.map((s) => s.eos),
                          backgroundColor: "#7c3aed",
                          borderColor: "#ffffff",
                          borderWidth: 1.5,
                          pointRadius: 6,
                          pointStyle: "rect",
                          hidden: !advLayers.dormancy,
                        },
                      ],
                    } as ChartData<"line" | "scatter">
                  }
                  options={scatterHoverOptions}
                />
              </div>
            </section>

            {/* Seasonal Metrics (AUC, Amplitude & LOS) */}
            <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 shadow-xs">
              <div className="mb-4">
                <h2 className="text-lg font-semibold text-[#061b32] m-0 leading-snug">
                  Seasonal Metrics (AUC, Amplitude &amp; LOS)
                </h2>
                <p className="text-xs text-[#536878] mt-1 mb-0 leading-relaxed">
                  Computes physical crop cycle metrics. Dual-axis pairs Area Under Curve (AUC) with
                  seasonal NDVI Amplitude.
                </p>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div>
                  <div className="flex flex-wrap items-center gap-2 bg-[#f4f8f7] border border-slate-200 rounded-lg px-3 py-2 mb-3">
                    <LayerToggleButton
                      active={aucAmpLayers.auc}
                      color="#10b981"
                      label="AUC (Bar)"
                      onClick={() => setAucAmpLayers((s) => ({ ...s, auc: !s.auc }))}
                    />
                    <LayerToggleButton
                      active={aucAmpLayers.amp}
                      color="#dc2626"
                      label="Amplitude (Line)"
                      onClick={() => setAucAmpLayers((s) => ({ ...s, amp: !s.amp }))}
                    />
                  </div>
                  <div className="relative h-[280px] w-full">
                    <Chart
                      type="bar"
                      data={
                        {
                          labels: computed.seasons.map((s) => s.label),
                          datasets: [
                            {
                              type: "bar",
                              label: "AUC",
                              data: computed.seasons.map((s) => s.auc),
                              backgroundColor: "#10b981",
                              borderRadius: 4,
                              yAxisID: "y",
                              hidden: !aucAmpLayers.auc,
                            },
                            {
                              type: "line",
                              label: "Amplitude",
                              data: computed.seasons.map((s) => s.amp),
                              borderColor: "#dc2626",
                              borderWidth: 2,
                              pointBackgroundColor: "#dc2626",
                              yAxisID: "y1",
                              hidden: !aucAmpLayers.amp,
                            },
                          ],
                        } as ChartData<"bar" | "line">
                      }
                      options={{
                        responsive: true,
                        maintainAspectRatio: false,
                        plugins: { legend: { display: false } },
                        scales: {
                          x: {
                            grid: { display: false },
                            ticks: { color: "#475569" },
                            title: { display: true, text: "Crop Year", color: "#64748b" },
                          },
                          y: {
                            type: "linear",
                            display: true,
                            position: "left",
                            title: {
                              display: true,
                              text: "Area Under Curve (NDVI × Days)",
                              color: "#059669",
                            },
                            grid: { color: "#e2e8f0" },
                            ticks: { color: "#475569" },
                          },
                          y1: {
                            type: "linear",
                            display: true,
                            position: "right",
                            title: {
                              display: true,
                              text: "Amplitude (Δ NDVI)",
                              color: "#dc2626",
                            },
                            grid: { drawOnChartArea: false },
                            ticks: { color: "#475569" },
                          },
                        },
                      }}
                    />
                  </div>
                </div>

                <div>
                  <div className="flex flex-wrap items-center gap-2 bg-[#f4f8f7] border border-slate-200 rounded-lg px-3 py-2 mb-3">
                    <LayerToggleButton
                      active={losVisible}
                      color="#7c3aed"
                      label="Length of Season (Days)"
                      onClick={() => setLosVisible((v) => !v)}
                    />
                  </div>
                  <div className="relative h-[280px] w-full">
                    <Chart
                      type="bar"
                      data={{
                        labels: computed.seasons.map((s) => s.label),
                        datasets: [
                          {
                            label: "Length (Days)",
                            data: computed.seasons.map((s) => s.los),
                            backgroundColor: "#7c3aed",
                            borderRadius: 4,
                            hidden: !losVisible,
                          },
                        ],
                      }}
                      options={{
                        responsive: true,
                        maintainAspectRatio: false,
                        plugins: { legend: { display: false } },
                        scales: {
                          x: {
                            grid: { display: false },
                            ticks: { color: "#475569" },
                            title: { display: true, text: "Crop Year", color: "#64748b" },
                          },
                          y: {
                            grid: { color: "#e2e8f0" },
                            ticks: { color: "#475569" },
                            title: {
                              display: true,
                              text: "Duration (Days)",
                              color: "#64748b",
                            },
                          },
                        },
                      }}
                    />
                  </div>
                </div>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

export default PhenologicalAnalysis;
