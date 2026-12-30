// Prompt estándar para que el Claude de cada usuario arme la casa desde las fotos de dron. Lo que pide entregar lo lee techos.ts.
import BASE from './prompt.txt?raw';

export function armarPrompt(medida: string, notas: string): string {
  const uno = (t: string) => t.replace(/\s+/g, ' ').trim();
  // con función: un «$&» escrito por el usuario no se interpreta
  return BASE.trim().replace('{{MEDIDA}}', () => uno(medida) || 'no hay (no la inventes; deja la escala como provisional)').replace('{{NOTAS}}', () => uno(notas) || 'ninguna');
}
/** Abre Cowork en la app de escritorio con el prompt escrito (el enlace admite unos 14.000 caracteres). */
export const enlaceClaude = (prompt: string) => `claude://cowork/new?q=${encodeURIComponent(prompt)}`;
