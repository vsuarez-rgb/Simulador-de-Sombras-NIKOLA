# Simulador de Sombras FV · Nikola 

Simulador web de sombras por panel para instalaciones fijas (techo, suelo y carport).

## Qué hace
- Casa configurable: pisos, alto por piso, ancho/fondo, rotación, techo plano / 1 agua / 2 aguas / 4 aguas, pendiente, alero, parapeto.
- Campos de paneles ubicados libremente (arrastrables): coplanares al faldón o sobre bases inclinables 10–15°, 15–30°, 30–60°.
- Objetos que dan sombra (árbol, poste, edificio vecino, muro, chimenea, ladera) arrastrables, con cota en vivo hasta la casa.
- Sombra por celda (72 celdas/módulo) con raytracing analítico, difusa isotrópica bloqueada, pérdida eléctrica con 3 diodos bypass.
- Análisis instante / día / año. Año con cielo despejado, archivo de clima horario o PVGIS (TMY, vía `/api/pvgis`).
- Clima: archivos del **Explorador Solar** (Descargas → “Datos Horarios TMY SAM” o “Datos Horarios PVsyst”), EPW, PVGIS CSV/JSON
  y CSV genéricos. Detecta zona horaria y desfase horario automáticamente, y recalcula la directa si viene con el sol de otra hora (TMY de PVGIS). Transposición Perez (difusa circunsolar sombreada como la directa).
- Modelo eléctrico detallado: curva IV por celda (diodo simple ajustado a la ficha), 3 diodos bypass, strings en serie,
  strings en paralelo por MPPT, ventana de voltaje del inversor, temperatura (NOCT).
- Escenarios: sin sombra, configuración actual, string sin optimizadores, optimizadores en todos. Recomendaciones automáticas:
  dónde poner optimizadores (selectivos, tipo buck) y qué módulos conviene eliminar.
- **Traer vecinos** (paso Sombras): pone los edificios a 40 m de la casa como rectángulos editables, con el alto «por confirmar».
  Usa una copia de Overture Maps para Chile que sirve la propia app (`public/edificios`, unos 47 MB, licencia ODbL): solo se descarga la
  celda del lugar al apretar el botón. Se regenera con `herramientas/edificios/generar.py`.
- **Importar plano**: lee el PDF de AutoCAD (traspaso a contratista o set completo) en el navegador, sin enviarlo a ningún servidor, y crea
  los campos de paneles, un techo provisional, los strings y la foto aérea de fondo. Cada dato lleva su origen (plano, calculado, supuesto o tuyo)
  y los supuestos quedan en una lista por confirmar.
- **Modelo 3D** (paso Casa): abre una casa con techos de cualquier forma desde un archivo de [Roofer](https://github.com/3DBAG/roofer)
  (`.city.jsonl` o `.city.json`). Cada techo recibe paneles y toda la casa da sombra. La forma no se edita en el simulador.
  `herramientas/roofer/techos.py` genera el archivo desde una nube de puntos y el contorno de la casa, en tu computador, y
  `enderezar.py` le deja los bordes rectos (Roofer los entrega en zigzag con nubes de fotos). Es un borrador: revísalo con las fotos.
- Interfaz guiada con los 6 pasos. En el plano de la casa, cada lado de un rectángulo o una figura se puede dibujar con el mouse
  o escribir: largo (m) y ángulo (rumbo: 0° Norte, 90° Este).
  Deshacer y rehacer con Ctrl+Z / Ctrl+Y.
- Guardar/abrir proyecto (.json) y exportar CSV.

## Desarrollo
```bash
npm install
npm run dev          # http://localhost:5173 (sin /api)
npx vercel dev       # incluye la función /api/pvgis
```

## Publicar en Vercel
1. Sube esta carpeta a un repositorio de GitHub.
2. En vercel.com → Add New → Project → importa el repositorio. Vercel detecta Vite automáticamente
   (Build: `npm run build`, Output: `dist`). La carpeta `api/` se publica como función serverless.
3. Cada `git push` a `main` vuelve a publicar.

## Estructura
- `src/engine/engine.ts`  — sol (NOAA), cielo despejado, intersecciones, sombra por celda, modelo bypass.
- `src/proyectos.ts` — lista de proyectos del navegador (IndexedDB); pantallas en `src/components/Inicio.tsx`.
- `src/engine/rapida.ts` — simulación de generación (sin sombras), previa a distribuir los paneles; pantalla en `src/components/Generacion.tsx`.
- `src/engine/project.ts` — modelo del proyecto, geometría de la casa y techos, campos, obstáculos, distancias.
- `src/engine/electrical.ts` — curvas IV, bypass, strings, MPPT, optimizadores, análisis marginal.
- `src/engine/weather.ts` — lectura de archivos de clima y alineación horaria.
- `src/engine/sim.ts` / `worker.ts` — simulación día/año en un Web Worker.
- `src/plano/leerPlano.ts` — módulos, vistas, norte y strings desde los trazos del PDF (pdfjs-dist con versión fija: usa su formato interno).
- `src/plano/datosPlano.ts` — panel, inversor y potencia desde el texto del plano o por OCR (tesseract.js, servido por la propia app).
- `src/plano/aProyecto.ts` — de la lectura al proyecto: filas, techo provisional, strings y supuestos.
- `src/techos.ts` — lectura de modelos 3D (CityJSON de Roofer y un formato propio); `src/engine/malla.ts` — techos de forma libre.
- `src/vecinos.ts` — lectura de las celdas de edificios y selección de vecinos; pantalla en `src/components/Vecinos.tsx`.
- `src/components/*` — visor 3D (react-three-fiber), barra lateral, resultados.
- `api/pvgis.ts` — proxy a PVGIS TMY (evita CORS y cachea 30 días).

## Planos de prueba
El repositorio es público: no subas planos, fotos ni datos de clientes. Los PDF locales van en `/planos-privados/` (ignorada por git).
`src/plano/fixtures/planos.json` solo tiene la geometría de 7 casos, sin nombres ni direcciones.
