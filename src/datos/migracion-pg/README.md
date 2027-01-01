# Copia de datos Mongo → Postgres (fase 4)

Copia lo que hay en Mongo (una base `biz_<id>` por empresa más la base de control) a las
tablas Postgres de la fase 3, y comprueba que las cifras cuadran.

```bash
pnpm migrar:pg --todas                      # informe EN SECO de todo: no deja nada escrito
pnpm migrar:pg --empresa <id>               # una empresa, en seco
pnpm migrar:pg --empresa <id> --aplicar     # escribe
pnpm migrar:pg --control --aplicar          # solo el plano de control
pnpm migrar:pg --todas --solo users,roles   # solo esos copiadores
```

Variables: `MONGODB_URI` (y `CONTROL_MONGODB_URI`) y **`DATABASE_URL_MIGRACIONES`**, la
conexión con el rol dueño (el que salta RLS). Nunca se imprimen las URLs. Termina con
código 1 si hay alguna `DIFERENCIA`, algún documento que no cupo o un alcance que falló.

## Cómo funciona

- **En seco de verdad:** sin `--aplicar` la copia corre completa dentro de una transacción
  que se deshace al final, así el informe incluye lo que Postgres rechazaría (CHECK, únicos).
- **Una transacción por empresa** (y una para el control). Las tablas de empresa se escriben
  con su `business_id` y `app.business_id` puesto; las de control, sin empresa. El rol no se
  cambia: la conexión de migraciones salta RLS (se exige al empezar).
- **Orden de `_id`, por lotes de 500**, con `insert … on conflict (llave primaria) do nothing`:
  repetir la copia no duplica. Las columnas `seq` (identidad) se llenan solas en el orden de
  inserción, que es el de `_id`.
- **Lo que no cabe no se arregla ni se salta en silencio.** Un documento que falla (CHECK,
  `noVacio` con `''`, asiento descuadrado, origen vivo duplicado, campo obligatorio ausente…) no
  se copia —ni a medias: cabecera y renglones van juntos en un savepoint— y sale en el informe
  con su `_id` y el motivo. Solo la llave primaria se ignora en el conflicto; cualquier otro
  índice único violado se reporta.
- **Verificación** al terminar cada alcance, con una fila OK/DIFERENCIA por cifra: conteos por
  colección y tabla (incluidas hijas), sumas de dinero y cantidades, libro cuadrado y el
  siguiente consecutivo que daría Postgres contra el que daría Mongo.
- **Avisos:** un campo con valor y sin columna, o una fecha ausente que tomaría la hora de la copia,
  salen contados en el informe. No impiden copiar: hay que leerlos antes de `--aplicar`.
- **Solo confirma si todo cuadra:** con `--aplicar`, cualquier DIFERENCIA, documento sin copiar o dato
  sin copiador deshace la empresa completa. `--aceptar-diferencias` confirma igual, tras revisarlas.
- **Exige tablas vacías:** lo que ya está no se actualiza aunque haya cambiado en Mongo, así que copiar
  encima mezclaría versiones. `--sobre-existente` lo permite; no se usa en el corte.
- **La app debe estar en mantenimiento** durante la copia real: las colecciones se leen una tras otra,
  sin una foto única de Mongo.
- **Dos servidores:** el control sale de `CONTROL_MONGODB_URI` y las empresas de `MONGODB_URI`, como en la app.
- **Contadores:** `seq = greatest(contador de Mongo, mayor consecutivo existente)`, nunca
  «mayor + 1». Un contador copiado jamás baja.

## Añadir un copiador

1. Lee el `*.schema.ts` de la tabla y el `*.pg-repository.ts`: la fila copiada debe ser la que
   el repositorio habría escrito (campos ausentes → default/null, fechas `Date`, referencias a
   cadena hex, `Mixed` tal cual).
2. Si la colección va a UNA tabla con los mismos nombres de campo, basta una línea:

   ```ts
   directo({ nombre: 'stock_items', alcance: 'empresa', coleccion: 'stock_items',
             tabla: stockItems, sumas: ['qty'] })
   ```

   `sumas` son los campos de dinero o cantidad que se suman y comparan Mongo contra Postgres.
   `preparar(doc)` ajusta el documento antes de mapear (aplanar subdocumentos, defaults del
   repositorio); `renombres` cubre columnas con otro nombre de campo.
3. Si hay hijas (arreglos embebidos), escribe `mapear(doc, ctx)` a mano devolviendo
   `{ filas: [{ tabla, fila }…], problemas: string[] }` y declara `hijas: [{ tabla, arreglo, sumas }]`
   (ver `copiadores/libro.ts`, asientos). Usa `filaDirecta(tabla, doc, ctx, { fijas })` para cada
   fila y `idDeterminista(...)` para los ids de lo que en Mongo no tenía `_id` propio (así la copia
   sigue siendo idempotente). Todo lo que impida copiar el documento va a `problemas`.
4. Verificaciones propias (`verificaciones`: `{ nombre, mongo(c), pg(c) }`) para lo que no sea
   conteo o suma: consecutivos, cuadre, etc. `alConflicto` y `despues` sirven para contadores.
5. Añade el archivo en `copiadores/` y súmalo a `registro.ts`; agrega un caso a
   `migracion-pg.integracion.ts` (documento real con ObjectId y cadenas mezcladas, ausentes y
   `Mixed`; comprueba la fila contra la que escribiría el repositorio).

## Cubierto (todas las tablas)

