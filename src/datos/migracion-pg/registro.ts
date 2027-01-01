import { copiadoresAuth } from './copiadores/auth';
import { copiadoresBilling } from './copiadores/billing';
import { copiadoresCaja } from './copiadores/caja';
import { copiadoresContadoresResto } from './copiadores/contadores-resto';
import { copiadoresControl } from './copiadores/control';
import { copiadoresEinvoicing } from './copiadores/einvoicing';
import { copiadoresAsistencia, copiadoresEmpleados } from './copiadores/empleados';
import { copiadoresInventario } from './copiadores/inventario';
import { copiadoresInvoiceScan } from './copiadores/invoice-scan';
import { copiadoresLibro } from './copiadores/libro';
import { copiadoresNomina } from './copiadores/nomina';
import { copiadoresParametros } from './copiadores/parametros';
import { copiadoresProduccion } from './copiadores/produccion';
import { copiadoresRestaurante } from './copiadores/restaurante';
import { copiadoresSedes } from './copiadores/sedes';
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
  // Tanda 3 (resto): producción, restaurante, personal, nómina, factura electrónica,
  // billing e invoice-scan. Los contadores OP-n / CMD-n van después de sus órdenes.
  ...copiadoresProduccion,
  ...copiadoresRestaurante,
  ...copiadoresEmpleados,
  ...copiadoresAsistencia,
  ...copiadoresNomina,
  ...copiadoresEinvoicing,
  ...copiadoresContadoresResto,
  ...copiadoresInvoiceScan,
  ...copiadoresBilling,
];

/** Falla pronto si dos copiadores se llaman igual (`--solo` los elige por nombre). */
export function validarRegistro(lista: Copiador[] = COPIADORES): void {
  const vistos = new Set<string>();
  for (const c of lista) {
    if (vistos.has(c.nombre)) throw new Error(`Copiador repetido en el registro: ${c.nombre}`);
    vistos.add(c.nombre);
  }
}
