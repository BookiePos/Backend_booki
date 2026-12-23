import { sql } from 'drizzle-orm';
import { boolean, index, jsonb, text, uniqueIndex } from 'drizzle-orm/pg-core';
import {
  app,
  businessId,
  fecha,
  idPk,
  marcasDeTiempo,
  noVacio,
  politicaEmpresa,
  ref,
} from '../../../../shared/db/base';
import type { SecretoCifrado } from '../../../../shared/crypto/secretos';
import type { CobroDigitalData, PuntoVentaData, ResolucionFeData } from '../../domain/sede';

/**
 * Tablas de empresa del módulo de sedes (`biz_<id>` en Mongo): `sedes` y
 * `fiscal_emitters`.
 *
 * `fiscal_emitters` la usa también einvoicing (el emisor se ancla al NIT): vive
 * aquí porque `EmisorDeSedeRepository` es de este módulo. El repositorio de
 * einvoicing debe reutilizar `fiscalEmitters` y no declarar otra tabla.
 */

/**
 * Sedes. La configuración que siempre se lee entera (resoluciones DIAN, cajas,
 * cobro digital) va en jsonb. La imagen del QR (~95 KB) va en su propia columna
 * para que los listados no la traigan, como el `-cobroDigital.qrImagen` de Mongo.
 */
export const sedes = app
  .table(
    'sedes',
    {
      id: idPk(),
      businessId: businessId(),
      code: text('code').notNull(),
      name: text('name').notNull(),
      businessName: text('business_name'),
      address: text('address'),
      nit: text('nit'),
      phone: text('phone'),
      legalNote: text('legal_note'),
      nitDv: text('nit_dv'),
      tipoPersona: text('tipo_persona'),
      responsabilidadFiscal: text('responsabilidad_fiscal'),
      responsableIva: boolean('responsable_iva'),
      responsableInc: boolean('responsable_inc'),
      franquicia: boolean('franquicia'),
      regimenRenta: text('regimen_renta'),
      granContribuyente: boolean('gran_contribuyente'),
      ciiu: text('ciiu'),
      departamento: text('departamento'),
      ciudad: text('ciudad'),
      emailFacturacion: text('email_facturacion'),
      /** Emisor fiscal (`fiscal_emitters`) al que pertenece la sede. */
      emisorId: ref('emisor_id'),
      resolucionFe: jsonb('resolucion_fe').$type<ResolucionFeData>(),
      resolucionesFe: jsonb('resoluciones_fe').$type<ResolucionFeData[]>().notNull().default(sql`'[]'::jsonb`),
      puntosVenta: jsonb('puntos_venta').$type<PuntoVentaData[]>(),
      /** `cobroDigital` sin la imagen del QR (esa va en `cobroQrImagen`). */
      cobroDigital: jsonb('cobro_digital').$type<Omit<CobroDigitalData, 'qrImagen'>>(),
      cobroQrImagen: text('cobro_qr_imagen'),
      active: boolean('active').notNull().default(true),
      ...marcasDeTiempo(),
    },
    (t) => [
      // `code` único por empresa (en Mongo, `unique: true` dentro de la base de la empresa).
      uniqueIndex('sedes_business_code_uq').on(t.businessId, t.code),
      index('sedes_business_id_idx').on(t.businessId),
      index('sedes_business_emisor_idx').on(t.businessId, t.emisorId),
      noVacio('sedes', t.code),
      noVacio('sedes', t.name),
      politicaEmpresa('sedes'),
    ],
  )
  .enableRLS();

/**
 * Emisor fiscal: uno por NIT normalizado en cada empresa. Los secretos
 * (`facturaPin`, `nominaPin`, `certPasswordCifrada`) quedan cifrados, en jsonb
 * con la misma forma `{ iv, tag, data, v }` que en Mongo.
 */
export const fiscalEmitters = app
  .table(
    'fiscal_emitters',
    {
      id: idPk(),
      businessId: businessId(),
      razonSocial: text('razon_social'),
      nit: text('nit').notNull(),
      nitNorm: text('nit_norm').notNull(),
      nitDv: text('nit_dv'),
      tipoPersona: text('tipo_persona'),
      responsabilidadFiscal: text('responsabilidad_fiscal'),
      responsableIva: boolean('responsable_iva'),
      responsableInc: boolean('responsable_inc'),
      franquicia: boolean('franquicia'),
      granContribuyente: boolean('gran_contribuyente'),
      regimenRenta: text('regimen_renta'),
      ciiu: text('ciiu'),
      direccion: text('direccion'),
      departamento: text('departamento'),
      ciudad: text('ciudad'),
      municipioDane: text('municipio_dane'),
      telefono: text('telefono'),
      emailFacturacion: text('email_facturacion'),
      domicilioManual: boolean('domicilio_manual'),
      /** '1' producción, '2' habilitación. Viaja en el CUFE. */
      tipoAmbiente: text('tipo_ambiente').notNull().default('2'),
      habilitado: boolean('habilitado').notNull().default(false),
      habilitadoNomina: boolean('habilitado_nomina').notNull().default(false),
      facturaSoftwareId: text('factura_software_id'),
      facturaPin: jsonb('factura_pin').$type<SecretoCifrado>(),
      facturaTestSetId: text('factura_test_set_id'),
      facturaSetAprobadoAt: fecha('factura_set_aprobado_at'),
      posSetAprobadoAt: fecha('pos_set_aprobado_at'),
      nominaSoftwareId: text('nomina_software_id'),
      nominaPin: jsonb('nomina_pin').$type<SecretoCifrado>(),
      nominaTestSetId: text('nomina_test_set_id'),
      certPath: text('cert_path'),
      certVenceAt: fecha('cert_vence_at'),
      certTitular: text('cert_titular'),
      certPasswordCifrada: jsonb('cert_password_cifrada').$type<SecretoCifrado>(),
      certHuella: text('cert_huella'),
      certAviso: text('cert_aviso').$type<'por-vencer' | 'vencido'>(),
      certAvisoAt: fecha('cert_aviso_at'),
      ...marcasDeTiempo(),
    },
    (t) => [
      // Un emisor por NIT normalizado en cada empresa (`nit_norm_unico` de Mongo).
      uniqueIndex('fiscal_emitters_nit_norm_unico').on(t.businessId, t.nitNorm),
      index('fiscal_emitters_business_id_idx').on(t.businessId),
      // `required: true` de Mongoose en `nit` y `nitNorm` (einvoicing, fase 3).
      noVacio('fiscal_emitters', t.nit),
      noVacio('fiscal_emitters', t.nitNorm),
      politicaEmpresa('fiscal_emitters'),
    ],
  )
  .enableRLS();
