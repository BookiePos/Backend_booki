# Migración a Postgres — fase 3: esquema y repositorios

Guía para escribir la versión Postgres (Drizzle) de cada repositorio. La fase 2 dejó
cada servicio hablando con interfaces (`domain/repositories/*.repository.ts`) y una
implementación Mongo (`infrastructure/mongo/*.mongo-repository.ts`). La fase 3 agrega
la implementación Postgres de **la misma interfaz**. Ningún servicio cambia.

## Interruptor

`BD_MOTOR=mongo|postgres` (por defecto `mongo`). El módulo registra:

```ts
providers: [repositorio(VENTA_REPOSITORY, VentaMongoRepository, VentaPgRepository)]
```

`repositorio()` vive en `src/shared/db/motor.ts`. Producción sigue en Mongo hasta el corte
(fase 5), cuando los datos se copian todos a la vez.

## Archivos por módulo

```
modules/<m>/infrastructure/postgres/
  <m>.schema.ts                tablas Drizzle del módulo
  <x>.pg-repository.ts         implementa la misma interfaz que <x>.mongo-repository.ts
  <x>.pg-repository.spec.ts    los mismos casos que el spec Mongo, contra PGlite
```

- Agrega `export * from '../../modules/<m>/infrastructure/postgres/<m>.schema';` al
  final de `src/shared/db/schema.ts`, una línea por módulo y en orden alfabético.
- **No generes migraciones** (`pnpm db:generate`) ni toques `src/shared/db/migrations/`:
  dos ramas generando a la vez chocan en el journal. Las genera quien integra, una por
  tanda. El arnés de pruebas aplica solo lo que falta.

## Tablas

Usa las piezas de `src/shared/db/base.ts`:

| Mongo | Postgres |
|---|---|
| `_id` | `id: idPk()`: los mismos 24 hex, `text`. Los nuevos se generan con `nuevoId()` (`shared/db/ids.ts`) |
| Base `biz_<id>` | `businessId: businessId()` + índice + `politicaEmpresa('<tabla>')` + `.enableRLS()` |
| Base `control` | sin `business_id`, `politicaControl('<tabla>')` + `.enableRLS()` |
| Referencia `ObjectId` (muchas son `Mixed`) | `ref('columna')`: siempre la cadena hex |
| `Number` de dinero o cantidad | `dinero('columna')`: `numeric` sin escala, se lee como `number`. No redondea ni cambia cálculos |
| `Date` | `fecha('columna')` |
| `timestamps: true` | `...marcasDeTiempo()` |
| Subdocumento que siempre se lee entero | `jsonb('columna').$type<T>()` |
| Lista que se consulta o se suma (líneas, renglones, movimientos) | tabla hija con `ref` al padre y su propio `business_id` |
| Texto con `required: true` | `.notNull()`, y `noVacio('<tabla>', t.col)` **solo si** el campo se escribe por `create`/`save()` (donde Mongoose valida y rechaza `''`). Si también se escribe con `updateOne`/`findOneAndUpdate` sin `runValidators`, Mongo acepta `''` ahí: no pongas el check |
| `enum` de Mongoose | `text` (o `text().$type<'a' \| 'b'>()`); sin `pgEnum`, porque cambiar un enum de Postgres exige migración |
| Índice único o parcial | `uniqueIndex(...).on(t.businessId, ...)`, con `.where(sql\`...\`)` si era parcial. En tablas de empresa, el `business_id` va primero |
| TTL | columna de vencimiento + limpieza en `/cron/diario` (anótalo en el hand-back) |

- Las tablas van en snake_case (`sale_lines`). Las columnas también en snake_case, pero la
  **propiedad TS lleva el nombre exacto del campo Mongo** (`customerId: ref('customer_id')`),
  para que la fila salga con la misma forma.
- Las tablas de empresa llevan `business_id` también en las tablas hijas: RLS no sigue
  llaves foráneas.

## Repositorios

- Inyecta `PostgresService` (global). Toda operación de empresa corre en
  `this.pg.tenantTx(tx => …)`. Las de control corren en `this.pg.control(tx => …)`.
- **Filtra siempre `business_id` en el `where`**, además de RLS, con la empresa de
  `empresaParaConsulta()` (`shared/db/tenancy.ts`). Al insertar, pon `businessId` con esa
  misma empresa. RLS es la segunda barrera, no la única.
- Devuelve el mismo objeto plano que el repositorio Mongo: `{ ...fila, id, _id: id }`, con
  las referencias como cadena. Si la interfaz devuelve hijos anidados (líneas dentro de la
  venta), arma ese árbol.
- Equivalencias atómicas:
  - `findOneAndUpdate` con condición como candado → `update … where <condición> returning`.
    Si no devuelve filas, la condición no se cumplía.
  - `$inc` → `set x = x + $1` (`sql\`${t.x} + ${n}\``) con `returning`.
  - `session`/`withTransaction` → la misma `tx` en todo el bloque.
  - Errores de duplicado (`E11000`) → código `23505` de Postgres. Si el servicio reconoce
    el error de duplicado, tradúcelo al mismo error que entiende.
  - `populate()` → `join` o una segunda consulta dentro de la misma `tx`.
- Paginación y orden: el mismo `sort`, el mismo límite y el mismo desempate.

## Contadores y consecutivos

- Un contador es una fila por empresa y clave (como `counters` de Mongo, `{_id: clave, seq}`):
  `seq` = último número emitido.
- Primero `update … set seq = seq + 1 returning`. Solo si no hay fila, se estrena con
  `insert … on conflict do update`. Nunca recorras la tabla de documentos en cada emisión
  (ver `siguienteNumero` en `core-ledger/infrastructure/postgres/asiento.pg-repository.ts`).
