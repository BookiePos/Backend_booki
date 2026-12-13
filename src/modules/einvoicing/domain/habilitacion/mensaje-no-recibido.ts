/** Tope de un mensaje guardado en un documento del set (igual que en los servicios). */
const MAX = 300;

/**
 * Motivo de un documento del set que la DIAN dice no tener: lo que pasó al enviarlo (timeout,
 * red) y lo que contestó la consulta, para que se vea la causa y no solo «se cortó».
 */
export function mensajeNoRecibido(alEnviar: string | null | undefined, consulta: string): string {
  const partes = [alEnviar && `al enviar: ${alEnviar}`, `la DIAN dice: ${consulta}`].filter(Boolean).join('; ');
  return `La DIAN no tiene el documento (${partes}); se reenvía con número nuevo.`.slice(0, MAX);
}
