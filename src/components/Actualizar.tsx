import { useEffect, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';

/** Registra la app para que se pueda instalar y abrir sin internet, y avisa cuando hay una versión nueva. */
export default function Actualizar() {
  const [aplicar, setAplicar] = useState<(() => void) | null>(null);
  useEffect(() => {
    let reloj: ReturnType<typeof setInterval> | undefined;
    const actualizar = registerSW({
      onNeedRefresh: () => setAplicar(() => () => void actualizar(true)),
      // la app instalada puede quedar abierta días: busca una versión nueva cada hora
      onRegisteredSW: (_, r) => { if (r) reloj = setInterval(() => { if (navigator.onLine) r.update().catch(() => { /* sin conexión */ }); }, 36e5); },
    });
    return () => clearInterval(reloj);
  }, []);
  if (!aplicar) return null;
  return <div className="actualizar" role="status">Hay una versión nueva del simulador.
    <button className="btn pri sm" onClick={aplicar}>Actualizar</button><button className="btn ter" onClick={() => setAplicar(null)}>Después</button></div>;
}
