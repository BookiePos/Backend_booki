import { describe, expect, it } from 'vitest';
import { evaluarSeguridad, formatearResultado, type DatosCatalogo } from './evaluar-seguridad.ts';

const sano = (): DatosCatalogo => ({
  tablas: [{ tabla: 'piloto', rlsHabilitada: true, rlsForzada: true, tieneBusinessId: true }],
  politicas: [
    { tabla: 'piloto', politica: 'tenant', using: '(business_id = app.current_business_id())', withCheck: null },
  ],
  roles: [{ rol: 'booki_app', superusuario: false, bypassRls: false }],
  privilegios: [],
  rolesSupabaseExistentes: ['anon', 'authenticated'],
});

describe('evaluarSeguridad', () => {
  it('un catálogo sano no tiene fallas ni avisos', () => {
    const r = evaluarSeguridad(sano());
    expect(r.hallazgos).toEqual([]);
    expect(r.avisos).toEqual([]);
    expect(formatearResultado(r)).toContain('OK');
  });

  it('falla si falta RLS habilitada o forzada', () => {
    const d = sano();
    d.tablas = [
      { tabla: 'a', rlsHabilitada: false, rlsForzada: false, tieneBusinessId: false },
      { tabla: 'b', rlsHabilitada: true, rlsForzada: false, tieneBusinessId: false },
    ];
    const m = evaluarSeguridad(d).hallazgos.map((h) => h.mensaje);
    expect(m).toHaveLength(3);
    expect(m.join('\n')).toMatch(/app\.a no tiene RLS habilitada/);
    expect(m.join('\n')).toMatch(/app\.b no tiene RLS forzada/);
  });

  it('falla con privilegios de anon, authenticated o PUBLIC', () => {
    const d = sano();
    d.privilegios = [
      { objeto: 'schema app', grantee: 'anon', privilegio: 'USAGE' },
      { objeto: 'tabla app.piloto', grantee: 'authenticated', privilegio: 'SELECT' },
      { objeto: 'función app.current_business_id()', grantee: 'PUBLIC', privilegio: 'EXECUTE' },
      { objeto: 'tabla app.piloto', grantee: 'booki_app', privilegio: 'SELECT' },
    ];
    const r = evaluarSeguridad(d);
    expect(r.hallazgos).toHaveLength(3);
    expect(r.hallazgos.every((h) => h.regla === 'privilegios')).toBe(true);
  });

  it('omite anon/authenticated si no existen, con aviso, pero PUBLIC sigue contando', () => {
    const d = sano();
    d.rolesSupabaseExistentes = [];
    d.privilegios = [
      { objeto: 'schema app', grantee: 'anon', privilegio: 'USAGE' },
      { objeto: 'schema app', grantee: 'PUBLIC', privilegio: 'USAGE' },
    ];
    const r = evaluarSeguridad(d);
    expect(r.avisos).toHaveLength(2);
    expect(r.hallazgos).toHaveLength(1);
    expect(r.hallazgos[0]!.mensaje).toMatch(/PUBLIC/);
  });

  it('falla si booki_app es superusuario o tiene BYPASSRLS', () => {
    const d = sano();
    d.roles = [{ rol: 'booki_app', superusuario: true, bypassRls: true }];
    expect(evaluarSeguridad(d).hallazgos.map((h) => h.regla)).toEqual(['booki_app', 'booki_app']);
  });

  it('avisa (sin fallar) si booki_app no existe', () => {
    const d = sano();
    d.roles = [];
    const r = evaluarSeguridad(d);
    expect(r.hallazgos).toEqual([]);
    expect(r.avisos.join()).toMatch(/booki_app/);
  });

  it('falla si una tabla con business_id no tiene política con current_business_id()', () => {
    const d = sano();
    d.politicas = [{ tabla: 'piloto', politica: 'abierta', using: 'true', withCheck: null }];
    const r = evaluarSeguridad(d);
    expect(r.hallazgos.map((h) => h.regla)).toEqual(['politica_tenant']);
  });

  it('acepta la función solo en WITH CHECK y no exige política a tablas sin business_id', () => {
    const d = sano();
    d.politicas = [{ tabla: 'piloto', politica: 'ins', using: null, withCheck: '(business_id = app.current_business_id())' }];
    d.tablas.push({ tabla: 'catalogo', rlsHabilitada: true, rlsForzada: true, tieneBusinessId: false });
    expect(evaluarSeguridad(d).hallazgos).toEqual([]);
  });
});