- **control:** `businesses`, `business_directory`, `password_resets`, `registros_pendientes`, `login_fallos`.
- **core-auth:** `users`, `roles`, `invitations`, `refresh_tokens`.
- **sedes:** `sedes`, `fiscal_emitters`.
- **core-params, core-tax, core-audit:** `core_parameters`, `core_tax_rates`, `core_audit_logs`.
- **core-ledger:** `ledger_accounts`, `ledger_journal_entries` + `ledger_journal_lines`,
  `ledger_counters` (claves `ledger:*` de `counters`), `ledger_conciliacion_pendientes`.
- **caja:** `caja_sessions`, `caja_movements`.
- **inventory:** `product_categories`, `products`, `stock_items`, `stock_lots`, `stock_movements`.
- **finance** (`copiadores/finanzas.ts`): categorías, gastos y recurrentes, `finance_payables` + abonos, `finance_receivables` + abonos + descuentos de cartera, cuentas y movimientos de tesorería, presupuestos (líneas en jsonb), conciliaciones de pagos.
- **sales** (`copiadores/ventas.ts`): `sales` + líneas, componentes, lotes de componentes y faltantes offline (`platform`, `documentoFiscal` y `offlineOverride` aplanados como los aplana el repositorio), devoluciones, cuentas, liquidaciones de plataforma, saldo a favor, notas sin referencia + asignaciones, reservas, candados y conflictos offline, y los contadores `sale:*`, `order:*`, `sale-offline:*`, `idem:*` de `counters` en `sales_counters`.
- **catálogo, clientes, proveedores, descuentos, domicilios** (`copiadores/catalogo.ts`): productos vendibles (receta y empaque) y listas de precios con renglones, `customers`, `suppliers`, `discounts`, `delivery_zones` (el domicilio de cada venta va en `sales.delivery`).
- **compras** (`copiadores/compras.ts`): órdenes de compra con renglones y recepciones, y el contador `purchase_order`.

Los contadores de `sales_counters` se reparten por prefijo de clave entre copiadores (`filtroPg` limita sus conteos); los filtros de los distintos copiadores son disjuntos.

- **producción:** `bom_recipes`, `production_orders`.
- **restaurante:** `restaurant_tables`, `restaurant_orders` + `restaurant_order_items` (id = `_id` del ítem).
- **empleados y asistencia:** `positions`, `employees`, `attendance_records`, `attendance_edit_requests`.
- **nómina:** `payroll_settings`, `payroll_runs` + `payroll_run_slips`, `payroll_quincenas` +
  `payroll_quincena_lineas`, `payroll_deductions`, `payroll_novedades`, `payroll_liquidaciones`,
  `payroll_pagos_prestaciones`. Importes y `breakdown` tal cual; se verifican `totals.*` de la
  corrida, devengado/deducciones/neto de colillas y líneas, `breakdown.total` de liquidaciones.
- **factura electrónica:** `electronic_documents`, `payroll_e_documents` (fila = `valoresNuevos`
  del repositorio; CUFE/CUNE, XML, números y totales tal cual; un prefijo que el repositorio
  reescribiría se reporta), `einvoicing_habilitaciones`, `payroll_habilitaciones`.
- **folios y contadores** (`counters` → `sales_counters`, filtrados también del lado Postgres con
  `filtroPg`): `fe:*` y `nc:*` (legado) tal cual; `nomina:<nit>:<prefijo>`, `production_order` (OP-n) y
  `restaurant_order` (CMD-n) a `greatest(contador, mayor número copiado)`. Se verifica el
  siguiente consecutivo por clave.
- **billing** (control, sin `business_id` de tenancy; `empresa_id` es dato): `subscriptions`,
  `billing_payments`, `billing_payment_methods`.
- **invoice-scan:** `invoice_scans`, `supplier_item_aliases`.

## Datos reales que pueden no caber

- Asiento con débitos ≠ créditos (cabecera o renglones) o cabecera ≠ suma de renglones.
- Dos asientos vivos del mismo `(sourceType, sourceId)` (índice de origen vivo, más estricto que el de Mongo).
- Textos obligatorios en blanco (`''`) donde la tabla exige `noVacio`.
- Más de un `registros_pendientes` de tipo `aviso` por correo (Postgres exige uno).
- Campos obligatorios ausentes o `null` en columnas `notNull`, valores de otro tipo (fecha como número, etc.).
- Importes negativos donde hay `CHECK >= 0` (ventas, líneas, cuentas por cobrar y pagar, órdenes de compra…).
- Dos ventas con el mismo `(sede, número)`, dos clientes o proveedores con el mismo `(tipo, documento)`, dos pedidos de plataforma completados iguales, dos órdenes de compra con el mismo número.
- Abonos, renglones o recepciones con campos obligatorios ausentes (`userEmail`, `description`…): se rechaza el documento entero, con sus hijas.
- Colecciones o claves de `counters` que ningún copiador lee: salen en el informe como «datos que NINGÚN copiador lee» y la copia termina con código 1. Lo efímero que no se copia a propósito está en `COLECCIONES_IGNORADAS` (`sin-copiador.ts`).
- Ítem de comanda con `qty` < 1, colilla o línea de quincena sin `employeeName`/`employeeId`.
- Dos ajustes 103 vivos del mismo predecesor (`predecesor.cune`), dos 102 vigentes del mismo
  (empleador, mes, trabajador), consecutivo DIAN repetido por (NIT, prefijo, número).
- Prefijo de documento electrónico con espacios o minúsculas (el repositorio lo reescribiría).
- Dos quincenas pagadas del mismo (mes, trabajador), dos liquidaciones aprobadas del mismo
  empleado, dos pagos de prestación vivos del mismo tramo, dos `arrastre` vivos del mismo origen.
- `einvoicing_habilitaciones` sin `clase` (legado) o dos sets del mismo (emisor, clase).