- Corre en su propia transacción, como el `$inc` de Mongo: un número gastado no se devuelve.

## Triggers y SQL a mano

drizzle-kit no modela triggers ni `FORCE ROW LEVEL SECURITY`. Lo que deba proteger datos
también contra quien salta RLS (inmutabilidad del libro) va como SQL a mano al final de la
migración de la tanda, con `REVOKE ALL … FROM PUBLIC` y `GRANT EXECUTE … TO booki_app` para
cada función nueva. El arnés de pruebas aplica las migraciones versionadas, así que esos
triggers también corren en los specs.

## Cambios de comportamiento aceptados

- **Cantidades fraccionarias:** lo que se suma o compara en SQL (`qty + n`, `qty >= n`,
  `sum`) es decimal exacto, no double como en Mongo: 0,7 + 0,1 da 0,8 y no
  0,7999999999999999. En COP entero no cambia nada. Lo que se calcula en JS sigue igual.
- **Orden de inserción:** las tablas cuyo orden natural importaba en Mongo (lotes para FEFO,
  kardex) llevan una columna identidad `seq`; nunca se desempata solo con `created_at`.
- **Transacciones:** las de inventario reintentan interbloqueos (40P01/40001) hasta 3 veces,
  como `withTransaction` de Mongo.
- **Fusión de productos:** `FusionProductosPgRepository` repunta las referencias de catálogo, recetas,
  compras, producción, facturas y alias en la MISMA transacción de la unidad de trabajo. Con
  `BD_MOTOR=postgres` ningún repositorio Mongo recibe una unidad de Postgres (el interruptor es global),
  así que se quitó el 501 de `inventory/infrastructure/mongo/sesion.ts`. Orden de bloqueos de la fusión:
  `products` (por id) → `catalog_products` → `catalog_product_lines` → `bom_recipes` → `purchase_orders` →
  `purchase_order_lines` → `production_orders` → `invoice_scans` → `supplier_item_aliases`. Los renglones en
  `jsonb` (recetas, producción, decisiones de factura) se reescriben con SQL sobre el `jsonb`.
- **Reporte de ventas:** `VentasReportePgRepository` traduce los `$facet` a SQL sobre `sales`, `sale_lines` y
  `sale_returns`. El único redondeo es el `$round` de `byMethod`, que en Mongo es «mitad al par»
  (500,5 → 500; 1.501,5 → 1.502): se imita explícitamente porque `round` de Postgres sube la mitad.
- **Facturación (Wompi):** `subscriptions`, `billing_payments` y `billing_payment_methods` son de control
  (`empresa_id`, `politicaControl`). La referencia única del pago traduce el 23505 al mismo `code: 11000`
  que daba Mongo.
- **Onboarding:** no tiene repositorio propio; solo orquesta servicios de otros módulos, así que funciona
  con `BD_MOTOR=postgres` cuando esos módulos tienen versión Postgres.
- **Checks de montos:** se ponen donde Mongoose tenía `min: 0` y la escritura era un documento
  completo. Donde Mongo hacía `$inc` (que no valida `min`) y el saldo puede quedar negativo
  con razón (p. ej. `saldo_favor_clientes.saldo` al deshacer un abono ya gastado), no se pone.
- **Contadores:** `seq` es `bigint`: `sales_counters` también guarda `Date.now()` como
  candado de llaves de idempotencia.
- **IDs que vienen del cliente** (UUID del terminal offline): llave primaria
  `(business_id, id)`, nunca global; en Mongo cada empresa tenía su base.

## Notas para la fase 4 (copia de datos)

- **Orden:** copiar cada colección en orden de `_id` para que `seq` reproduzca el orden natural.

- **Contadores:** sembrar `seq = greatest(counters[clave].seq de Mongo, mayor consecutivo
  existente)`. **No** sembrar «mayor + 1»: el siguiente saldría mayor + 2.
- **Libro:** los `CHECK` exigen débitos = créditos y montos ≥ 0, así que un asiento viejo
  descuadrado hará fallar la copia; hay que revisarlo, no saltarlo. El índice de origen vivo
  es más estricto que el de Mongo (campo ausente = null): antes de copiar, corre en seco un
  conteo de orígenes vivos duplicados.
- **Referencias:** en Mongo conviven ObjectId y cadena (campos `Mixed`); al copiar, todo pasa
  a la cadena hex.

## Pruebas

```ts
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';

let base: BasePrueba;
beforeAll(async () => { base = await basePrueba(); }, 60_000);
afterEach(() => base.vaciar());
afterAll(() => base.cerrar());
// repo = new VentaPgRepository(base.servicio);
// TenantContext.run({ businessId, dbName: dbNameForBusiness(businessId) }, () => repo.metodo(...))
```

- Cubre los mismos casos que el spec Mongo del repositorio y añade uno de aislamiento: la
  empresa B no ve ni modifica filas de A.
- Siembra con `base.db` (salta RLS) o con el propio repositorio.

## Verificación antes del hand-back

- `node scripts/gates.mjs` en verde y `pnpm test:integracion` (sigue en Mongo).
- `pnpm build` y arranque del DI dos veces: con `BD_MOTOR` sin definir y con `BD_MOTOR=postgres`.
  Usa `PORT=3999 timeout 60 node --env-file=../Backend/.env dist/main.js`; debe decir
  «Nest application successfully started».
- Ningún cálculo de dinero, libro, DIAN o nómina cambia. Solo cambia dónde se guarda.
