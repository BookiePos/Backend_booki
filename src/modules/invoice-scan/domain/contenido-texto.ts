/**
 * Cuánto trae una unidad facturada, leído del propio nombre del proveedor.
 *
 * "AZUCAR IMPERIAL MORENA 2.5KG" dice que cada unidad facturada son 2.500 g.
 * Si el insumo se consume en gramos, eso es el contenido del renglón: la
 * factura dice 4 y entran 10.000 g. Sin leerlo, la cantidad se convertía con
 * la presentación de la FICHA del insumo ("bulto de 25 kg"), y una bolsa de
 * 2,5 kg entraba como diez.
 *
 * Es una PROPUESTA: la pantalla de revisión la muestra y la persona la
 * confirma o la corrige, y lo confirmado se guarda con el nombre del
 * proveedor. Ante la duda devuelve `undefined`; un contenido inventado
 * descuadra el inventario, uno vacío solo cuesta escribirlo.
 *
 * Dominio puro: sin Nest ni Mongoose.
 */

type Dimension = 'masa' | 'volumen';

/** Cada unidad, en la unidad base de su dimensión (g o ml). */
const MEDIDAS: Record<string, { dim: Dimension; base: number }> = {
  g: { dim: 'masa', base: 1 },
  gr: { dim: 'masa', base: 1 },
  grs: { dim: 'masa', base: 1 },
  gramo: { dim: 'masa', base: 1 },
  gramos: { dim: 'masa', base: 1 },
  kg: { dim: 'masa', base: 1000 },
  k: { dim: 'masa', base: 1000 },
  kilo: { dim: 'masa', base: 1000 },
  kilos: { dim: 'masa', base: 1000 },
  // La libra de la plaza: 500 g (decisión de producto, sep-2026).
  lb: { dim: 'masa', base: 500 },
  lbs: { dim: 'masa', base: 500 },
  libra: { dim: 'masa', base: 500 },
  libras: { dim: 'masa', base: 500 },
  arroba: { dim: 'masa', base: 12500 },
  ml: { dim: 'volumen', base: 1 },
  cc: { dim: 'volumen', base: 1 },
  l: { dim: 'volumen', base: 1000 },
  lt: { dim: 'volumen', base: 1000 },
  lts: { dim: 'volumen', base: 1000 },
  litro: { dim: 'volumen', base: 1000 },
  litros: { dim: 'volumen', base: 1000 },
};

/** Unidades de consumo del insumo que este lector sabe expresar. */
const UNIDAD_CONSUMO: Record<
  string,
  { dim: Dimension | 'unidad'; base: number }
> = {
  g: { dim: 'masa', base: 1 },
  kg: { dim: 'masa', base: 1000 },
  lb: { dim: 'masa', base: 500 },
  ml: { dim: 'volumen', base: 1 },
  l: { dim: 'volumen', base: 1000 },
  und: { dim: 'unidad', base: 1 },
  unidad: { dim: 'unidad', base: 1 },
  unidades: { dim: 'unidad', base: 1 },
};

/**
 * Lee un número escrito como en las facturas colombianas.
 * "2.5" y "2,5" son dos y medio; "1.000" con unidad pequeña es mil.
 */
function leerNumero(texto: string, unidadPequena: boolean): number {
  const t = texto.replace(',', '.');
  // "1.000 G": punto de miles, no decimal. Solo con unidades pequeñas, porque
  // "1.000 KG" de un solo producto sería una tonelada y casi siempre es 1 kg.
  if (unidadPequena && /^\d{1,3}\.\d{3}$/.test(t))
    return Number(t.replace('.', ''));
  return Number(t);
}

/**
 * Contenido de una unidad facturada, en la unidad de consumo del insumo.
 *
 * @param texto      nombre del renglón tal como lo trae la factura
 * @param unidadInsumo unidad en que se consume el insumo (g, ml, und…)
 */
export function contenidoDesdeTexto(
  texto: string,
  unidadInsumo: string | undefined,
): number | undefined {
  if (!texto || !unidadInsumo) return undefined;
  const destino = UNIDAD_CONSUMO[unidadInsumo.trim().toLowerCase()];
  if (!destino) return undefined;
  const limpio = texto.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

  // Paquetes: "X12", "X 12 UND", "*24". Solo cuentan unidades sueltas.
  const paquete =
    /(?:^|\s|\b)[x*]\s?(\d{1,4})\b(?!\s*(?:g|gr|grs|kg|ml|cc|l|lt|lb)\b)/.exec(
      limpio,
    );
  const porPaquete = paquete ? Number(paquete[1]) : 1;

  if (destino.dim === 'unidad') {
    return paquete && porPaquete > 1 ? porPaquete : undefined;
  }

  // Medidas: "2.5KG", "500 GR", "1,5 LT". Se toma la última: el tamaño suele
  // ir al final del nombre ("ACEITE 3000 ML GARRAFA 3 L" sería raro y ambiguo).
  const re =
    /(\d+(?:[.,]\d+)?)\s?(kilos|kilo|kg|k|gramos|gramo|grs|gr|g|libras|libra|lbs|lb|arroba|litros|litro|lts|lt|ml|cc|l)\b/g;
  let medida: { valor: number; unidad: string } | undefined;
  for (const m of limpio.matchAll(re)) {
    const [, numero, unidad] = m;
    if (!numero || !unidad) continue;
    const pequena = MEDIDAS[unidad]?.base === 1;
    medida = { valor: leerNumero(numero, pequena), unidad };
  }
  if (!medida || !Number.isFinite(medida.valor) || medida.valor <= 0) {
    return undefined;
  }
  const origen = MEDIDAS[medida.unidad];
  if (!origen || origen.dim !== destino.dim) return undefined;

  const contenido = (medida.valor * origen.base * porPaquete) / destino.base;
  // Sin decimales raros: 2.5 kg en gramos son 2500, no 2500.0000001.
  const redondo = Number(contenido.toPrecision(12));
  return redondo > 0 ? redondo : undefined;
}
