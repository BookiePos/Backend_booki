import { fiscalEmitters, sedes } from '../../../modules/sedes/infrastructure/postgres/sedes.schema';
import { TIPO_RESOLUCION_POR_DEFECTO } from '../../../modules/einvoicing/domain/resolucion-tipos';
import { directo } from '../definir';
import type { Copiador, Documento } from '../tipos';

/** Resolución DIAN: el default de `tipoDocumento` que aplicaba el esquema de Mongoose (y `normalizarResolucion` del repositorio). */
function resolucion(r: unknown): unknown {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return r;
  const x = r as Documento;
  return x.tipoDocumento === undefined ? { ...x, tipoDocumento: TIPO_RESOLUCION_POR_DEFECTO } : x;
}

/**
 * Igual que `aColumnas` de `SedePgRepository`: el QR (`cobroDigital.qrImagen`) va a su
 * columna `cobro_qr_imagen`, `conImagen` toma su default, y cada resolución lleva
 * `tipoDocumento`. Lo demás (trim, minúsculas del correo) ya lo había hecho Mongoose al guardar.
 */
function prepararSede(doc: Documento): Documento {
  const d: Documento = { ...doc };
  if (d.resolucionFe) d.resolucionFe = resolucion(d.resolucionFe);
  if (Array.isArray(d.resolucionesFe)) d.resolucionesFe = d.resolucionesFe.map(resolucion);
  const cobro = d.cobroDigital;
  if (cobro && typeof cobro === 'object' && !Array.isArray(cobro)) {
    const { qrImagen, ...resto } = cobro as Documento;
    d.cobroDigital = { ...resto, conImagen: resto.conImagen ?? false };
    d.cobroQrImagen = qrImagen ?? null;
  }
  return d;
}

/** Sedes y emisores fiscales (`fiscal_emitters`, cuya tabla vive en `sedes.schema.ts`). */
export const copiadoresSedes: Copiador[] = [
  directo({ nombre: 'sedes', alcance: 'empresa', coleccion: 'sedes', tabla: sedes, preparar: prepararSede }),
  directo({ nombre: 'fiscal_emitters', alcance: 'empresa', coleccion: 'fiscal_emitters', tabla: fiscalEmitters }),
];
