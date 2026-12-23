import { sql } from 'drizzle-orm';
import { check, numeric, pgPolicy, pgSchema, text, timestamp, type PgColumn } from 'drizzle-orm/pg-core';

/**
 * Piezas comunes a todas las tablas Postgres (fase 3 de la migración).
 *
 * Vive aparte de `schema.ts` para que el esquema de cada módulo
 * (`modules/<m>/infrastructure/postgres/<m>.schema.ts`) la importe sin ciclo:
 * `schema.ts` solo reúne y reexporta.
 *
 * Todas las tablas van en el schema `app`, NO en `public`: la Data API de
 * Supabase expone `public` a `anon` y `authenticated`.
 */
export const app = pgSchema('app');

/** Rol con el que la app consulta (sin BYPASSRLS). */
export const ROL_APP = 'booki_app';

/**
 * Condición de aislamiento de las tablas de empresa. El `(select ...)` hace que
 * Postgres evalúe la función una vez por consulta (initplan), no fila a fila.
 */
export const deLaEmpresaActual = sql`business_id = (select app.current_business_id())`;

/**
 * Política RLS de una tabla de empresa: solo ve y escribe filas de la empresa
 * de la transacción (`withTenant`/`tenantTx`). Úsala en TODA tabla con
 * `business_id` y llama `.enableRLS()` en la tabla.
 *
 * drizzle-kit no emite `FORCE ROW LEVEL SECURITY`: la migración generada debe
 * llevarlo a mano (lo exige `scripts/db/verificar-seguridad.ts`), y el arnés de
 * pruebas lo aplica solo.
 */
export function politicaEmpresa(tabla: string) {
  return pgPolicy(`${tabla}_aislamiento`, {
    as: 'permissive',
    for: 'all',
    using: deLaEmpresaActual,
    withCheck: deLaEmpresaActual,
  });
}

/**
 * Política de una tabla del plano de control (empresas, usuarios, membresías…):
 * no pertenece a una empresa, la app la lee y escribe por `PostgresService.control`
 * (rol `booki_app`, sin empresa). El filtro lo pone el repositorio.
 */
export function politicaControl(tabla: string) {
  return pgPolicy(`${tabla}_control`, {
    as: 'permissive',
    for: 'all',
    to: ROL_APP,
    using: sql`true`,
    withCheck: sql`true`,
  });
}

/** Llave primaria: los mismos 24 hex de Mongo (decisión 3 del plan). */
export const idPk = () => text('id').primaryKey();

/** Empresa dueña de la fila. Toda tabla de empresa la lleva, con índice. */
export const businessId = () => text('business_id').notNull();

/**
 * Referencia a otra fila (antes `ObjectId` o cadena en Mongo): `text` con los
 * 24 hex. En Mongo muchas son `Mixed` y conviven ObjectId y cadena; aquí siempre
 * es la cadena hex (la fase 4 normaliza al copiar).
 */
export const ref = (nombre: string) => text(nombre);

/**
 * Importe o cantidad. `numeric` sin escala fija con `mode: 'number'`: guarda
 * exactamente el `number` que hoy guarda Mongo (COP entero, pero también
 * cantidades fraccionarias de inventario) sin redondear ni pasar por double, y
 * el repositorio recibe `number` como antes. No cambia ningún cálculo.
 */
export const dinero = (nombre: string) => numeric(nombre, { mode: 'number' });

/**
 * Fechas con zona, como `Date` de JS, con precisión de MILISEGUNDO (`timestamptz(3)`),
 * la misma de `Date` y de Mongo. Con la precisión por defecto (microsegundos) un
 * `defaultNow()` a las 23:59:59.9995 quedaba fuera del filtro `hasta …T23:59:59.999`
 * de ese día y antes del `desde` del siguiente: la venta no salía en ningún reporte
 * (auditoría de la tanda final).
 */
export const fecha = (nombre: string) => timestamp(nombre, { withTimezone: true, mode: 'date', precision: 3 });

/**
 * `createdAt`/`updatedAt` de `timestamps: true` de Mongoose. `updatedAt` se
 * refresca solo en cada `update` de Drizzle (`$onUpdate`).
 */
export const marcasDeTiempo = () => ({
  createdAt: fecha('created_at').notNull().defaultNow(),
  updatedAt: fecha('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

/**
 * `required: true` de Mongoose sobre un texto: Mongoose rechaza `''` (después del
 * `trim`) y `notNull()` de Postgres no. Este check conserva ese rechazo, así
 * que un nombre en blanco sigue siendo un error como en Mongo.
 */
export function noVacio(tabla: string, columna: PgColumn) {
  return check(`${tabla}_${columna.name}_no_vacio`, sql`${columna} <> ''`);
}
