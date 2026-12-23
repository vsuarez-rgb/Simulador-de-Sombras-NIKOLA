// Función serverless de Vercel: descarga el año meteorológico típico (TMY) de PVGIS y lo devuelve compacto.
// GET /api/pvgis?lat=-33.45&lon=-70.66[&rapida=1]
// rapida=1 (Simulación rápida): PVGIS 5.3 y usehorizon=0, para que la pérdida por horizonte la calcule y muestre solo el simulador.
// usehorizon=1 (lo que PVGIS usa por defecto): con el sol tras su horizonte topográfico, Gb(n) viene en 0 y G(h) = Gd(h);
// Gd(h) no cambia. El simulador vuelve a poner la directa en 0 con su perfil de horizonte (/api/horizon, el mismo modelo
// de elevación de PVGIS): repetirlo no cambia nada, y la difusa tapada la descuenta solo el simulador. No se resta dos veces.
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const lat = Number(url.searchParams.get('lat')), lon = Number(url.searchParams.get('lon'));
  if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return Response.json({ error: 'lat/lon inválidos' }, { status: 400 });
  }
  const rapida = url.searchParams.get('rapida') === '1', ver = rapida ? '5.3' : '5.2';
  const api = `https://re.jrc.ec.europa.eu/api/v${ver.replace('.', '_')}/tmy?lat=${lat}&lon=${lon}&usehorizon=${rapida ? 0 : 1}&outputformat=json`;
  const r = await fetch(api);
  if (!r.ok) return Response.json({ error: `PVGIS respondió ${r.status}`, detalle: await r.text() }, { status: 502 });
  // en sus mantenciones PVGIS redirige a una página web y responde 200: eso no es un dato
  if (!r.headers.get('content-type')?.includes('json')) return Response.json({ error: 'PVGIS está fuera de servicio' }, { status: 503 });
  const data = await r.json();
  const rows: Record<string, number | string>[] = data?.outputs?.tmy_hourly ?? [];
  // time(UTC) = "20070101:0010" → mes, día, hora decimal
  const hours = rows.map(row => {
    const t = String(row['time(UTC)']);
    return {
      y: Number(t.slice(0, 4)), m: Number(t.slice(4, 6)), d: Number(t.slice(6, 8)), h: Number(t.slice(9, 11)) + Number(t.slice(11, 13)) / 60,
      ghi: Number(row['G(h)']) || 0, dni: Number(row['Gb(n)']) || 0, dhi: Number(row['Gd(h)']) || 0, ta: Number(row['T2m']),
    };
  });
  return Response.json({ lat, lon, fuente: `PVGIS v${ver} TMY`, base: data?.inputs?.meteo_data?.radiation_db ?? null, n: hours.length, hours }, {
    headers: { 'Cache-Control': 'public, s-maxage=2592000, stale-while-revalidate=86400' },
  });
}
