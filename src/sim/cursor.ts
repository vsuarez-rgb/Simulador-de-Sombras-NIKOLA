import { create } from 'zustand';
/** Posición del puntero en la planta (m) y escala (px/m), para la barra de estado. Aparte del store principal: cambia con cada movimiento. */
export const useCursor = create<{ x: number; y: number; s: number }>(() => ({ x: 0, y: 0, s: 0 }));
