import { useEffect, useRef } from 'react';
import { ColorType, CrosshairMode, createChart, type UTCTimestamp } from 'lightweight-charts';
import type { Candle, Signal } from '../lib/types';
import { bollinger, ema, findPivots, lastConfirmed, recentConfirmed } from '../lib/indicators';
import type { SnrPreset } from '../lib/types';

interface Props {
  candles: Candle[];
  preset: SnrPreset;
  showEma?: boolean;
  showBB?: boolean;
  showSnr?: boolean;
  signal?: Signal | null;
  height?: number;
}

export function ChartPanel({ candles, preset, showEma = true, showBB = true, showSnr = true, signal, height = 400 }: Props) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || candles.length < 5) return;
    const chart = createChart(el, {
      width: el.clientWidth,
      height,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: '#8b97a8',
        fontFamily: 'Inter, system-ui, sans-serif'
      },
      grid: {
        vertLines: { color: 'rgba(139,151,168,0.08)' },
        horzLines: { color: 'rgba(139,151,168,0.08)' }
      },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: 'rgba(139,151,168,0.2)' },
      timeScale: { borderColor: 'rgba(139,151,168,0.2)', timeVisible: true, secondsVisible: false },
      localization: { priceFormatter: (p: number) => p.toFixed(2) }
    });

    const shown = candles.slice(-320);
    const candleSeries = chart.addCandlestickSeries({
      upColor: '#35c46a',
      downColor: '#f0554d',
      borderUpColor: '#35c46a',
      borderDownColor: '#f0554d',
      wickUpColor: '#35c46a',
      wickDownColor: '#f0554d'
    });
    candleSeries.setData(shown.map((c) => ({ time: c.time as UTCTimestamp, open: c.open, high: c.high, low: c.low, close: c.close })));

    if (showEma) {
      const closes = shown.map((c) => c.close);
      const e20 = ema(closes, 20);
      const e50 = ema(closes, 50);
      const e200 = ema(closes, 200);
      const addLine = (values: (number | null)[], color: string) => {
        const line = chart.addLineSeries({ color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
        const data = values
          .map((v, idx) => (v === null ? null : { time: shown[idx].time as UTCTimestamp, value: v }))
          .filter((d): d is { time: UTCTimestamp; value: number } => d !== null);
        line.setData(data);
      };
      addLine(e20, '#f2c14e');
      addLine(e50, '#4d9bf0');
      addLine(e200, '#b07cf5');
    }

    if (showBB) {
      const bb = bollinger(shown, 20, 2);
      const upper = chart.addLineSeries({ color: 'rgba(139,151,168,0.5)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      const lower = chart.addLineSeries({ color: 'rgba(139,151,168,0.5)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      const middle = chart.addLineSeries({ color: 'rgba(242,193,78,0.35)', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      upper.setData(bb.map((b, idx) => ({ time: shown[idx].time as UTCTimestamp, value: b.upper ?? shown[idx].close })));
      lower.setData(bb.map((b, idx) => ({ time: shown[idx].time as UTCTimestamp, value: b.lower ?? shown[idx].close })));
      middle.setData(bb.map((b, idx) => ({ time: shown[idx].time as UTCTimestamp, value: b.middle ?? shown[idx].close })));
    }

    if (showSnr) {
      const piv = findPivots(shown, presetLookback(preset), presetLookback(preset));
      const idx = shown.length - 1;
      const high = lastConfirmed(piv.highs, idx);
      const low = lastConfirmed(piv.lows, idx);
      if (high) {
        candleSeries.createPriceLine({ price: high.price, color: '#f0554d', lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: 'SNR high' });
      }
      if (low) {
        candleSeries.createPriceLine({ price: low.price, color: '#35c46a', lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: 'SNR low' });
      }
      const highs = recentConfirmed(piv.highs, idx, 2);
      if (highs.length === 2 && highs[0].index < highs[1].index) {
        const [a, b] = highs;
        const slope = (b.price - a.price) / (b.index - a.index);
        const line = chart.addLineSeries({ color: '#f2c14e', lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
        line.setData([
          { time: shown[a.index].time as UTCTimestamp, value: a.price },
          { time: shown[b.index].time as UTCTimestamp, value: b.price },
          { time: shown[idx].time as UTCTimestamp, value: b.price + slope * (idx - b.index) }
        ]);
      }
    }

    if (signal) {
      candleSeries.createPriceLine({ price: signal.entry, color: '#f2c14e', lineWidth: 2, lineStyle: 0, axisLabelVisible: true, title: 'Entry' });
      candleSeries.createPriceLine({ price: signal.SL, color: '#f0554d', lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: 'SL' });
      candleSeries.createPriceLine({ price: signal.TP1, color: '#35c46a', lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: 'TP' });
      candleSeries.setMarkers([
        {
          time: shown[shown.length - 1].time as UTCTimestamp,
          position: signal.direction === 'buy' ? 'belowBar' : 'aboveBar',
          color: signal.direction === 'buy' ? '#35c46a' : '#f0554d',
          shape: signal.direction === 'buy' ? 'arrowUp' : 'arrowDown',
          text: `${signal.direction.toUpperCase()} ${signal.lot}`
        }
      ]);
    }

    chart.timeScale().fitContent();
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) chart.applyOptions({ width: w });
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      chart.remove();
    };
  }, [candles, preset, showEma, showBB, showSnr, signal, height]);

  if (candles.length < 5) return <div className="empty">Data chart belum tersedia.</div>;
  return <div ref={ref} className="chart" />;
}

function presetLookback(preset: SnrPreset): number {
  return preset === 'low' ? 10 : preset === 'extra' ? 50 : 20;
}
