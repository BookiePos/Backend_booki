import { describe, it, expect, vi } from 'vitest';

vi.mock('@nestjs/mongoose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nestjs/mongoose')>();
  return {
    ...actual,
    Prop: () => () => undefined,
    Schema: () => () => undefined,
    SchemaFactory: {
      createForClass: () => ({ index: () => undefined, pre: () => undefined }),
    },
  };
});

import { TraceabilityService } from './traceability.service';
import { LoteMongoRepository } from '../../inventory/infrastructure/mongo/lote.mongo-repository';

/**
 * Ítem 4.11: el código de lote se busca como texto literal. Sin escapar,
 * `(a+)+$` llegaba a Mongo como regex con backtracking catastrófico, en el
 * clúster que comparten todas las empresas. El servicio acota y recorta el
 * texto; el repositorio de Mongo lo escapa.
 */
describe('TraceabilityService.findLots · búsqueda literal', () => {
  const dueno = { role: 'owner', permissions: [], sedeIds: [] } as never;

  it('el servicio recorta el texto a 64 y pide hasta 50 lotes, sin restringir sede al dueño', async () => {
    const buscarPorCodigo = vi.fn(async () => []);
    const service = new TraceabilityService(
      { buscarPorCodigo } as never,
      {} as never,
      { buscarPorIds: async () => [] } as never,
      {} as never,
      {} as never,
    );
    await service.findLots(' ' + 'x'.repeat(200) + ' ', dueno);
    expect(buscarPorCodigo).toHaveBeenCalledWith('x'.repeat(64), null, 50);
  });

  it('el repositorio escapa los metacaracteres', async () => {
    const find = vi.fn(() => ({
      sort: () => ({ limit: () => ({ exec: () => Promise.resolve([]) }) }),
    }));
    const repo = new LoteMongoRepository({ find } as never);
    await repo.buscarPorCodigo('(a+)+$' + 'x'.repeat(50), null, 50);
    const { $regex } = (find.mock.calls[0] as any)[0].lotCode;
    expect($regex.startsWith('\\(a\\+\\)\\+\\$')).toBe(true);
    expect(new RegExp($regex).test('(a+)+$' + 'x'.repeat(50))).toBe(true);
  });

  it('un código normal sigue encontrando por coincidencia parcial', async () => {
    const find = vi.fn(() => ({
      sort: () => ({ limit: () => ({ exec: () => Promise.resolve([]) }) }),
    }));
    const repo = new LoteMongoRepository({ find } as never);
    await repo.buscarPorCodigo('L-2409', null, 50);
    expect((find.mock.calls[0] as any)[0].lotCode).toEqual({
      $regex: 'L-2409',
      $options: 'i',
    });
  });
});
