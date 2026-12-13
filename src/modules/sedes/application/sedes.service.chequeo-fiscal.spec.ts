import { describe, it, expect } from 'vitest';

import { SedesService } from './sedes.service';
import { nuevoIdDePrueba, sedeDePrueba, sedesEnMemoria } from '../testing/repositorios-en-memoria.test';

/**
 * Sede no responsable de INC (art. 512-13 ET): solo un aviso. La venta no
 * cambia; el sistema no tiene el RUT para decidirlo.
 */
describe('SedesService · chequeo fiscal y responsabilidades del RUT', () => {
  const A = nuevoIdDePrueba();
  const B = nuevoIdDePrueba();

  function build(sedes: any[], activas: number) {
    const repo = sedesEnMemoria(sedes.map((x) => sedeDePrueba({ ...x, id: x._id })));
    repo.contarActivas.mockResolvedValue(activas);
    return { service: new SedesService(repo), repo };
  }

  it('avisa por la sede jurídica marcada no responsable, no por la responsable', async () => {
    const { service, repo } = build(
      [
        { _id: A, name: 'Centro', responsableInc: false, tipoPersona: 'juridica' },
        { _id: B, name: 'Norte', responsableInc: true, tipoPersona: 'juridica' },
      ],
      2,
    );
    const r = await service.chequeoFiscal(null);
    expect(r[0]!.sedeId).toBe(A);
    // Jurídica + dos sedes activas.
    expect(r[0]!.advertencias).toHaveLength(2);
    expect(r[1]!.advertencias).toEqual([]);
    // Cuenta las sedes activas de la empresa, no solo las del usuario.
    expect(repo.contarActivas).toHaveBeenCalled();
  });

  it('respeta el alcance de sedes del usuario', async () => {
    const { service, repo } = build([], 1);
    await service.chequeoFiscal([A]);
    expect(repo.listarParaChequeoFiscal).toHaveBeenCalledWith([A]);
  });

  it('editar la sede guarda las responsabilidades del RUT (antes solo al crear)', async () => {
    const { service, repo } = build([{ _id: A, name: 'Centro' }], 1);
    await service.update(A, {
      responsableInc: false,
      responsableIva: true,
      franquicia: false,
      granContribuyente: false,
      regimenRenta: 'ordinario',
    } as never);
    expect(repo.guardar).toHaveBeenCalledWith(A, {
      responsableInc: false,
      responsableIva: true,
      franquicia: false,
      granContribuyente: false,
      regimenRenta: 'ordinario',
    });
  });
});
