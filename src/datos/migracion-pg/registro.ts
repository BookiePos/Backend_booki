import { copiadoresAuth } from './copiadores/auth';
import { copiadoresCaja } from './copiadores/caja';
import { copiadoresCatalogo } from './copiadores/catalogo';
import { copiadoresCompras } from './copiadores/compras';
import { copiadoresControl } from './copiadores/control';
import { copiadoresFinanzas } from './copiadores/finanzas';
import { copiadoresInventario } from './copiadores/inventario';
import { copiadoresLibro } from './copiadores/libro';
import { copiadoresParametros } from './copiadores/parametros';
import { copiadoresSedes } from './copiadores/sedes';
import { copiadoresVentas } from './copiadores/ventas';
import type { Copiador } from './tipos';

/**
 * Registro de copiadores. El ORDEN importa solo dentro de un mismo archivo
 * (el contador del libro va después de los asientos); entre empresa y control
 * lo decide el alcance. Para añadir una colección: ver `README.md`.
 */
export const COPIADORES: Copiador[] = [
  ...copiadoresControl,
  ...copiadoresAuth,
  ...copiadoresSedes,
  ...copiadoresParametros,
  ...copiadoresLibro,
  ...copiadoresCaja,
  ...copiadoresInventario,
  // Tanda 3 (comercial): las compras antes que el contador de ventas no importan; cada contador va tras su origen.
  ...copiadoresCatalogo,
  ...copiadoresFinanzas,
  ...copiadoresVentas,
  ...copiadoresCompras,
];

/** Falla pronto si dos copiadores se llaman igual (`--solo` los elige por nombre). */
export function validarRegistro(lista: Copiador[] = COPIADORES): void {
  const vistos = new Set<string>();
  for (const c of lista) {
    if (vistos.has(c.nombre)) throw new Error(`Copiador repetido en el registro: ${c.nombre}`);
    vistos.add(c.nombre);
  }
}
