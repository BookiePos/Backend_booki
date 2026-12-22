import { Injectable } from '@nestjs/common';
import { and, asc, eq, isNull, lte, or, type SQL } from 'drizzle-orm';
import { nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { SetHabilitacion } from '../../domain/habilitacion/set-habilitacion-factura';
import type { SetHabilitacionNe } from '../../domain/nomina/set-habilitacion';
import type { FilaHabilitacion, HabilitacionRepository } from '../../domain/repositories/habilitacion.repository';
import { aPlanoEinv, insertarTraduciendo } from './comun';
import { einvoicingHabilitaciones, payrollHabilitaciones } from './einvoicing.schema';

/**
 * Las dos tablas de sets tienen las mismas columnas salvo `clase` (solo factura).
 * Se trabaja con la de factura como tipo y la de nómina se adapta: Drizzle no
 * deja abstraer sobre dos tablas distintas sin perder los tipos.
 */
type TablaSet = typeof einvoicingHabilitaciones;

/**
 * Sets de habilitación sobre Postgres. El bloqueo de cada corrida es
 * `update … where bloqueo libre o vencido returning`: de dos corridas a la vez,
 * la segunda espera el bloqueo de fila, vuelve a evaluar el `where` sobre la
 * fila ya bloqueada y no encuentra nada.
 */
abstract class HabilitacionPgBase<C> implements HabilitacionRepository<C> {
  protected abstract readonly porClase: boolean;
  protected abstract readonly t: TablaSet;
  protected abstract readonly duplicados: Record<string, { keyPattern: Record<string, 1>; nombreMongo: string }>;

  constructor(private readonly pg: PostgresService) {}

  private plano(fila: object): FilaHabilitacion<C> {
    return aPlanoEinv<FilaHabilitacion<C>>(fila);
  }

  private porId(empresa: string, id: string): SQL {
    return and(eq(this.t.businessId, empresa), eq(this.t.id, id))!;
  }

  async buscar(emisorId: string, clase?: string): Promise<FilaHabilitacion<C> | null> {
    const empresa = empresaParaConsulta();
    const t = this.t;
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(t)
        .where(
          and(
            eq(t.businessId, empresa),
            eq(t.emisorId, emisorId),
            this.porClase ? (clase === undefined ? isNull(t.clase) : eq(t.clase, clase)) : undefined,
          ),
        )
        .limit(1),
    );
    return fila ? this.plano(fila) : null;
  }

  async crear(fila: { emisorId: string; sedeId: string; clase?: string; conjunto: C }): Promise<FilaHabilitacion<C>> {
    const empresa = empresaParaConsulta();
    const t = this.t;
    const valores = {
      id: nuevoId(),
      businessId: empresa,
      emisorId: fila.emisorId,
      sedeId: fila.sedeId,
      ...(this.porClase ? { clase: fila.clase } : {}),
      conjunto: fila.conjunto,
    } as typeof t.$inferInsert;
    const [creada] = await insertarTraduciendo(
      () => this.pg.tenantTx((tx) => tx.insert(t).values(valores).returning()),
      this.duplicados,
    );
    return this.plano(creada!);
  }

  async tomarBloqueo(id: string, bloqueo: string, hasta: Date): Promise<FilaHabilitacion<C> | null> {
    const empresa = empresaParaConsulta();
    const t = this.t;
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .update(t)
        .set({ bloqueo, bloqueoHasta: hasta })
        .where(and(this.porId(empresa, id), or(isNull(t.bloqueoHasta), lte(t.bloqueoHasta, new Date()))))
        .returning(),
    );
    return fila ? this.plano(fila) : null;
  }

  async guardarConjunto(id: string, bloqueo: string, conjunto: C): Promise<void> {
    const empresa = empresaParaConsulta();
    const t = this.t;
    await this.pg.tenantTx((tx) =>
      tx
        .update(t)
        .set({ conjunto: conjunto as SetHabilitacion })
        .where(and(this.porId(empresa, id), eq(t.bloqueo, bloqueo))),
    );
  }

  async soltar(id: string, bloqueo: string, conjunto: C): Promise<void> {
    const empresa = empresaParaConsulta();
    const t = this.t;
    await this.pg.tenantTx((tx) =>
      tx
        .update(t)
        .set({ conjunto: conjunto as SetHabilitacion, bloqueo: null, bloqueoHasta: null })
        .where(and(this.porId(empresa, id), eq(t.bloqueo, bloqueo))),
    );
  }

  async listarPorActualizacion(): Promise<FilaHabilitacion<C>[]> {
    const empresa = empresaParaConsulta();
    const t = this.t;
    const filas = await this.pg.tenantTx((tx) =>
      tx.select().from(t).where(eq(t.businessId, empresa)).orderBy(asc(t.updatedAt), asc(t.seq)),
    );
    return filas.map((f) => this.plano(f));
  }
}

/** Sets de habilitación de factura y POS sobre Postgres (`einvoicing_habilitaciones`), uno por emisor y clase. */
@Injectable()
export class HabilitacionFacturaPgRepository extends HabilitacionPgBase<SetHabilitacion> {
  protected readonly porClase = true;
  protected readonly t = einvoicingHabilitaciones;
  protected readonly duplicados = {
    einvoicing_habilitacion_un_set_por_emisor_y_clase: {
      keyPattern: { emisorId: 1 as const, clase: 1 as const },
      nombreMongo: 'einvoicing_habilitacion_un_set_por_emisor_y_clase',
    },
  };

  constructor(pg: PostgresService) {
    super(pg);
  }
}

/** Sets de habilitación de nómina sobre Postgres (`payroll_habilitaciones`), uno por emisor. */
@Injectable()
export class HabilitacionNominaPgRepository extends HabilitacionPgBase<SetHabilitacionNe> {
  protected readonly porClase = false;
  protected readonly t = payrollHabilitaciones as unknown as TablaSet;
  protected readonly duplicados = {
    nomina_habilitacion_un_set_por_emisor: {
      keyPattern: { emisorId: 1 as const },
      nombreMongo: 'nomina_habilitacion_un_set_por_emisor',
    },
  };

  constructor(pg: PostgresService) {
    super(pg);
  }
}
