import React, { useMemo, useState } from 'react';
import { fmtNum, safeNum } from '../engine/quant';
import type { Candle, CommodityData, LanguageCode, TimeframeKey } from '../engine/types';
import { t } from '../i18n';

interface GoldChartProps {
  commodity: CommodityData;
  timeframe: TimeframeKey;
  onTimeframeChange: (tf: TimeframeKey) => void;
  language: LanguageCode;
  bullInvalidation?: number;
  bearInvalidation?: number;
}

interface OverlayLabel {
  id: string;
  rawY: number;
  y: number;
  x: number;
  text: string;
  color: string;
  align: 'start' | 'middle' | 'end';
}

const TIMEFRAMES: TimeframeKey[] = ['M5', 'M15', 'H1', 'H4', 'D1'];

/**
 * Staggers vertical label positions within the same horizontal column
 * so price overlay tags never collide on top of each other.
 */
function resolveLabelCollisions(
  items: Omit<OverlayLabel, 'y'>[],
  minGap: number,
  minY: number,
  maxY: number,
): OverlayLabel[] {
  const sorted = [...items]
    .sort((a, b) => a.rawY - b.rawY)
    .map((item) => ({ ...item, y: Math.max(minY, Math.min(maxY, item.rawY)) }));

  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    if (curr.y - prev.y < minGap) {
      curr.y = Math.min(maxY, prev.y + minGap);
    }
  }
  for (let i = sorted.length - 2; i >= 0; i -= 1) {
    const next = sorted[i + 1];
    const curr = sorted[i];
    if (next.y - curr.y < minGap) {
      curr.y = Math.max(minY, next.y - minGap);
    }
  }
  return sorted;
}

