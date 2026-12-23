/// <reference lib="webworker" />
import type { Difusa, Layout } from './engine';
import type { ElecSetup } from './electrical';
import type { Umbral, Weather } from './project';
import { escenariosInforme } from './escenarios';
import { recommend } from './recommend';
import { simulateDay, simulateYearClear, simulateYearWeather, type SimParams } from './sim';

type Msg =
  | { job: 'dia'; lay: Layout; fdiff: Difusa; sp: SimParams; es: ElecSetup | null; y: number; m: number; d: number }
  | { job: 'anio'; lay: Layout; fdiff: Difusa; sp: SimParams; es: ElecSetup | null; y: number; clima: Weather | null }
  | { job: 'recomendar'; lay: Layout; fdiff: Difusa; sp: SimParams; es: ElecSetup; y: number; clima: Weather | null; umbral: Umbral }
  | { job: 'escenarios'; lay: Layout; fdiff: Difusa; sp: SimParams; es: ElecSetup; y: number; clima: Weather | null; umbral: Umbral; perd: number[]; bloqueado: boolean; conOpt: boolean };

self.onmessage = (e: MessageEvent<Msg>) => {
  const q = e.data;
  const progress = (f: number) => self.postMessage({ type: 'progress', f });
  try {
    const result = q.job === 'dia'
      ? simulateDay(q.lay, q.fdiff, q.sp, q.es, q.y, q.m, q.d)
      : q.job === 'recomendar' ? recommend(q.lay, q.fdiff, q.sp, q.es, q.y, q.umbral, q.clima, progress)
      : q.job === 'escenarios' ? escenariosInforme(q.lay, q.fdiff, q.sp, q.es, q.y, q.umbral, q.clima, q.perd, q.bloqueado, progress, q.conOpt)
      : q.clima ? simulateYearWeather(q.lay, q.fdiff, q.sp, q.es, q.clima, progress) : simulateYearClear(q.lay, q.fdiff, q.sp, q.es, q.y, progress);
    self.postMessage({ type: 'done', result });
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err) });
  }
};
