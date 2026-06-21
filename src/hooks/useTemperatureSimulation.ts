import { useEffect, useRef } from 'react';
import { useMonitorStore } from '../store/useMonitorStore';

export function useTemperatureSimulation() {
  const tick = useMonitorStore(s => s.tickTemperature);
  const evalPeak = useMonitorStore(s => s.evaluatePeakShaving);
  const rafRef = useRef<number>();
  const lastTickRef = useRef<number>(0);
  const lastPeakRef = useRef<number>(0);

  useEffect(() => {
    evalPeak();
  }, [evalPeak]);

  useEffect(() => {
    const INTERVAL = 500;
    const PEAK_INTERVAL = 1000;

    const loop = () => {
      const now = performance.now();
      if (now - lastTickRef.current >= INTERVAL) {
        tick();
        lastTickRef.current = now;
      }
      if (now - lastPeakRef.current >= PEAK_INTERVAL) {
        evalPeak();
        lastPeakRef.current = now;
      }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [tick, evalPeak]);
}
