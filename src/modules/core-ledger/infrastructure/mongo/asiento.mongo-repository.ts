import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, PipelineStage, Types } from 'mongoose';
import {
  AsientoYaReversadoError,
  OrigenVivoDuplicadoError,
  type AsientoData,
  type FiltroAsientos,
  type FiltroTotalesPorCuenta,
  type NuevoAsiento,
  type RenglonAsiento,
  type TotalCuenta,
  type TotalCuentaSede,
} from '../../domain/asiento';
import type { AsientoRepository } from '../../domain/repositories/asiento.repository';
import {
  INDICE_ORIGEN_VIVO,
  INDICE_UNA_REVERSA,
  esDuplicadoEn,
} from '../../domain/journal-entry.indices';
import { Counter, CounterDocument } from '../../../sales/infrastructure/schemas/counter.schema';
import { JournalEntry, JournalEntryDocument } from '../schemas/journal-entry.schema';

/** Clave del consecutivo de asientos en `counters` (uno por empresa). */
const CONTADOR_ASIENTOS = 'ledger:asiento';
/** Choques seguidos sobre `number` antes de rendirse. */
const INTENTOS_NUMERO = 5;
const INDICE_NUMERO = { keys: { number: 1 }, options: { name: 'number_1' } };

/** Documento de Mongoose → asiento plano (ids como texto). */
function aAsiento(doc: JournalEntryDocument): AsientoData {
  const { _id, lines, reversalOf, reversedBy, ...resto } = doc.toObject() as unknown as Record<string, unknown> & {
    _id: Types.ObjectId;
    lines: Array<Record<string, unknown> & { sedeId?: Types.ObjectId | null }>;
    reversalOf?: Types.ObjectId | null;
    reversedBy?: Types.ObjectId | null;
  };
  const id = String(_id);
  return {
    ...resto,
    id,
    _id: id,
    lines: lines.map((l) => ({ ...l, ...(l.sedeId ? { sedeId: String(l.sedeId) } : {}) })),
    reversalOf: reversalOf ? String(reversalOf) : null,
    reversedBy: reversedBy ? String(reversedBy) : null,
  } as unknown as AsientoData;
}

/** Renglón plano → renglón de Mongo (la sede, como ObjectId). */
function aRenglonMongo(l: RenglonAsiento) {
  return {
    accountCode: l.accountCode,
    accountName: l.accountName,
    debit: l.debit,
    credit: l.credit,
    sedeId: l.sedeId ? new Types.ObjectId(l.sedeId) : undefined,
    memo: l.memo,
  };
}

/**
 * Libro diario sobre Mongo (`ledger_journal_entries`). Las consultas, el
 * contador atómico de consecutivos y los índices únicos de idempotencia son los
 * que tenía `LedgerService`. NO expone actualizar ni borrar asientos.
 */
@Injectable()
export class AsientoMongoRepository implements AsientoRepository {
  constructor(
    @InjectModel(JournalEntry.name) private readonly entries: Model<JournalEntryDocument>,
    @InjectModel(Counter.name) private readonly counters: Model<CounterDocument>,
  ) {}

  /**
   * Siguiente consecutivo AS-n, de un contador atómico por empresa ($inc). El
   * conteo de documentos que se usaba antes daba el mismo número a dos posteos
   * simultáneos. La primera vez el contador arranca en el mayor consecutivo
   * existente, así no repite números de asientos anteriores.
   */
  private async nextNumber(): Promise<string> {
    const siguiente = () =>
      this.counters.findOneAndUpdate({ _id: CONTADOR_ASIENTOS }, { $inc: { seq: 1 } }, { new: true }).exec();
    let c = await siguiente();
    if (!c) {
      try {
        await this.counters.create({
          _id: CONTADOR_ASIENTOS,
          seq: await this.mayorConsecutivo(),
        });
      } catch (err) {
        // Otro posteo lo inicializó a la vez: sirve el suyo.
        if ((err as { code?: number }).code !== 11000) throw err;
      }
      c = await siguiente();
    }
    if (!c) throw new Error('No se pudo reservar el consecutivo del asiento');
    return `AS-${String(c.seq).padStart(6, '0')}`;
  }

  /** Mayor n de los AS-n existentes (0 si no hay). Solo al estrenar el contador. */
  private async mayorConsecutivo(): Promise<number> {
    const [r] = await this.entries
      .aggregate<{ max: number }>([
        { $match: { number: { $regex: '^AS-[0-9]+$' } } },
        {
          $group: {
            _id: null,
            max: { $max: { $toInt: { $substrCP: ['$number', 3, 20] } } },
          },
        },
      ])
      .exec();
    return r?.max ?? 0;
  }

  /**
   * Crea el asiento con un consecutivo nuevo. Si el número ya está tomado (un
   * asiento creado antes de que existiera el contador, o el contador quedó
   * atrás), pide el siguiente: el índice único de `number` es quien avisa.
   * Los otros dos índices únicos se traducen a errores de dominio.
   */
  private async crearConNumero(
    doc: NuevoAsiento & { reversalOf?: Types.ObjectId | null },
  ): Promise<JournalEntryDocument> {
    const { lines, ...resto } = doc;
    for (let intento = 1; ; intento++) {
      const number = await this.nextNumber();
      try {
        return await this.entries.create({ ...resto, lines: lines.map(aRenglonMongo), number } as never);
      } catch (err) {
        if (esDuplicadoEn(err, INDICE_NUMERO) && intento < INTENTOS_NUMERO) continue;
        if (esDuplicadoEn(err, INDICE_ORIGEN_VIVO)) throw new OrigenVivoDuplicadoError(err);
        if (esDuplicadoEn(err, INDICE_UNA_REVERSA)) throw new AsientoYaReversadoError();
        throw err;
      }
    }
  }

