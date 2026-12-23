// Función serverless de Vercel: perfil de horizonte lejano (montañas, cerros) de PVGIS, calculado con su modelo de elevación.
// GET /api/horizon?lat=-33.42&lon=-70.62
// PVGIS da el azimut A con 0 = sur, −90 = este, 90 = oeste; se devuelve con 0 = norte en sentido horario (az = A + 180),
// igual que el resto del simulador, ordenado de 0 a 360°.
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const lat = Number(url.searchParams.get('lat')), lon = Number(url.searchParams.get('lon'));
  if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return Response.json({ error: 'lat/lon inválidos' }, { status: 400 });
  }
  const api = `https://re.jrc.ec.europa.eu/api/v5_3/printhorizon?lat=${lat}&lon=${lon}&outputformat=json`;
  const r = await fetch(api);
  if (!r.ok) return Response.json({ error: `PVGIS respondió ${r.status}`, detalle: await r.text() }, { status: 502 });
  if (!r.headers.get('content-type')?.includes('json')) return Response.json({ error: 'PVGIS está fuera de servicio' }, { status: 503 }); // ver api/pvgis.ts
  const data = await r.json();
  const rows: { A: number; H_hor: number }[] = data?.outputs?.horizon_profile ?? [];
  const pts = rows
    .map(x => ({ az: (((Number(x.A) + 180) % 360) + 360) % 360, el: Math.max(0, Number(x.H_hor) || 0) }))
    .filter(x => isFinite(x.az))
    .sort((a, b) => a.az - b.az)
    // A = −180 y A = 180 son el mismo punto (norte): queda uno solo
    .filter((x, i, a) => i === 0 || x.az - a[i - 1].az > 1e-6);
  if (pts.length < 4) return Response.json({ error: 'PVGIS no devolvió un perfil de horizonte' }, { status: 502 });
  return Response.json({ lat, lon, fuente: 'PVGIS v5.3 (modelo de elevación)', az: pts.map(x => x.az), el: pts.map(x => x.el) }, {
    headers: { 'Cache-Control': 'public, s-maxage=2592000, stale-while-revalidate=86400' },
  });
}
