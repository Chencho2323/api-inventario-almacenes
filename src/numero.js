/**
 * Utilidades numericas del inventario.
 *
 * Las cantidades se manejan en unidades enteras de mil (tres decimales) y el
 * dinero en centavos (dos decimales). Redondear en un solo lugar evita que dos
 * modulos guarden el mismo saldo con diferencias de un centavo.
 */

import { ErrorDeValidacion } from "./errores.js";

/** Cantidades: hasta tres decimales, como lo hace un kardex de bodega. */
export const DECIMALES_CANTIDAD = 3;

/** Dinero: dos decimales, en la moneda de la empresa. */
export const DECIMALES_DINERO = 2;

/**
 * Redondea a un numero fijo de decimales sin arrastrar el error binario del
 * punto flotante (0.1 + 0.2 no debe terminar en 0.30000000000000004).
 *
 * @param {number} valor
 * @param {number} decimales
 * @returns {number}
 */
export function redondear(valor, decimales) {
  if (!Number.isFinite(valor)) {
    throw new ErrorDeValidacion("El valor debe ser un numero finito.", "valor");
  }
  const factor = 10 ** decimales;
  return Math.round((valor + Number.EPSILON) * factor) / factor;
}

/**
 * Convierte cualquier entrada numerica aceptable en una cantidad con tres
 * decimales. Acepta numeros y cadenas numericas, que es lo que llega por HTTP.
 *
 * @param {unknown} valor
 * @param {string} campo Nombre del campo, para el mensaje de error.
 * @returns {number}
 */
export function aCantidad(valor, campo = "cantidad") {
  const numero = aNumero(valor, campo);
  return redondear(numero, DECIMALES_CANTIDAD);
}

/**
 * Igual que `aCantidad` pero para dinero: dos decimales.
 *
 * @param {unknown} valor
 * @param {string} campo
 * @returns {number}
 */
export function aDinero(valor, campo = "valor") {
  const numero = aNumero(valor, campo);
  return redondear(numero, DECIMALES_DINERO);
}

/**
 * Una cantidad de movimiento tiene que ser mayor que cero. El signo lo pone el
 * tipo de movimiento (entrada, salida), no el numero que manda el cliente.
 *
 * @param {unknown} valor
 * @param {string} campo
 * @returns {number}
 */
export function aCantidadPositiva(valor, campo = "cantidad") {
  const cantidad = aCantidad(valor, campo);
  if (cantidad <= 0) {
    throw new ErrorDeValidacion(
      `La cantidad de ${campo} debe ser mayor que cero.`,
      campo,
    );
  }
  return cantidad;
}

/**
 * @param {unknown} valor
 * @param {string} campo
 * @returns {number}
 */
function aNumero(valor, campo) {
  if (valor === null || valor === undefined || valor === "") {
    throw new ErrorDeValidacion(`Falta el campo ${campo}.`, campo);
  }
  const numero = typeof valor === "number" ? valor : Number(String(valor).trim());
  if (!Number.isFinite(numero)) {
    throw new ErrorDeValidacion(
      `El campo ${campo} debe ser un numero, llego "${String(valor)}".`,
      campo,
    );
  }
  return numero;
}