export const GoldChart: React.FC<GoldChartProps> = ({
  commodity,
  timeframe,
  onTimeframeChange,
  language,
  bullInvalidation,
  bearInvalidation,
}) => {
  const copy = t(language);
  const [showSmc, setShowSmc] = useState(true);
  const [showVwap, setShowVwap] = useState(true);
  const [showLiquidity, setShowLiquidity] = useState(true);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const candles: Candle[] = commodity.candles_data[timeframe] ?? [];
  const digits = commodity.meta.digits;

  const chartMath = useMemo(() => {
    if (candles.length === 0) {
      return null;
    }

    const prices: number[] = [];
    for (const c of candles) {
      prices.push(c.h, c.l);
    }

    const candleMin = Math.min(...prices);
    const candleMax = Math.max(...prices);
    const span = Math.max(candleMax - candleMin, 1);
    const padLow = candleMin - span * 0.14;
    const padHigh = candleMax + span * 0.12;
    const maxVol = Math.max(...candles.map((c) => c.v), 1);

    return {
      minPrice: padLow,
      maxPrice: padHigh,
      priceRange: Math.max(padHigh - padLow, 0.001),
      maxVol,
    };
  }, [candles]);

  const width = 840;
  const height = 450;
  const padLeft = 14;
  const padRight = 82;
  const padTop = 18;
  const padBottom = 30;
  const plotWidth = width - padLeft - padRight;
  const plotHeight = height - padTop - padBottom;
  const volHeight = 58;
  const pricePlotHeight = plotHeight - volHeight - 12;

  if (!chartMath || candles.length === 0) {
    return (
      <div className="flex h-[450px] items-center justify-center rounded-lg border border-white/[0.07] bg-[#11161E] text-[13px] text-[#94A3B8]">
        {language === 'ar'
          ? `لا تتوفر بيانات شموع لـ ${commodity.meta.symbol} (${timeframe}).`
          : `No candle data available for ${commodity.meta.symbol} (${timeframe}).`}
      </div>
    );
  }

  const priceToY = (price: number) =>
    padTop + ((chartMath.maxPrice - price) / chartMath.priceRange) * pricePlotHeight;

  const isInRange = (price: number | null | undefined): price is number =>
    typeof price === 'number' &&
    Number.isFinite(price) &&
    price >= chartMath.minPrice &&
    price <= chartMath.maxPrice;

  const stepX = plotWidth / Math.max(candles.length, 1);
  const candleWidth = Math.max(3, Math.min(13, stepX * 0.64));

  const gridLines = Array.from({ length: 6 }, (_, idx) => {
    const ratio = idx / 5;
    const price = chartMath.maxPrice - ratio * chartMath.priceRange;
    return { price, y: priceToY(price) };
  });

  const activeCandle =
    hoverIdx !== null && candles[hoverIdx] ? candles[hoverIdx] : candles[candles.length - 1];
  const isUpActive = activeCandle.c >= activeCandle.o;

  const activeSmc =
    timeframe === 'H1' || timeframe === 'H4' || timeframe === 'D1'
      ? commodity.smc_structure?.macro
      : commodity.smc_structure?.micro;

  const liquidityLines = [
    { label: 'PDH', price: commodity.liquidity_pools?.pdh?.price, swept: Boolean(commodity.liquidity_pools?.pdh?.swept) },
    { label: 'PDL', price: commodity.liquidity_pools?.pdl?.price, swept: Boolean(commodity.liquidity_pools?.pdl?.swept) },
    { label: 'LDN H', price: commodity.liquidity_pools?.london_high?.price, swept: Boolean(commodity.liquidity_pools?.london_high?.swept) },
    { label: 'LDN L', price: commodity.liquidity_pools?.london_low?.price, swept: Boolean(commodity.liquidity_pools?.london_low?.swept) },
    { label: 'PWL', price: commodity.liquidity_pools?.pwl?.price, swept: Boolean(commodity.liquidity_pools?.pwl?.swept) },
  ].filter((lvl): lvl is { label: string; price: number; swept: boolean } => isInRange(lvl.price));

  // Strict semantic palette: Amber for VWAP, Neutral Slate for POC / VA / -1SD (zero blue/purple)
  const vwapLines = [
    { label: 'VWAP', price: commodity.microstructure_volume?.daily_vwap, color: '#F59E0B' },
    { label: 'POC', price: commodity.microstructure_volume?.poc_level, color: '#CBD5E1' },
    { label: 'VAL', price: commodity.microstructure_volume?.va_low, color: '#64748B' },
    { label: 'VAH', price: commodity.microstructure_volume?.va_high, color: '#64748B' },
    { label: '-1SD', price: commodity.microstructure_volume?.vwap_lower_1sd, color: '#94A3B8' },
  ].filter((lvl): lvl is { label: string; price: number; color: string } => isInRange(lvl.price));

  // Collision-free label lanes: Left = SMC, Center = Liquidity (neutral slate), Right = VWAP/POC
  const leftLaneRaw: Omit<OverlayLabel, 'y'>[] = [];
  if (showSmc && activeSmc) {
    if (
      activeSmc.nearest_fvg_bearish &&
      isInRange(activeSmc.nearest_fvg_bearish.low) &&
      typeof activeSmc.nearest_fvg_bearish.high === 'number'
    ) {
      const topY = priceToY(Math.min(activeSmc.nearest_fvg_bearish.high, chartMath.maxPrice));
      leftLaneRaw.push({
        id: 'fvg-bear',
        rawY: topY - 4,
        x: padLeft + 6,
        text: `FVG ${fmtNum(activeSmc.nearest_fvg_bearish.low, digits)}–${fmtNum(activeSmc.nearest_fvg_bearish.high, digits)}`,
        color: '#FCA5A5',
        align: 'start',
      });
    }
    if (isInRange(activeSmc.bos_level)) {
      leftLaneRaw.push({
        id: 'bos',
        rawY: priceToY(activeSmc.bos_level) - 4,
        x: padLeft + 6,
        text: `BOS ${fmtNum(activeSmc.bos_level, digits)}`,
        color: '#EF4444',
        align: 'start',
      });
    }
    if (
      activeSmc.nearest_ob_bearish &&
      isInRange(activeSmc.nearest_ob_bearish.low) &&
      typeof activeSmc.nearest_ob_bearish.high === 'number'
    ) {
      leftLaneRaw.push({
        id: 'ob-bear',
        rawY: priceToY(Math.min(activeSmc.nearest_ob_bearish.high, chartMath.maxPrice)) - 4,
        x: padLeft + 6,
        text: `OB (${activeSmc.nearest_ob_bearish.status})`,
        color: '#F59E0B',
        align: 'start',
      });
    }
  }

  const centerLaneRaw: Omit<OverlayLabel, 'y'>[] = showLiquidity
    ? liquidityLines.map((lvl) => ({
        id: `liq-${lvl.label}`,
        rawY: priceToY(lvl.price) - 4,
        x: padLeft + plotWidth * 0.52,
        text: `${lvl.label} ${fmtNum(lvl.price, digits)} ${lvl.swept ? '· Swept' : '· Intact'}`,
        color: lvl.swept ? '#94A3B8' : '#CBD5E1',
        align: 'middle',
      }))
    : [];

  const rightLaneRaw: Omit<OverlayLabel, 'y'>[] = showVwap
    ? vwapLines.map((lvl) => ({
        id: `vwap-${lvl.label}`,
        rawY: priceToY(lvl.price) - 4,
        x: width - padRight - 8,
        text: `${lvl.label} ${fmtNum(lvl.price, digits)}`,
        color: lvl.color,
        align: 'end',
      }))
    : [];

  const labelMinY = padTop + 12;
  const labelMaxY = padTop + pricePlotHeight - 8;
  const resolvedLabels = [
    ...resolveLabelCollisions(leftLaneRaw, 18, labelMinY, labelMaxY),
    ...resolveLabelCollisions(centerLaneRaw, 18, labelMinY, labelMaxY),
    ...resolveLabelCollisions(rightLaneRaw, 18, labelMinY, labelMaxY),
  ];

  const atrVal =
    timeframe === 'M5'
      ? fmtNum(commodity.quant_regime?.atr_14?.M5, digits)
      : timeframe === 'M15'
        ? fmtNum(commodity.quant_regime?.atr_14?.M15, digits)
        : timeframe === 'D1'
          ? fmtNum(commodity.quant_regime?.atr_14?.D1, digits)
          : fmtNum(commodity.quant_regime?.atr_14?.H1, digits);

  const overlayToggles = [
    { key: 'smc', label: copy.overlaySmc, active: showSmc, onToggle: () => setShowSmc((v) => !v) },
    { key: 'vwap', label: copy.overlayVwap, active: showVwap, onToggle: () => setShowVwap((v) => !v) },
    { key: 'liq', label: copy.overlayLiq, active: showLiquidity, onToggle: () => setShowLiquidity((v) => !v) },
  ];

  return (
    <section
      aria-label={`${commodity.meta.symbol} interactive price chart`}
      className="flex h-full flex-col overflow-hidden rounded-lg border border-white/[0.07] bg-[#11161E]"
    >
      {/* Clean Chart Controls Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] px-5 py-3">
        {/* Timeframe Selector */}
        <div
          className="inline-flex items-center rounded-md bg-[#0B0F14] p-0.5"
          role="group"
          aria-label="Chart timeframe"
        >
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

        {/* Quiet Neutral Overlay Switches (SMC / VWAP / Liquidity) */}
        <div className="flex flex-wrap items-center gap-4" role="group" aria-label="Chart overlays">
          {overlayToggles.map((item) => (
            <button
              key={item.key}
              type="button"
              role="switch"
              aria-checked={item.active}
              onClick={item.onToggle}
              className="inline-flex items-center gap-2 text-[13px] transition-colors whitespace-nowrap shrink-0"
            >
              <span
                aria-hidden="true"
                className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                  item.active ? 'bg-[#94A3B8]/40' : 'bg-[#0B0F14] ring-1 ring-white/[0.12]'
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
        </div>
      </div>

      {/* Single-Row Candle & Telemetry Readout Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#0B0F14]/60 px-5 py-2 font-mono text-[13px] tabular-nums text-[#94A3B8]">
        <div dir="ltr" className="flex flex-wrap items-center gap-3">
          <span className="text-[#CBD5E1]">{activeCandle.t.slice(5)}</span>
          <span>O {fmtNum(activeCandle.o, digits)}</span>
          <span>H {fmtNum(activeCandle.h, digits)}</span>
          <span>L {fmtNum(activeCandle.l, digits)}</span>
          <span className={isUpActive ? 'text-[#10B981]' : 'text-[#EF4444]'}>
            C {fmtNum(activeCandle.c, digits)}
          </span>
        </div>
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

      {/* SVG Interactive Candlestick Canvas (always LTR for standard financial chart coordinates) */}
      <div dir="ltr" className="relative flex flex-1 items-center bg-[#0B0F14] p-2">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-full w-full select-none"
          data-testid="gold-candlestick-svg"
          onMouseLeave={() => setHoverIdx(null)}
        >
          {/* Horizontal Price Grid */}
          {gridLines.map((g, i) => (
            <g key={i}>
              <line
                x1={padLeft}
                y1={g.y}
                x2={width - padRight}
                y2={g.y}
                stroke="rgba(255,255,255,0.05)"
                strokeWidth={1}
              />
              <text
                x={width - padRight + 8}
                y={g.y + 4}
                fill="#64748B"
                fontSize="11"
                fontFamily="IBM Plex Mono, monospace"
              >
                {fmtNum(g.price, digits)}
              </text>
            </g>
          ))}

          {/* SMC Shaded Zones (FVG & OB) */}
          {showSmc &&
            activeSmc?.nearest_fvg_bearish &&
            isInRange(activeSmc.nearest_fvg_bearish.low) &&
            typeof activeSmc.nearest_fvg_bearish.high === 'number' && (
              <rect
                x={padLeft}
                y={priceToY(Math.min(activeSmc.nearest_fvg_bearish.high, chartMath.maxPrice))}
                width={plotWidth}
                height={Math.max(
                  4,
                  priceToY(Math.max(activeSmc.nearest_fvg_bearish.low, chartMath.minPrice)) -
                    priceToY(Math.min(activeSmc.nearest_fvg_bearish.high, chartMath.maxPrice)),
                )}
                fill="rgba(239, 68, 68, 0.10)"
                stroke="rgba(239, 68, 68, 0.30)"
                strokeDasharray="3 3"
              />
            )}

          {showSmc &&
            activeSmc?.nearest_ob_bearish &&
            isInRange(activeSmc.nearest_ob_bearish.low) &&
            typeof activeSmc.nearest_ob_bearish.high === 'number' && (
              <rect
                x={padLeft}
                y={priceToY(Math.min(activeSmc.nearest_ob_bearish.high, chartMath.maxPrice))}
                width={plotWidth}
                height={Math.max(
                  3,
                  priceToY(Math.max(activeSmc.nearest_ob_bearish.low, chartMath.minPrice)) -
                    priceToY(Math.min(activeSmc.nearest_ob_bearish.high, chartMath.maxPrice)),
                )}
                fill="rgba(245, 158, 11, 0.08)"
                stroke="rgba(245, 158, 11, 0.28)"
              />
            )}

          {showSmc && activeSmc && isInRange(activeSmc.bos_level) && (
            <line
              x1={padLeft}
              y1={priceToY(activeSmc.bos_level)}
              x2={width - padRight}
              y2={priceToY(activeSmc.bos_level)}
              stroke="#EF4444"
              strokeWidth={1}
              strokeDasharray="5 4"
              opacity={0.75}
            />
          )}

          {/* VWAP & Volume Profile Reference Lines */}
          {showVwap &&
            vwapLines.map((lvl) => (
              <line
                key={lvl.label}
                x1={padLeft}
                y1={priceToY(lvl.price)}
                x2={width - padRight}
                y2={priceToY(lvl.price)}
                stroke={lvl.color}
                strokeWidth={lvl.label === 'VWAP' || lvl.label === 'POC' ? 1.2 : 0.9}
                strokeDasharray={lvl.label === 'VWAP' ? 'none' : '4 3'}
                opacity={0.72}
              />
            ))}

          {/* Liquidity Pool Lines (Calm Neutral Slate — zero purple) */}
          {showLiquidity &&
            liquidityLines.map((lvl) => (
              <line
                key={lvl.label}
                x1={padLeft}
                y1={priceToY(lvl.price)}
                x2={width - padRight}
                y2={priceToY(lvl.price)}
                stroke={lvl.swept ? '#64748B' : '#94A3B8'}
                strokeWidth={1}
                strokeDasharray="2 3"
                opacity={0.65}
              />
            ))}

          {/* Invalidation Reference Lines */}
          {showSmc && bullInvalidation && isInRange(bullInvalidation) && (
            <line
              x1={padLeft}
              y1={priceToY(bullInvalidation)}
              x2={width - padRight}
              y2={priceToY(bullInvalidation)}
              stroke="#10B981"
              strokeWidth={0.9}
              strokeDasharray="2 4"
              opacity={0.5}
            />
          )}
          {showSmc && bearInvalidation && isInRange(bearInvalidation) && (
            <line
              x1={padLeft}
              y1={priceToY(bearInvalidation)}
              x2={width - padRight}
              y2={priceToY(bearInvalidation)}
              stroke="#EF4444"
              strokeWidth={0.9}
              strokeDasharray="2 4"
              opacity={0.5}
            />
          )}

          {/* Volume Divider */}
          <line
            x1={padLeft}
            y1={padTop + pricePlotHeight + 6}
            x2={width - padRight}
            y2={padTop + pricePlotHeight + 6}
            stroke="rgba(255,255,255,0.06)"
            strokeWidth={1}
          />

          {/* Candles & Volume Bars */}
          {candles.map((c, idx) => {
            const xCenter = padLeft + idx * stepX + stepX / 2;
            const isUp = c.c >= c.o;
            const color = isUp ? '#10B981' : '#EF4444';
            const yHigh = priceToY(c.h);
            const yLow = priceToY(c.l);
            const yOpen = priceToY(c.o);
            const yClose = priceToY(c.c);
            const bodyTop = Math.min(yOpen, yClose);
            const bodyHeight = Math.max(1.8, Math.abs(yClose - yOpen));

            const volBarH = (c.v / chartMath.maxVol) * (volHeight - 6);
            const volY = height - padBottom - volBarH;

            return (
              <g key={`${c.t}-${idx}`}>
                <rect
                  x={padLeft + idx * stepX}
                  y={padTop}
                  width={stepX}
                  height={plotHeight}
                  fill={hoverIdx === idx ? 'rgba(255, 255, 255, 0.04)' : 'transparent'}
                  onMouseEnter={() => setHoverIdx(idx)}
                />
                <line
                  x1={xCenter}
                  y1={yHigh}
                  x2={xCenter}
                  y2={yLow}
                  stroke={color}
                  strokeWidth={1.3}
                />
                <rect
                  x={xCenter - candleWidth / 2}
                  y={bodyTop}
                  width={candleWidth}
                  height={bodyHeight}
                  fill={color}
                />
                <rect
                  x={xCenter - candleWidth / 2}
                  y={volY}
                  width={candleWidth}
                  height={Math.max(1, volBarH)}
                  fill={isUp ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.28)'}
                />
              </g>
            );
          })}

          {/* Collision-Resolved Overlay Labels with Clean Scrim Backdrops */}
          {resolvedLabels.map((lbl) => {
            const approxWidth = lbl.text.length * 6.2 + 10;
            const rectX =
              lbl.align === 'start'
                ? lbl.x - 4
                : lbl.align === 'middle'
                  ? lbl.x - approxWidth / 2
                  : lbl.x - approxWidth + 4;
            return (
              <g key={lbl.id} pointerEvents="none">
                <rect
                  x={rectX}
                  y={lbl.y - 10.5}
                  width={approxWidth}
                  height={14}
                  rx={2}
                  fill="rgba(11, 15, 20, 0.88)"
                />
                <text
                  x={lbl.x}
                  y={lbl.y}
                  textAnchor={lbl.align}
                  fill={lbl.color}
                  fontSize="10"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {lbl.text}
                </text>
              </g>
            );
          })}

          {/* Live Bid Horizontal Line & Right Price Tag (Calm Neutral Elevated Tag) */}
          {isInRange(commodity.meta.bid) && (
            <g>
              <line
                x1={padLeft}
                y1={priceToY(commodity.meta.bid)}
                x2={width - padRight}
                y2={priceToY(commodity.meta.bid)}
                stroke="#94A3B8"
                strokeWidth={1}
                strokeDasharray="2 2"
              />
              <rect
                x={width - padRight + 2}
                y={priceToY(commodity.meta.bid) - 9}
                width={76}
                height={18}
                rx={2}
                fill="#171E29"
                stroke="rgba(255,255,255,0.22)"
              />
              <text
                x={width - padRight + 7}
                y={priceToY(commodity.meta.bid) + 3.5}
                fill="#E6EDF3"
                fontSize="10.5"
                fontWeight="600"
                fontFamily="IBM Plex Mono, monospace"
              >
                {fmtNum(commodity.meta.bid, digits)}
              </text>
            </g>
          )}

          {/* X-Axis Timestamps */}
          {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
            const idx = Math.min(candles.length - 1, Math.floor(ratio * (candles.length - 1)));
            const candle = candles[idx];
            const x = padLeft + idx * stepX + stepX / 2;
            const shortTime = candle.t.slice(5);
            return (
              <text
                key={ratio}
                x={Math.min(width - padRight - 36, Math.max(padLeft + 2, x - 26))}
                y={height - 10}
                fill="#64748B"
                fontSize="10.5"
                fontFamily="IBM Plex Mono, monospace"
              >
                {shortTime}
              </text>
            );
          })}
        </svg>
      </div>
    </section>
  );
};
