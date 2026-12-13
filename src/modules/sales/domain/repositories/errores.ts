/**
 * Una escritura chocó con una restricción de unicidad. Es la forma en que los
 * repositorios avisan, sin importar el motor (el código 11000 de Mongo o la
 * violación 23505 de Postgres): el servicio decide qué hacer con cada una.
 */
export type RestriccionUnica =
  | 'pedido_plataforma'
  | 'llave_de_cobro'
  | 'numero_de_venta'
  | 'numero_de_cuenta'
  | 'llave_de_devolucion'
  | 'llave_de_nota'
  | 'origen_de_movimiento'
  | 'saldo_del_cliente'
  | 'candado_offline_numero'
  | 'candado_offline_uuid'
  | 'candado'
  | 'desconocida';

export class ClaveDuplicadaError extends Error {
  constructor(readonly restriccion: RestriccionUnica = 'desconocida') {
    super(`Clave duplicada (${restriccion})`);
    this.name = 'ClaveDuplicadaError';
  }
}
