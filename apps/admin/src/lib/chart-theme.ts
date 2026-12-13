import type { ECharts, EChartsOption } from 'echarts';
import { useEffect, useRef } from 'react';

// Canvas cannot read CSS variables, so the token values are repeated here.
const INK = '#14231C';
const MUTED = '#6B7A73';
const LINE = '#E3E8E4';

export function chartTheme(): object {
  return {
    color: ['#174B35', '#4A7160', '#D3A734', '#9DB8AA', '#6B7A73'],
    backgroundColor: 'transparent',
    textStyle: { fontFamily: 'Inter, system-ui, sans-serif', fontSize: 12, color: MUTED },
    animation: !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
    animationDuration: 600,
    grid: { left: 8, right: 32, top: 16, bottom: 8, containLabel: true },
    categoryAxis: { axisLine: { lineStyle: { color: LINE } }, axisTick: { show: false }, axisLabel: { color: MUTED }, splitLine: { show: false } },
    valueAxis: { axisLine: { show: false }, axisTick: { show: false }, axisLabel: { color: MUTED }, splitLine: { lineStyle: { color: LINE } } },
    legend: { top: 0, left: 0, icon: 'roundRect', itemWidth: 10, itemHeight: 10, textStyle: { color: INK } },
    tooltip: {
      backgroundColor: '#FFFFFF', borderColor: LINE, borderWidth: 1, padding: [8, 12],
      textStyle: { color: INK, fontSize: 12 }, extraCssText: 'border-radius:10px;box-shadow:none;',
    },
  };
}

// ECharts is imported on demand so it lands in its own chunk.
export async function initChart(el: HTMLElement): Promise<ECharts> {
  const echarts = await import('echarts');
  return echarts.init(el, chartTheme());
}

// Renders `option` into the returned element ref; re-renders when `option` changes.
export function useChart<T extends HTMLElement>(option: EChartsOption) {
  const el = useRef<T>(null);
  useEffect(() => {
    let chart: ECharts | undefined;
    let cancelled = false;
    const resize = () => chart?.resize();
    void initChart(el.current!).then((c) => {
      if (cancelled) { c.dispose(); return; }
      chart = c;
      c.setOption(option);
    });
    window.addEventListener('resize', resize);
    return () => { cancelled = true; window.removeEventListener('resize', resize); chart?.dispose(); };
  }, [option]);
  return el;
}
