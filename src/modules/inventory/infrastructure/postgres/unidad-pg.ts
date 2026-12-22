import { Injectable } from '@nestjs/common';
import type { TxPg } from '../../../../shared/db/postgres.module';
import { PostgresService } from '../../../../shared/db/postgres.module';
import type {
  TransaccionInventario,
  UnidadDeTrabajo,
} from '../../domain/repositories/unidad-de-trabajo';

/**
 * La unidad de trabajo en Postgres es la `tx` de `tenantTx`, envuelta para que
 * el dominio la vea opaca. Todos los repositorios que la reciben escriben en
 * ESA transacción; sin unidad, cada operación abre la suya.
 */
export class UnidadPg {
  constructor(readonly tx: TxPg) {}
}

export function comoUnidadPg(tx: TxPg): UnidadDeTrabajo {
  return new UnidadPg(tx) as unknown as UnidadDeTrabajo;
}

export function esUnidadPg(unidad: unknown): unidad is UnidadPg {
  return unidad instanceof UnidadPg;
}

/** Corre `fn` en la transacción de la unidad, o en una propia de la empresa activa. */
export function conTx<T>(
  pg: PostgresService,
  unidad: UnidadDeTrabajo | undefined,
  fn: (tx: TxPg) => Promise<T>,
): Promise<T> {
  return esUnidadPg(unidad) ? fn(unidad.tx) : pg.tenantTx(fn);
}

/**
 * Transacción de Postgres sobre la empresa activa: es la única forma en que el
 * inventario agrupa escrituras (stock, fusión de productos). Si `fn` lanza, se
 * revierte todo.
 */
@Injectable()
export class TransaccionInventarioPg implements TransaccionInventario {
  constructor(private readonly pg: PostgresService) {}

  ejecutar<T>(fn: (unidad?: UnidadDeTrabajo) => Promise<T>): Promise<T> {
    return this.pg.tenantTx((tx) => fn(comoUnidadPg(tx)));
  }
}
