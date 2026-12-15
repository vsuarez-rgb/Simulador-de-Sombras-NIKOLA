import { useMemo } from 'react';
import { comparePanel, type ElecResult } from '../engine/sim';
import { useSim } from '../sim/useSim';
import { useStore } from '../store';

const n = (x: number, d = 0) => x.toLocaleString('es-CL', { minimumFractionDigits: d, maximumFractionDigits: d });
const kwh = (x: number) => n(Math.abs(x), Math.abs(x) < 100 ? 1 : 0);

/** Generación de toda la instalación con y sin un panel: muestra en simple si ese panel ayuda o perjudica. */
export default function CompararPanel({ elec, periodo }: { elec: ElecResult | null; periodo: string }) {
  const { lay, rs } = useSim();
  const selModule = useStore(s => s.selModule), set = useStore(s => s.set), setElec = useStore(s => s.setElec);
  const list = useMemo(() => {
    if (!elec || elec.mods.length !== lay.modules.length) return [];
    return lay.modules.map((m, i) => ({ i, id: m.id, key: m.key, c: comparePanel(elec, i) })).filter((x): x is typeof x & { c: NonNullable<typeof x.c> } => !!x.c);
  }, [elec, lay]);
  if (!list.length) return <p className="note">Simula el día o el año (paso Simular) para comparar la generación con y sin un panel.</p>;
  const peores = [...list].sort((a, b) => a.c.frac - b.c.frac), x = list.find(q => q.i === selModule) ?? peores[0], { c } = x;
  const nivel = c.frac < -0.005 ? 'malo' : c.frac < 0.3 ? 'poco' : 'bien';
  const conOpt = !rs.optimized.includes(x.i) && rs.compat.nivel !== 'bloqueado' && c.opt - c.con > 0.01 * c.ref;
  const filas: [string, number, string][] = [['Con este panel', c.con, 'con'], ['Sin este panel', c.sin, 'sin'], ...(conOpt ? [['Con este panel + optimizador', c.opt, 'opt'] as [string, number, string]] : [])];
  const max = Math.max(...filas.map(f => f[1])) || 1, dif = (v: number) => v - c.con;
  return (
    <div className="cmp">
      <div className="cmphead">
        <label>Panel<select value={x.i} onChange={e => set({ selModule: +e.target.value })}>{list.map(q => <option key={q.i} value={q.i}>{q.id}</option>)}</select></label>
        <span className="note">Los que menos aportan:</span>
        {peores.slice(0, 3).map(q => <button key={q.i} className={'btn ter sm' + (q.i === x.i ? ' on' : '')} onClick={() => set({ selModule: q.i })}>{q.id}</button>)}
      </div>
      <div className={'verd ' + nivel}>
        {nivel === 'malo' ? <><b>Este panel perjudica a la instalación.</b> Sin él se generarían {kwh(c.aporte)} kWh más en el {periodo}.</>
          : nivel === 'poco' ? <><b>Este panel casi no aporta.</b> {c.aporte < 0 ? 'Con o sin él se genera prácticamente lo mismo' : `Suma ${kwh(c.aporte)} kWh en el ${periodo}, solo el ${n(100 * c.frac)} % de lo que daría sin sombra`}.</>
            : <><b>Este panel sí conviene.</b> Suma {kwh(c.aporte)} kWh en el {periodo}, {c.frac >= 0.995 ? 'todo lo que daría sin sombra' : `el ${n(100 * c.frac)} % de lo que daría sin sombra`}.</>}
      </div>
      {filas.map(([t, v, k]) => (
        <div className="cmprow" key={k}>
          <span>{t}</span>
          <div className="track"><div className={'fill ' + k} style={{ width: `${(100 * v) / max}%` }} /></div>
          <b>{n(v)} kWh</b>
          <i className={k === 'con' ? '' : dif(v) >= 0 ? 'up' : 'down'}>{k === 'con' ? '' : `${dif(v) >= 0 ? '+' : '−'}${kwh(dif(v))} kWh (${dif(v) >= 0 ? '+' : '−'}${n((100 * Math.abs(dif(v))) / (c.con || 1), 1)} %)`}</i>
        </div>))}
      <div className="addrow"><button className="btn ter sm" title="Lo saca del sistema; después hay que volver a simular" onClick={() => { setElec({ excluidos: [...useStore.getState().project.elec.excluidos.filter(k => k !== x.key), x.key] }); set({ selModule: x.i }); }}>Excluir este panel</button></div>
      <p className="note">Energía DC de toda la instalación en el {periodo} simulado. «Sin este panel» mantiene los demás en sus mismos strings y no descuenta la sombra que el propio panel haga sobre otros. También puedes elegir el panel con un clic en el 3D o en la tabla.</p>
    </div>
  );
}
