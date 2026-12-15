import { useMemo } from 'react';
import { comparePanel, moduleImpact, type ElecResult } from '../engine/sim';
import { useSim } from '../sim/useSim';
import { useStore } from '../store';

const n = (x: number, d = 0) => x.toLocaleString('es-CL', { minimumFractionDigits: d, maximumFractionDigits: d });
const kwh = (x: number) => n(Math.abs(x), Math.abs(x) < 100 ? 1 : 0);
const signo = (x: number) => `${x >= 0 ? '+' : '−'}${kwh(x)} kWh`;
const hs = (x: number) => `${n(x)} h`;

/** Generación de toda la instalación con y sin un panel: muestra en simple si ese panel ayuda o perjudica, y por qué. */
export default function CompararPanel({ elec, periodo }: { elec: ElecResult | null; periodo: string }) {
  const { lay, rs } = useSim();
  const selModule = useStore(s => s.selModule), set = useStore(s => s.set), setElec = useStore(s => s.setElec), mpptMin = useStore(s => s.project.elec.mpptMin);
  const list = useMemo(() => {
    if (!elec || elec.mods.length !== lay.modules.length) return [];
    return lay.modules.map((m, i) => ({ i, id: m.id, key: m.key, e: elec.mods[i], c: comparePanel(elec, i) })).filter((x): x is typeof x & { c: NonNullable<typeof x.c> } => !!x.c);
  }, [elec, lay]);
  if (!elec || elec.mods.length !== lay.modules.length) return <p className="note">Simula el día o el año (paso Simular) para comparar la generación con y sin un panel.</p>;
  if (!list.length) return <div className="warn">⚠ Ningún panel está en un string: asígnalos en el paso Eléctrico y vuelve a simular.</div>;
  const peores = list.filter(q => !q.e.fuera).sort((a, b) => a.c.frac - b.c.frac), elegido = lay.modules[selModule], sinString = !!elegido && elec.mods[selModule].s < 0;
  const x = list.find(q => q.i === selModule) ?? peores[0] ?? list[0];
  const head = (
    <div className="cmphead">
      <label>Panel<select value={sinString ? '' : x.i} onChange={e => set({ selModule: +e.target.value })}>{sinString && <option value="" disabled>{elegido.id}</option>}{list.map(q => <option key={q.i} value={q.i}>{q.id}</option>)}</select></label>
      {peores.length > 0 && <span className="note">Los que menos aportan:</span>}
      {peores.slice(0, 3).map(q => <button key={q.i} className={'btn ter sm' + (!sinString && q.i === x.i ? ' on' : '')} onClick={() => set({ selModule: q.i })}>{q.id}</button>)}
    </div>);
  if (sinString) return <div className="cmp">{head}<div className="verd poco"><b>{elegido.id}: sin string.</b> No está conectado, así que no suma ni resta energía. Asígnale un string en el paso Eléctrico y vuelve a simular.</div></div>;
  const { c, e } = x, imp = moduleImpact(e), st = elec.strings[e.s];
  if (e.fuera) return (
    <div className="cmp">{head}
      <div className="verd poco"><b>String fuera de ventana MPPT.</b> {st.name} tiene {st.n} {st.n === 1 ? 'panel' : 'paneles'} y {st.n > 1 ? 'al sacar uno queda' : 'ya está'} bajo el voltaje mínimo del inversor ({mpptMin} V). La comparación mediría la caída de todo el string, no el aporte de este panel, por eso no se muestra.</div>
      <p className="note">Pérdida propia del panel por sombra: {kwh(imp.propia)} kWh en el {periodo} ({n((100 * imp.propia) / c.ref, 1)} %). Para evaluarlo, agrega paneles al string o júntalo con otro en el paso Eléctrico.</p>
    </div>);
  const nivel = c.frac < -0.005 ? 'malo' : c.frac < 0.3 ? 'poco' : 'bien';
  const conOpt = !rs.optimized.includes(x.i) && rs.compat.nivel !== 'bloqueado' && c.opt - c.con > 0.01 * c.ref;
  const filas: [string, number, string][] = [['Con este panel', c.con, 'con'], ['Sin este panel', c.sin, 'sin'], ...(conOpt ? [['Con este panel + optimizador', c.opt, 'opt'] as [string, number, string]] : [])];
  const max = Math.max(...filas.map(f => f[1])) || 1, dif = (v: number) => v - c.con;
  // lo que daría solo (en su MPP) frente a lo que suma en el string; el resto es desajuste que habría aun sin su sombra
  const solo = c.ref - imp.propia, resto = c.aporte - (solo - imp.costo), menos = solo - c.aporte;
  return (
    <div className="cmp">
      {head}
      <div className={'verd ' + nivel}>
        {nivel === 'malo' ? <><b>Este panel perjudica a la instalación.</b> Sin él se generarían {kwh(c.aporte)} kWh más en el {periodo}.</>
          : nivel === 'poco' ? <><b>Este panel casi no aporta.</b> {c.aporte < 0 ? 'Con o sin él se genera prácticamente lo mismo' : `Suma ${kwh(c.aporte)} kWh en el ${periodo}, solo el ${n(100 * c.frac)} % de lo que daría sin sombra`}.</>
            : <><b>En energía, este panel sí conviene.</b> Suma {kwh(c.aporte)} kWh en el {periodo}, {c.frac >= 0.995 ? 'todo lo que daría sin sombra' : `el ${n(100 * c.frac)} % de lo que daría sin sombra`}.</>}
      </div>
      {filas.map(([t, v, k]) => (
        <div className="cmprow" key={k}>
          <span>{t}</span>
          <div className="track"><div className={'fill ' + k} style={{ width: `${(100 * v) / max}%` }} /></div>
          <b>{n(v)} kWh</b>
          <i className={k === 'con' ? '' : dif(v) >= 0 ? 'up' : 'down'}>{k === 'con' ? '' : `${signo(dif(v))} (${dif(v) >= 0 ? '+' : '−'}${n((100 * Math.abs(dif(v))) / (c.con || 1), 1)} %)`}</i>
        </div>))}
      <div className="lbl" style={{ marginTop: 10 }}>Cuándo suma y cuándo resta</div>
      <table className="flujo"><tbody>
        <tr><td>Al sol, sin sombra directa ({hs(e.hSol)})</td><td className={e.sol >= 0 ? 'up' : 'down'}>{signo(e.sol)}</td></tr>
        <tr><td>Con sombra ({hs(e.hSombra)}): lo que alcanza a sumar</td><td className="up">{signo(e.suma)}</td></tr>
        <tr><td>Con sombra: lo que le resta al string</td><td className="down">−{kwh(e.resta)} kWh</td></tr>
        <tr className="tot"><td>Aporte neto al string</td><td>{signo(c.aporte)}</td></tr>
      </tbody></table>
      <div className="lbl" style={{ marginTop: 10 }}>De lo que daría sin sombra a lo que suma</div>
      <table className="flujo"><tbody>
        <tr><td>Sin sombra daría</td><td>{kwh(c.ref)} kWh</td></tr>
        <tr><td>Pérdida propia (lo que pierde el panel solo)</td><td className="down">−{kwh(imp.propia)} kWh</td></tr>
        <tr><td>Costo en el string (lo que pierden los demás por su sombra)</td><td className={imp.costo > 0 ? 'down' : 'up'}>{signo(-imp.costo)}</td></tr>
        {Math.abs(resto) >= 0.05 && <tr><td title="Diferencia que habría aunque este panel no tuviera sombra: los demás tampoco están todos en su punto óptimo">Desajuste con los demás paneles ⓘ</td><td className={resto < 0 ? 'down' : 'up'}>{signo(resto)}</td></tr>}
        <tr className="tot"><td>Aporte neto al string</td><td>{signo(c.aporte)}</td></tr>
      </tbody></table>
      <p className="note">{menos > 0.05
        ? `Solo, este panel entregaría ${kwh(solo)} kWh; en el string ${c.aporte < 0 ? 'resta' : 'suma'} ${kwh(c.aporte)}: una diferencia de ${kwh(menos)} kWh. En serie todos llevan la misma corriente: cuando la sombra limita a este panel, o bajan todos un poco, o la corriente se lo salta por sus diodos bypass y se pierde lo que aún podía dar. ${imp.costo >= menos / 2 ? 'Esa diferencia es principalmente su costo en el string.' : 'Aquí la diferencia viene sobre todo del desajuste con los demás paneles, no de su sombra.'}`
        : `Solo, este panel entregaría ${kwh(solo)} kWh, y en el string suma prácticamente lo mismo o algo más: su sombra casi no les cuesta energía a los demás.`}</p>
      <div className="addrow"><button className="btn ter sm" title="Lo saca del sistema; después hay que volver a simular" onClick={() => { setElec({ excluidos: [...useStore.getState().project.elec.excluidos.filter(k => k !== x.key), x.key] }); set({ selModule: x.i }); }}>Excluir este panel</button></div>
      <p className="note">Energía DC de toda la instalación en el {periodo} simulado. Solo compara energía, no costos. «Sin este panel» mantiene los demás en sus mismos strings y no descuenta la sombra que el propio panel haga sobre otros.</p>
    </div>
  );
}
