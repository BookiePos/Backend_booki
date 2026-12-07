import { describe, expect, it } from 'vitest';
import { contenidoDesdeTexto } from './contenido-texto';

describe('contenidoDesdeTexto', () => {
  it('lee kilos con punto o coma decimal y los pasa a gramos', () => {
    expect(contenidoDesdeTexto('AZUCAR IMPERIAL MORENA 2.5KG', 'g')).toBe(2500);
    expect(contenidoDesdeTexto('Azúcar morena 2,5 kg', 'g')).toBe(2500);
  });

  it('entiende el punto de miles en gramos', () => {
    expect(contenidoDesdeTexto('HARINA X 1.000 GR', 'g')).toBe(1000);
    expect(contenidoDesdeTexto('MANTEQUILLA 500G', 'g')).toBe(500);
  });

  it('usa la libra de la plaza (500 g)', () => {
    expect(contenidoDesdeTexto('MANTEQUILLA LB', 'g')).toBeUndefined();
    expect(contenidoDesdeTexto('MANTEQUILLA 1 LB', 'g')).toBe(500);
  });

  it('pasa litros a mililitros y multiplica el paquete', () => {
    expect(contenidoDesdeTexto('ESENCIA VAINILLA 1 LT', 'ml')).toBe(1000);
    expect(contenidoDesdeTexto('GASEOSA 350ML X12', 'ml')).toBe(4200);
  });

  it('para insumos por unidad solo lee el paquete', () => {
    expect(contenidoDesdeTexto('HUEVO AA X30', 'und')).toBe(30);
    expect(contenidoDesdeTexto('GASEOSA 350ML X 12', 'und')).toBe(12);
    expect(contenidoDesdeTexto('GASEOSA 350ML', 'und')).toBeUndefined();
  });

  it('no inventa cuando la dimensión no coincide o no hay medida', () => {
    expect(contenidoDesdeTexto('LECHE 1 LT', 'g')).toBeUndefined();
    expect(contenidoDesdeTexto('CREMA DE LECHE', 'g')).toBeUndefined();
    expect(contenidoDesdeTexto('AZUCAR 2.5KG', 'bulto')).toBeUndefined();
  });

  it('expresa en kilos si el insumo se consume en kilos', () => {
    expect(contenidoDesdeTexto('ARROZ 500 G', 'kg')).toBe(0.5);
  });
});
