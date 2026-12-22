// Luz que deja pasar la copa de un árbol: nada (opaca) o un porcentaje por mes, que parte con valores de árbol caduco. La usan la interfaz guiada y la técnica.
import { transCaduco, transDe, type Obstacle } from '../engine/project';
import { MESES } from '../sim/sunpath';
import { useStore } from '../store';
import { Num, Row, Seg } from './ui';

const P = (v: number) => +(v * 100).toFixed(1);

export default function CopaLuz({ o }: { o: Obstacle }) {
  const lat = useStore(s => s.project.site.lat), base = transCaduco(lat), { setObs } = useStore.getState();
  const t = transDe(o) ?? Array<number>(12).fill(0), pon = (trans: number[] | undefined) => setObs(o.id, { trans });
  // se mira el dato guardado: con los 12 meses en 0 % la copa es opaca, pero los campos siguen a la vista
  const porMes = !!o.trans, partida = t.every((x, i) => x === base[i]);
  const media = t.reduce((a, b) => a + b, 0) / 12;
  return (
    <div className="copaluz">
      <label className="lblsm">Luz que pasa por la copa</label>
      <Seg value={porMes ? 'mes' : 'opaca'} options={[['opaca', 'Nada (opaca)'], ['mes', 'Según el mes']]}
        onChange={x => { if ((x === 'mes') !== porMes) pon(x === 'mes' ? base : undefined); }} />
      {porMes && <>
        {[0, 3, 6, 9].map(i0 => <Row cols={3} key={i0}>{[i0, i0 + 1, i0 + 2].map(i =>
          <Num key={i} label={MESES[i]} unit="%" value={P(t[i])} step={5} min={0} max={100} onChange={v => { if (v !== P(t[i])) pon(t.map((x, j) => (j === i ? v / 100 : x))); }} />)}</Row>)}
        <Row><Num label={t.every(x => x === t[0]) ? 'Todos los meses' : 'Todos (ahora, promedio)'} unit="%" value={P(media)} step={5} min={0} max={100} onChange={v => { if (v !== P(media)) pon(Array<number>(12).fill(v / 100)); }} /></Row>
        {!partida && <button className="btn ter" onClick={() => pon(base)}>Volver a los valores de árbol caduco</button>}
        <p className="note">0 % = tapa todo; 100 % = como si no hubiera copa. El tronco siempre tapa. {partida && <>Valores de partida, <b>no medidos en tu árbol</b>: el 50 % sin hojas y el 10 % con hojas vienen de árboles de Suecia; los meses son un supuesto. </>}Cámbialos según lo que veas en terreno.</p>
      </>}
    </div>
  );
}
