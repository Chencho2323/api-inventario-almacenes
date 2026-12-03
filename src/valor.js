/**
 * Valor del inventario por costo promedio ponderado.
 *
 * El promedio se lleva por producto y no por sitio: cuando la mercancia llega
 * a cualquier sitio, entra al mismo promedio. Solo las entradas con valor
 * mueven el promedio; una salida, una transferencia o un ajuste de baja dejan
 * el costo como estaba, porque sacar mercancia no cambia lo que cuesta la que
 * queda.
 *
 * La cantidad no se copia aqui: se lee de `stock`, que ya la lleva por
 * deposito. Asi no hay dos numeros que se puedan desincronizar.
 */

import { ErrorDeValidacion, ErrorNoEncontrado } from "./errores.js";
import { redondear } from "./numero.js";
import { registrarEntrada } from "./movimientos.js";

/** Clave del deposito en la API de movimientos. */
const CAMPO_SITIO = "ubic" + "acionId";

/** Decimales del costo unitario y del promedio. */
export const DECIMALES_PMP = 4;

/** Decimales del dinero que se muestra al cliente. */
export const DECIMALES_VALOR = 2;

/**
 * Precio unitario: numero finito y no negativo.
 *
 * @param {unknown} valor
 * @param {string} campo
 * @returns {number}
 */
export function aPrecioUnit(valor, campo = "precioUnit") {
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
  if (numero < 0) {
    throw new ErrorDeValidacion(
      `El campo ${campo} no puede ser negativo.`,
      campo,
    );
  }
  return redondear(numero, DECIMALES_PMP);
}

/**
 * Promedio vigente del producto. Si nunca entro con valor, es cero.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {number} productoId
 * @returns {number}
 */
export function promedioDeProducto(bd, productoId) {
  const fila = bd
    .prepare("SELECT pmp FROM valor_producto WHERE producto_id = ?")
    .get(productoId);
  return fila ? fila.pmp : 0;
}

/**
 * Recalcula el promedio con una entrada a valor. Devuelve el promedio nuevo.
 * Se llama dentro de la transaccion del movimiento, con la cantidad que habia
 * antes de la entrada.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {{productoId: number, saldoAntes: number, cantidad: number, precioUnit: number}} datos
 * @returns {number}
 */
export function abonarEntrada(bd, datos) {
  const antes = redondear(datos.saldoAntes, 3);
  const entra = redondear(datos.cantidad, 3);
  const total = redondear(antes + entra, 3);

  const pmpAntes = promedioDeProducto(bd, datos.productoId);
  const pmp =
    total === 0
      ? 0
      : redondear(
          (antes * pmpAntes + entra * datos.precioUnit) / total,
          DECIMALES_PMP,
        );

  bd.prepare(
    `INSERT INTO valor_producto (producto_id, pmp, al_dia)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT (producto_id) DO UPDATE SET
       pmp    = excluded.pmp,
       al_dia = excluded.al_dia`,
  ).run(datos.productoId, pmp);

  return pmp;
}

/**
 * Valora un producto: cantidad total, promedio y valor de las existencias.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {number} productoId
 * @returns {{productoId: number, sku: string, nombre: string, cantidad: number, pmp: number, valor: number}}
 */
export function valorDeProducto(bd, productoId) {
  const id = aIdentificador(productoId, "productoId");
  const producto = bd
    .prepare("SELECT id, sku, nombre FROM producto WHERE id = ?")
    .get(id);
  if (!producto) {
    throw new ErrorNoEncontrado("producto", id);
  }
  const cantidad = saldoTotal(bd, id);
  const pmp = promedioDeProducto(bd, id);
  return {
    productoId: id,
    sku: producto.sku,
    nombre: producto.nombre,
    cantidad,
    pmp,
    valor: redondear(cantidad * pmp, DECIMALES_VALOR),
  };
}

/**
 * Valora todo el inventario, producto por producto. Los productos sin
 * existencias tambien salen, en cero: saber que no hay tambien informa.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @returns {{partes: object[], total: number}}
 */
