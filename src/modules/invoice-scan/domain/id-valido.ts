/** ¿Es un identificador de 24 caracteres hexadecimales (el formato de los ids de la base)? */
export const esIdValido = (id: unknown): id is string =>
  typeof id === 'string' && /^[0-9a-fA-F]{24}$/.test(id);
