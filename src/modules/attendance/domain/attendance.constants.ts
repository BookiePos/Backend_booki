export const EDIT_REQUEST_STATUSES = [
  'pending', // solicitada por el trabajador, a la espera de revisión
  'approved', // aprobada; sus horas ya se aplicaron al registro
  'rejected', // rechazada; el registro no cambia
] as const;
export type EditRequestStatus = (typeof EDIT_REQUEST_STATUSES)[number];