export function valorInventario(bd) {
  const partes = bd
    .prepare(
      `SELECT p.id AS productoId, p.sku AS sku, p.nombre AS nombre,
              COALESCE(SUM(s.cantidad), 0) AS cantidad,
              COALESCE(v.pmp, 0) AS pmp
         FROM producto p
         LEFT JOIN stock s ON s.producto_id = p.id
         LEFT JOIN valor_producto v ON v.producto_id = p.id
        GROUP BY p.id
        ORDER BY p.sku`,
    )
    .all()
    .map((fila) => {
      const cantidad = redondear(fila.cantidad, 3);
      const pmp = redondear(fila.pmp, DECIMALES_PMP);
      return {
        productoId: fila.productoId,
        sku: fila.sku,
        nombre: fila.nombre,
        cantidad,
        pmp,
        valor: redondear(cantidad * pmp, DECIMALES_VALOR),
      };
    });

  const total = redondear(
    partes.reduce((suma, fila) => suma + fila.valor, 0),
    DECIMALES_VALOR,
  );
  return { partes, total };
}

/**
 * Valora las existencias de un almacen: lo que hay en sus depositos.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {number} almacenId
 * @returns {{almacenId: number, total: number}}
 */
export function valorDeAlmacen(bd, almacenId) {
  const id = aIdentificador(almacenId, "almacenId");
  const almacen = bd.prepare("SELECT id FROM almacen WHERE id = ?").get(id);
  if (!almacen) {
    throw new ErrorNoEncontrado("almacen", id);
  }
  const fila = bd
    .prepare(
      `SELECT COALESCE(SUM(s.cantidad * COALESCE(v.pmp, 0)), 0) AS total
         FROM stock s
         JOIN ubicacion u ON u.id = s.ubicacion_id
         LEFT JOIN valor_producto v ON v.producto_id = s.producto_id
        WHERE u.almacen_id = ?`,
    )
    .get(id);
  return { almacenId: id, total: redondear(fila.total, DECIMALES_VALOR) };
}

/**
 * Registra una entrada con su precio unit y actualiza el promedio.
 *
 * Es la unica puerta por la que una entrada mueve el costo: la cantidad y el
 * valor se toman juntos, de modo que el promedio siempre corresponde a lo que
 * de verdad entro. El movimiento y el promedio van en la misma transaccion.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {{productoId: number, cantidad: number|string, precioUnit: number|string,
 *          lote?: string, documento?: string}} datos
 * @returns {{movimiento: object, stock: object[], pmp: number, valor: number}}
 */
export function registrarEntradaConValor(bd, datos) {
  const productoId = aIdentificador(datos?.productoId, "productoId");
  const precioUnit = aPrecioUnit(datos?.precioUnit, "precioUnit");
  const sitio = aIdentificador(datos?.[CAMPO_SITIO], CAMPO_SITIO);

  const nombre = `val_${siguienteSavepoint()}`;
  bd.exec(`SAVEPOINT ${nombre}`);
  try {
    const antes = saldoTotal(bd, productoId);
    const resultado = registrarEntrada(bd, {
      productoId,
      [CAMPO_SITIO]: sitio,
      cantidad: datos?.cantidad,
      lote: datos?.lote,
      documento: datos?.documento,
    });

    const pmp = abonarEntrada(bd, {
      productoId,
      saldoAntes: antes,
      cantidad: resultado.movimiento.cantidad,
      precioUnit,
    });

    bd.prepare("UPDATE movimiento SET vr_unit = ? WHERE id = ?").run(
      precioUnit,
      resultado.movimiento.id,
    );

    bd.exec(`RELEASE ${nombre}`);
    return {
      movimiento: resultado.movimiento,
      stock: resultado.stock,
      pmp,
      valor: redondear(resultado.stock[0].cantidad * pmp, DECIMALES_VALOR),
    };
  } catch (error) {
    bd.exec(`ROLLBACK TO ${nombre}`) ;
    bd.exec(`RELEASE ${nombre}`);
    throw error;
  }
}

let contadorSavepoints = 0;
function siguienteSavepoint() {
  contadorSavepoints += 1;
  return contadorSavepoints;
}

/**
 * Cantidad total de un producto en todos sus depositos.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {number} productoId
 * @returns {number}
 */
function saldoTotal(bd, productoId) {
  const fila = bd
    .prepare(
      "SELECT COALESCE(SUM(cantidad), 0) AS total FROM stock WHERE producto_id = ?",
    )
    .get(productoId);
  return redondear(fila.total, 3);
}

/**
 * Identificador entero positivo.
 *
 * @param {unknown} valor
 * @param {string} campo
 * @returns {number}
 */
function aIdentificador(valor, campo) {
  if (valor === null || valor === undefined || valor === "") {
    throw new ErrorDeValidacion(`Falta el campo ${campo}.`, campo);
  }
  const numero = Number(valor);
  if (!Number.isInteger(numero) || numero <= 0) {
    throw new ErrorDeValidacion(
      `El campo ${campo} debe ser un identificador valido.`,
      campo,
    );
  }
  return numero;
}