  async registrar(asiento: NuevoAsiento): Promise<AsientoData> {
    return aAsiento(await this.crearConNumero(asiento));
  }

  async reversar(originalId: string, contra: NuevoAsiento): Promise<AsientoData> {
    const original = new Types.ObjectId(originalId);
    let creado: JournalEntryDocument;
    try {
      creado = await this.crearConNumero({ ...contra, reversalOf: original });
    } catch (err) {
      if (!(err instanceof AsientoYaReversadoError)) throw err;
      // El índice `una_reversa_por_asiento` rechazó un segundo contra-asiento:
      // ya existe uno. Si el original quedó sin marcar (la reversa anterior
      // falló entre crear y guardar), se repara el puntero para que deje de
      // contar como vivo. Si la reparación falla, ese error sube.
      const existente = await this.entries.findOne({ reversalOf: original }).exec();
      if (existente) {
        await this.entries
          .updateOne({ _id: original, reversedBy: null }, { $set: { reversedBy: existente._id } })
          .exec();
      }
      throw err;
    }
    // Único puntero mutable permitido: marcar el original como reversado.
    await this.entries.updateOne({ _id: original }, { $set: { reversedBy: creado._id } }).exec();
    return aAsiento(creado);
  }

  async buscarPorId(id: string): Promise<AsientoData | null> {
    const doc = await this.entries.findById(id).exec();
    return doc ? aAsiento(doc) : null;
  }

  async buscarVivoPorOrigen(sourceType: string, sourceId: string): Promise<AsientoData | null> {
    const doc = await this.entries.findOne({ sourceType, sourceId, reversalOf: null, reversedBy: null }).exec();
    return doc ? aAsiento(doc) : null;
  }

  async listar(query: FiltroAsientos): Promise<AsientoData[]> {
    const filter: Record<string, unknown> = {};
    if (query.sedeIds) {
      const ids = query.sedeIds.filter((id) => Types.ObjectId.isValid(id)).map((id) => new Types.ObjectId(id));
      if (ids.length === 0) return [];
      // `$nin` también casa con renglones sin sedeId: esos (nivel empresa)
      // quedan fuera, igual que un renglón de otra sede.
      filter['lines.0'] = { $exists: true };
      filter.lines = { $not: { $elemMatch: { sedeId: { $nin: ids } } } };
    }
    if (query.from || query.to) {
      const range: Record<string, string> = {};
      if (query.from) range.$gte = query.from;
      if (query.to) range.$lte = query.to;
      filter.date = range;
    }
    if (query.sourceType) filter.sourceType = query.sourceType;
    if (query.accountCode) filter['lines.accountCode'] = query.accountCode;
    const docs = await this.entries.find(filter).sort({ date: -1, createdAt: -1 }).limit(query.limit).exec();
    return docs.map(aAsiento);
  }

  async renglonesDeOrigenes(
    rango: { from: string; to: string },
    origenes: readonly string[],
    cuenta: string,
  ): Promise<RenglonAsiento[]> {
    const docs = await this.entries
      .find({
        date: { $gte: rango.from, $lte: rango.to },
        sourceType: { $in: [...origenes] },
        'lines.accountCode': cuenta,
      })
      .select('lines')
      .exec();
    return docs.flatMap((d) => aAsiento(d).lines);
  }

  async totalesPorCuenta(query: FiltroTotalesPorCuenta): Promise<TotalCuenta[]> {
    const match: Record<string, unknown> = {};
    if (query.from || query.to) {
      const range: Record<string, string> = {};
      if (query.from) range.$gte = query.from;
      if (query.to) range.$lte = query.to;
      match.date = range;
    }
    if (query.excluirOrigenes?.length) {
      match.sourceType = { $nin: [...query.excluirOrigenes] };
    }
    const pipeline: PipelineStage[] = [{ $match: match }, { $unwind: '$lines' }];
    if (query.sedeId) {
      pipeline.push({ $match: { 'lines.sedeId': new Types.ObjectId(query.sedeId) } });
    }
    pipeline.push({
      $group: {
        _id: '$lines.accountCode',
        debit: { $sum: '$lines.debit' },
        credit: { $sum: '$lines.credit' },
      },
    });
    const grouped = (await this.entries.aggregate(pipeline).exec()) as { _id: string; debit: number; credit: number }[];
    return grouped.map((g) => ({ code: g._id, debit: g.debit, credit: g.credit }));
  }

  async totalesPorCuentaYSede(hasta: string): Promise<TotalCuentaSede[]> {
    const grouped = (await this.entries
      .aggregate([
        { $match: { date: { $lte: hasta } } },
        { $unwind: '$lines' },
        {
          $group: {
            _id: { code: '$lines.accountCode', sede: '$lines.sedeId' },
            debit: { $sum: '$lines.debit' },
            credit: { $sum: '$lines.credit' },
          },
        },
      ])
      .exec()) as {
      _id: { code: string; sede?: Types.ObjectId | null };
      debit: number;
      credit: number;
    }[];
    return grouped.map((g) => ({
      code: g._id.code,
      sedeId: g._id.sede ? g._id.sede.toString() : null,
      debit: g.debit,
      credit: g.credit,
    }));
  }

  async aniosConMovimiento(): Promise<number[]> {
    const rows = (await this.entries
      .aggregate([{ $group: { _id: { $substrBytes: ['$date', 0, 4] } } }, { $sort: { _id: 1 } }])
      .exec()) as { _id: string }[];
    return rows.map((r) => Number(r._id)).filter((n) => Number.isInteger(n));
  }
}
