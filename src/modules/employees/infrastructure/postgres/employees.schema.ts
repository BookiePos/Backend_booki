import { boolean, check, index, jsonb, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import {
  app,
  businessId,
  dinero,
  idPk,
  marcasDeTiempo,
  noVacio,
  politicaEmpresa,
  ref,
} from '../../../../shared/db/base';
import type { DocumentoLegalData } from '../../domain/empleado';
import type {
  AccountType,
  ArlRiskLevel,
  ContractType,
  EmpDocType,
  EmployeeStatus,
  Gender,
  SalaryType,
} from '../../domain/employees.constants';

/**
 * Tablas de empresa de empleados (`biz_<id>` en Mongo). Las propiedades TS llevan
 * el nombre exacto del campo Mongo.
 *
 * `documents` (checklist legal del expediente) va en jsonb: se lee y se escribe
 * siempre entero con el empleado y nadie lo suma ni lo filtra por SQL.
 * Datos personales: documento, cuenta bancaria y salario.
 */

/** `positions`: cargos. Único por nombre dentro de la empresa. */
export const positions = app
  .table(
    'positions',
    {
      id: idPk(),
      businessId: businessId(),
      name: text('name').notNull(),
      description: text('description'),
      active: boolean('active').notNull().default(true),
      ...marcasDeTiempo(),
    },
    (t) => [
      uniqueIndex('positions_business_name_uq').on(t.businessId, t.name),
      noVacio('positions', t.name),
      politicaEmpresa('positions'),
    ],
  )
  .enableRLS();

/** `employees`: expediente de RRHH. Único por (tipo, número de documento) en la empresa. */
export const employees = app
  .table(
    'employees',
    {
      id: idPk(),
      businessId: businessId(),
      docType: text('doc_type').$type<EmpDocType>().notNull().default('CC'),
      docNumber: text('doc_number').notNull(),
      firstName: text('first_name').notNull(),
      lastName: text('last_name').notNull(),
      birthDate: text('birth_date'),
      gender: text('gender').$type<Gender>(),
      phone: text('phone'),
      email: text('email'),
      address: text('address'),
      city: text('city'),
      emergencyContactName: text('emergency_contact_name'),
      emergencyContactPhone: text('emergency_contact_phone'),
      positionId: ref('position_id'),
      positionName: text('position_name'),
      sedeId: ref('sede_id'),
      contractType: text('contract_type').$type<ContractType>().notNull().default('indefinido'),
      hireDate: text('hire_date'),
      endDate: text('end_date'),
      salary: dinero('salary'),
      salaryType: text('salary_type').$type<SalaryType>(),
      workSchedule: text('work_schedule'),
      eps: text('eps'),
      afp: text('afp'),
      arl: text('arl'),
      arlRiskLevel: text('arl_risk_level').$type<ArlRiskLevel>(),
      compensationFund: text('compensation_fund'),
      severanceFund: text('severance_fund'),
      bank: text('bank'),
      accountType: text('account_type').$type<AccountType>(),
      accountNumber: text('account_number'),
      documents: jsonb('documents').$type<DocumentoLegalData[]>().notNull().default([]),
      status: text('status').$type<EmployeeStatus>().notNull().default('activo'),
      terminationDate: text('termination_date'),
      terminationReason: text('termination_reason'),
      userId: text('user_id'),
      notes: text('notes'),
      secondLastName: text('second_last_name'),
      otherNames: text('other_names'),
      docTypeDian: text('doc_type_dian'),
      tipoTrabajador: text('tipo_trabajador'),
      subTipoTrabajador: text('sub_tipo_trabajador'),
      altoRiesgoPension: boolean('alto_riesgo_pension'),
      tipoContratoDian: text('tipo_contrato_dian'),
      municipioDaneTrabajo: text('municipio_dane_trabajo'),
      direccionTrabajo: text('direccion_trabajo'),
      medioPago: text('medio_pago'),
      ...marcasDeTiempo(),
    },
    (t) => [
      uniqueIndex('employees_business_doc_uq').on(t.businessId, t.docType, t.docNumber),
      index('employees_business_name_idx').on(t.businessId, t.lastName, t.firstName),
      index('employees_business_sede_idx').on(t.businessId, t.sedeId),
      noVacio('employees', t.docNumber),
      noVacio('employees', t.firstName),
      noVacio('employees', t.lastName),
      check('employees_salary_no_negativo', sql`${t.salary} >= 0`),
      politicaEmpresa('employees'),
    ],
  )
  .enableRLS();
