import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineStyle,
  createChart,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type LogicalRange,
  type UTCTimestamp,
} from 'lightweight-charts';
import { RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { extractValidatedAnalysisLevels } from '../engine/chartLevels';
import { fmtNum } from '../engine/quant';
import type {
  Candle,
  CommodityData,
  CommitteeRunRecord,
  LanguageCode,
  TimeframeKey,
} from '../engine/types';
import { t } from '../i18n';

interface GoldChartProps {
  commodity: CommodityData;
  timeframe: TimeframeKey;
  onTimeframeChange: (tf: TimeframeKey) => void;
  language: LanguageCode;
  activeRun?: CommitteeRunRecord | null;
  bullInvalidation?: number;
  bearInvalidation?: number;
}

const TIMEFRAMES: TimeframeKey[] = ['M5', 'M15', 'H1', 'H4', 'D1'];

interface SavedViewport {
  from: number;
  to: number;
  barCount: number;
}

function parseCandleTimestamp(raw: string): UTCTimestamp {
  // MT5 format: "2026.11.24 17:00" or ISO string
  const normalized = raw.includes('T')
    ? raw
    : `${raw.replace(/\./g, '-').replace(' ', 'T')}${raw.length <= 16 ? ':00' : ''}Z`;
  const ms = Date.parse(normalized);
  if (Number.isFinite(ms)) {
    return Math.floor(ms / 1000) as UTCTimestamp;
  }
  return Math.floor(Date.now() / 1000) as UTCTimestamp;
}

function loadSavedViewport(key: string): SavedViewport | null {
  try {
    const raw = window.sessionStorage.getItem(`aurum_chart_vp:${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedViewport;
    if (
      typeof parsed?.from === 'number' &&
      typeof parsed?.to === 'number' &&
      Number.isFinite(parsed.from) &&
      Number.isFinite(parsed.to)
    ) {
      return parsed;
    }
  } catch {
    // Ignore storage unavailability
  }
  return null;
}

function saveViewport(key: string, vp: SavedViewport | null): void {
  try {
    if (!vp) {
      window.sessionStorage.removeItem(`aurum_chart_vp:${key}`);
    } else {
      window.sessionStorage.setItem(`aurum_chart_vp:${key}`, JSON.stringify(vp));
    }
  } catch {
    // Ignore storage unavailability
  }
}

export const GoldChart: React.FC<GoldChartProps> = ({
  commodity,
  timeframe,
  onTimeframeChange,
  language,
  activeRun,
}) => {
  const copy = t(language);
  const isAr = language === 'ar';
  const [showLevels, setShowLevels] = useState(true);
  const [showVwap, setShowVwap] = useState(true);
  const [showLiquidity, setShowLiquidity] = useState(false);
  const [hoverCandle, setHoverCandle] = useState<Candle | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const viewportMapRef = useRef<Map<string, SavedViewport>>(new Map());
  const isRestoringViewportRef = useRef<boolean>(false);
  const lastSeriesKeyRef = useRef<string>('');

  const symbol = commodity.meta.symbol;
  const digits = commodity.meta.digits;
  const viewportKey = `${symbol}:${timeframe}`;

  const rawCandles: Candle[] = commodity.candles_data[timeframe] ?? [];

  const { candleSeriesData, volumeSeriesData, candleByTime } = useMemo(() => {
    const dedup = new Map<number, { c: Candle; ts: UTCTimestamp }>();
    for (const c of rawCandles) {
      const ts = parseCandleTimestamp(c.t);
      dedup.set(ts, { c, ts });
    }
    const sorted = Array.from(dedup.values()).sort((a, b) => a.ts - b.ts);
    const cData: CandlestickData<UTCTimestamp>[] = [];
    const vData: HistogramData<UTCTimestamp>[] = [];
    const byTime = new Map<number, Candle>();

    for (const item of sorted) {
      cData.push({
        time: item.ts,
        open: item.c.o,
        high: item.c.h,
        low: item.c.l,
        close: item.c.c,
      });
      vData.push({
        time: item.ts,
        value: item.c.v,
        color: item.c.c >= item.c.o ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.28)',
      });
      byTime.set(item.ts, item.c);
    }

    return { candleSeriesData: cData, volumeSeriesData: vData, candleByTime: byTime };
  }, [rawCandles]);

  const levelsEval = useMemo(
    () => extractValidatedAnalysisLevels(activeRun, symbol, timeframe, { maxAgeMinutes: 60 }),
    [activeRun, symbol, timeframe],
  );

  // Initialize lightweight-charts instance once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#0B0F14' },
        textColor: '#94A3B8',
        fontFamily: 'IBM Plex Mono, monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(255,255,255,0.04)' },
        horzLines: { color: 'rgba(255,255,255,0.05)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: 'rgba(212, 168, 67, 0.35)', width: 1, style: LineStyle.Dashed },
        horzLine: { color: 'rgba(212, 168, 67, 0.35)', width: 1, style: LineStyle.Dashed },
      },
      rightPriceScale: {
        borderColor: 'rgba(255,255,255,0.08)',
        scaleMargins: { top: 0.1, bottom: 0.22 },
      },
      timeScale: {
        borderColor: 'rgba(255,255,255,0.08)',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 6,
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
      handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
      width: el.clientWidth || 720,
      height: 410,
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10B981',
      downColor: '#EF4444',
      borderUpColor: '#10B981',
      borderDownColor: '#EF4444',
      wickUpColor: '#10B981',
      wickDownColor: '#EF4444',
      priceFormat: { type: 'price', precision: digits, minMove: Math.pow(10, -digits) },
    });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          chart.applyOptions({ width: Math.floor(entry.contentRect.width) });
        }
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      priceLinesRef.current = [];
    };
  }, []);

  // Track user pan/zoom viewport per symbol+timeframe so auto-updates never reset it
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const handleRangeChange = (range: LogicalRange | null) => {
      if (!range || isRestoringViewportRef.current) return;
      const vp: SavedViewport = {
        from: range.from,
        to: range.to,
        barCount: Math.max(5, range.to - range.from),
      };
      viewportMapRef.current.set(viewportKey, vp);
      saveViewport(viewportKey, vp);
    };

    chart.timeScale().subscribeVisibleLogicalRangeChange(handleRangeChange);
    return () => {
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleRangeChange);
    };
  }, [viewportKey]);

  // Crosshair hover OHLC readout
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const onCrosshair = (param: { time?: unknown }) => {
      if (typeof param.time === 'number') {
        setHoverCandle(candleByTime.get(param.time) ?? null);
      } else {
        setHoverCandle(null);
      }
    };

    chart.subscribeCrosshairMove(onCrosshair);
    return () => {
      chart.unsubscribeCrosshairMove(onCrosshair);
    };
  }, [candleByTime]);

  // Update candle & volume data while strictly preserving user viewport
  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!chart || !candleSeries || !volumeSeries) return;

    candleSeries.applyOptions({
      priceFormat: { type: 'price', precision: digits, minMove: Math.pow(10, -digits) },
    });

    const saved = viewportMapRef.current.get(viewportKey) ?? loadSavedViewport(viewportKey);
    const switchedContext = lastSeriesKeyRef.current !== viewportKey;

    isRestoringViewportRef.current = true;
    candleSeries.setData(candleSeriesData);
    volumeSeries.setData(volumeSeriesData);

    if (saved) {
      viewportMapRef.current.set(viewportKey, saved);
      chart.timeScale().setVisibleLogicalRange({ from: saved.from, to: saved.to });
    } else if (switchedContext || lastSeriesKeyRef.current === '') {
      chart.timeScale().fitContent();
    }

    lastSeriesKeyRef.current = viewportKey;
    window.requestAnimationFrame(() => {
      isRestoringViewportRef.current = false;
    });
  }, [candleSeriesData, volumeSeriesData, digits, viewportKey]);

  // Render validated analysis levels (Entry / SL / TP1..TP3) + optional VWAP / Liquidity overlays
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    if (!candleSeries) return;

    for (const line of priceLinesRef.current) {
      candleSeries.removePriceLine(line);
    }
    priceLinesRef.current = [];

    const addLine = (opts: {
      price: number;
      color: string;
      title: string;
      lineStyle?: LineStyle;
      lineWidth?: 1 | 2 | 3 | 4;
    }) => {
      if (!Number.isFinite(opts.price)) return;
      const created = candleSeries.createPriceLine({
        price: opts.price,
        color: opts.color,
        lineWidth: opts.lineWidth ?? 1,
        lineStyle: opts.lineStyle ?? LineStyle.Solid,
        axisLabelVisible: true,
        title: opts.title,
      });
      priceLinesRef.current.push(created);
    };

    // Validated Analysis Levels (read-only from stored run; hidden on symbol/timeframe mismatch or incomplete)
    if (showLevels && (levelsEval.status === 'VALID' || levelsEval.status === 'STALE')) {
      const isStale = levelsEval.status === 'STALE';
      for (const lvl of levelsEval.levels) {
        addLine({
          price: lvl.price,
          color: isStale ? '#94A3B8' : lvl.color,
          title: isStale ? `${lvl.label} (${isAr ? 'قديم' : 'STALE'})` : lvl.label,
          lineStyle: isStale ? LineStyle.Dashed : lvl.kind === 'ENTRY' ? LineStyle.Solid : LineStyle.LargeDashed,
          lineWidth: isStale ? 1 : 2,
        });
      }
    }

    // Optional VWAP / POC overlays
    if (showVwap) {
      if (typeof commodity.microstructure_volume?.daily_vwap === 'number') {
        addLine({
          price: commodity.microstructure_volume.daily_vwap,
          color: '#F59E0B',
          title: 'VWAP',
          lineStyle: LineStyle.Dotted,
          lineWidth: 1,
        });
      }
      if (typeof commodity.microstructure_volume?.poc_level === 'number') {
        addLine({
          price: commodity.microstructure_volume.poc_level,
          color: '#CBD5E1',
          title: 'POC',
          lineStyle: LineStyle.Dotted,
          lineWidth: 1,
        });
      }
    }

    // Optional Liquidity overlays
    if (showLiquidity) {
      const liq = [
        { label: 'PDH', price: commodity.liquidity_pools?.pdh?.price },
        { label: 'PDL', price: commodity.liquidity_pools?.pdl?.price },
        { label: 'LDN H', price: commodity.liquidity_pools?.london_high?.price },
        { label: 'LDN L', price: commodity.liquidity_pools?.london_low?.price },
      ];
      for (const item of liq) {
        if (typeof item.price === 'number') {
          addLine({
            price: item.price,
            color: '#64748B',
            title: item.label,
            lineStyle: LineStyle.SparseDotted,
            lineWidth: 1,
          });
        }
      }
    }
  }, [showLevels, showVwap, showLiquidity, levelsEval, commodity, isAr]);

  const handleResetView = () => {
    const chart = chartRef.current;
    if (!chart) return;
    viewportMapRef.current.delete(viewportKey);
    saveViewport(viewportKey, null);
    chart.timeScale().fitContent();
  };

  const handleZoom = (factor: number) => {
    const chart = chartRef.current;
    if (!chart) return;
    const range = chart.timeScale().getVisibleLogicalRange();
    if (!range) return;
    const center = (range.from + range.to) / 2;
    const halfSpan = Math.max(5, ((range.to - range.from) / 2) * factor);
    chart.timeScale().setVisibleLogicalRange({
      from: center - halfSpan,
      to: center + halfSpan,
    });
  };

  const activeCandle = hoverCandle ?? rawCandles[rawCandles.length - 1];
  const isUpActive = activeCandle ? activeCandle.c >= activeCandle.o : true;

  const atrVal =
    timeframe === 'M5'
      ? fmtNum(commodity.quant_regime?.atr_14?.M5, digits)
      : timeframe === 'M15'
        ? fmtNum(commodity.quant_regime?.atr_14?.M15, digits)
        : timeframe === 'D1'
          ? fmtNum(commodity.quant_regime?.atr_14?.D1, digits)
          : fmtNum(commodity.quant_regime?.atr_14?.H1, digits);

  return (
    <section
      aria-label={`${symbol} interactive price chart`}
      className="flex h-full flex-col overflow-hidden rounded-lg border border-white/[0.07] bg-[#11161E]"
    >
      {/* Top Controls Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] px-5 py-3">
        {/* Timeframe Selector */}
        <div className="inline-flex items-center rounded-md bg-[#0B0F14] p-0.5" role="group" aria-label="Chart timeframe">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => onTimeframeChange(tf)}
              className={`rounded px-2.5 py-1 font-mono text-[13px] transition-colors whitespace-nowrap shrink-0 ${
                timeframe === tf
                  ? 'bg-[#171E29] font-semibold text-[#E6EDF3]'
                  : 'text-[#64748B] hover:text-[#CBD5E1]'
              }`}
            >
              {tf}
            </button>
          ))}
        </div>

        {/* Overlay Toggles + Zoom/Reset Controls */}
        <div className="flex flex-wrap items-center gap-3">
          {[
            { key: 'levels', label: isAr ? 'مستويات التحليل' : 'Levels', active: showLevels, onToggle: () => setShowLevels((v) => !v) },
            { key: 'vwap', label: copy.overlayVwap, active: showVwap, onToggle: () => setShowVwap((v) => !v) },
            { key: 'liq', label: copy.overlayLiq, active: showLiquidity, onToggle: () => setShowLiquidity((v) => !v) },
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              role="switch"
              aria-checked={item.active}
              onClick={item.onToggle}
              className="inline-flex items-center gap-1.5 text-[12.5px] transition-colors whitespace-nowrap shrink-0"
            >
              <span
                aria-hidden="true"
                className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                  item.active ? 'bg-[#D4A843]/45' : 'bg-[#0B0F14] ring-1 ring-white/[0.12]'
                }`}
              >
                <span
                  className={`inline-block h-2.5 w-2.5 rounded-full transition-transform ${
                    item.active
                      ? 'translate-x-3.5 rtl:-translate-x-3.5 bg-[#E6EDF3]'
                      : 'translate-x-1 rtl:-translate-x-1 bg-[#64748B]'
                  }`}
                />
              </span>
              <span className={item.active ? 'text-[#E6EDF3]' : 'text-[#64748B]'}>{item.label}</span>
            </button>
          ))}

          <div className="flex items-center gap-1 border-s border-white/[0.08] ps-2.5">
            <button
              type="button"
              onClick={() => handleZoom(0.75)}
              title={isAr ? 'تكبير' : 'Zoom In'}
              className="inline-flex h-7 w-7 items-center justify-center rounded border border-white/[0.08] bg-[#0B0F14] text-[#94A3B8] hover:border-white/[0.2] hover:text-[#E6EDF3]"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleZoom(1.33)}
              title={isAr ? 'تصغير' : 'Zoom Out'}
              className="inline-flex h-7 w-7 items-center justify-center rounded border border-white/[0.08] bg-[#0B0F14] text-[#94A3B8] hover:border-white/[0.2] hover:text-[#E6EDF3]"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleResetView}
              title={isAr ? 'إعادة ضبط العرض' : 'Reset View'}
              className="inline-flex h-7 items-center gap-1 rounded border border-white/[0.08] bg-[#0B0F14] px-2 text-[12px] text-[#94A3B8] hover:border-white/[0.2] hover:text-[#E6EDF3]"
            >
              <RotateCcw className="h-3 w-3" />
              <span>{isAr ? 'ضبط' : 'Reset'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* OHLC + Telemetry Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#0B0F14]/60 px-5 py-2 font-mono text-[12.5px] tabular-nums text-[#94A3B8]">
        {activeCandle ? (
          <div dir="ltr" className="flex flex-wrap items-center gap-3">
            <span className="text-[#CBD5E1]">{activeCandle.t.slice(5)}</span>
            <span>O {fmtNum(activeCandle.o, digits)}</span>
            <span>H {fmtNum(activeCandle.h, digits)}</span>
            <span>L {fmtNum(activeCandle.l, digits)}</span>
            <span className={isUpActive ? 'text-[#10B981]' : 'text-[#EF4444]'}>
              C {fmtNum(activeCandle.c, digits)}
            </span>
          </div>
        ) : (
          <span>—</span>
        )}
        <div dir="ltr" className="flex flex-wrap items-center gap-3 text-[#94A3B8]">
          <span>Spread {commodity.meta?.spread_points ?? 'N/A'}pt</span>
          <span aria-hidden="true" className="text-white/20">·</span>
          <span>ATR {atrVal}</span>
          <span aria-hidden="true" className="text-white/20">·</span>
          <span>ADR {fmtNum(commodity.quant_regime?.daily_range_exhaustion_pct, 0)}%</span>
          <span aria-hidden="true" className="text-white/20">·</span>
          <span>RVOL {commodity.microstructure_volume?.rvol_m15 ?? 'N/A'}x</span>
        </div>
      </div>

      {/* Validated Levels Status Bar */}
      <div
        data-testid="chart-levels-banner"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#0B0F14]/85 px-5 py-2 text-[12px]"
      >
        {levelsEval.status === 'VALID' ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-medium text-[#CBD5E1]">
              {isAr ? 'مستويات التحليل المعتمدة:' : 'Confirmed Analysis Levels:'}
            </span>
            {levelsEval.levels.map((lvl) => (
              <span
                key={lvl.kind}
                dir="ltr"
                className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#11161E] px-2 py-0.5 font-mono"
                style={{ color: lvl.color }}
              >
                {lvl.label}: {fmtNum(lvl.price, digits)}
              </span>
            ))}
          </div>
        ) : levelsEval.status === 'STALE' ? (
          <div className="flex flex-wrap items-center gap-2 text-[#F59E0B]">
            <span>
              {isAr
                ? `مستويات من تحليل قديم (${levelsEval.ageMinutes ?? '?'} دقيقة) — مميّزة بخط متقطع`
                : `Stale analysis levels (${levelsEval.ageMinutes ?? '?'}m old) — marked dashed`}
            </span>
          </div>
        ) : levelsEval.status === 'MISMATCH' ? (
          <span className="text-[#94A3B8]">
            {isAr
              ? `تم إخفاء المستويات لأن التحليل الحالي يخص ${levelsEval.analysisSymbol} (${levelsEval.analysisTimeframe}) وليس ${symbol} (${timeframe}).`
              : `Levels hidden — active analysis belongs to ${levelsEval.analysisSymbol} (${levelsEval.analysisTimeframe}), not ${symbol} (${timeframe}).`}
          </span>
        ) : (
          <span className="text-[#94A3B8]">
            {isAr ? 'لا توجد مستويات مؤكدة لهذا التحليل' : 'No confirmed levels for this analysis'}
          </span>
        )}
      </div>

      {/* Lightweight-Charts Interactive Container */}
      <div dir="ltr" className="relative flex-1 bg-[#0B0F14]">
        {rawCandles.length === 0 ? (
          <div className="flex h-[410px] items-center justify-center text-[13px] text-[#94A3B8]">
            {isAr
              ? `لا تتوفر بيانات شموع لـ ${symbol} (${timeframe}).`
              : `No candle data available for ${symbol} (${timeframe}).`}
          </div>
        ) : (
          <div ref={containerRef} data-testid="lightweight-chart-container" className="h-[410px] w-full" />
        )}
      </div>
    </section>
  );
};
