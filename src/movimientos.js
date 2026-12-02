/**
 * Movimientos de existencias.
 *
 * Cuatro operaciones mueven el kardex: entrada, salida, transferencia y ajuste.
 * Todas hacen lo mismo por dentro: validan los datos, escriben una fila en
 * `movimiento` y actualizan el stock de las ubicaciones que tocan. La fila y el
 * stock van en la misma transaccion, de modo que un error a mitad de camino no
 * deja el inventario descuadrado.
 *
 * El stock nunca se escribe con un delta suelto: se lee el saldo, se calcula el
 * nuevo con `redondear` y se guarda ese valor. Asi dos movimientos seguidos no
 * arrastran el error del punto flotante.
 */

import {
  ErrorDeNegocio,
  ErrorDeValidacion,
  ErrorNoEncontrado,
} from "./errores.js";
import { aCantidadPositiva, redondear, DECIMALES_CANTIDAD } from "./numero.js";

/** Tipos de movimiento que acepta la base. */
export const TIPOS_MOVIMIENTO = ["entrada", "salida", "transferencia", "ajuste"];

/** Sentidos que puede tomar un ajuste: suma o resta existencias. */
export const SENTIDOS_AJUSTE = ["aumento", "disminucion"];

/**
 * Registra la llegada de mercancia a una ubicacion.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {{productoId: number, ubicacionId: number, cantidad: number|string}} datos
 * @returns {{movimiento: object, stock: {ubicacionId: number, cantidad: number}[]}}
 */
export function registrarEntrada(bd, datos) {
  const productoId = aIdentificador(datos?.productoId, "productoId");
  const ubicacionId = aIdentificador(datos?.ubicacionId, "ubicacionId");
  const cantidad = aCantidadPositiva(datos?.cantidad, "cantidad");

  return enTransaccion(bd, () => {
    const producto = exigirProducto(bd, productoId);
    const ubicacion = exigirUbicacion(bd, ubicacionId);

    const movimiento = insertarMovimiento(bd, {
      tipo: "entrada",
      lote: datos?.lote,
      documento: datos?.documento,
      productoId,
      destinoId: ubicacionId,
      cantidad,
    });

    const nuevo = moverStock(bd, producto, ubicacion, cantidad);
    return {
      movimiento,
      stock: [{ ubicacionId, cantidad: nuevo }],
    };
  });
}

/**
 * Registra el despacho de mercancia desde una ubicacion.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {{productoId: number, ubicacionId: number, cantidad: number|string}} datos
 * @returns {{movimiento: object, stock: {ubicacionId: number, cantidad: number}[]}}
 */
export function registrarSalida(bd, datos) {
  const productoId = aIdentificador(datos?.productoId, "productoId");
  const ubicacionId = aIdentificador(datos?.ubicacionId, "ubicacionId");
  const cantidad = aCantidadPositiva(datos?.cantidad, "cantidad");

  return enTransaccion(bd, () => {
    const producto = exigirProducto(bd, productoId);
    const ubicacion = exigirUbicacion(bd, ubicacionId);

    const movimiento = insertarMovimiento(bd, {
      tipo: "salida",
      lote: datos?.lote,
      documento: datos?.documento,
      productoId,
      origenId: ubicacionId,
      cantidad,
    });

    const nuevo = moverStock(bd, producto, ubicacion, -cantidad);
    return {
      movimiento,
      stock: [{ ubicacionId, cantidad: nuevo }],
    };
  });
}

/**
 * Mueve existencias entre dos ubicaciones, que pueden ser del mismo almacen o
 * de almacenes distintos. El movimiento es uno solo: sale de un origen y llega
 * a un destino en el mismo instante.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {{productoId: number, ubicacionOrigenId: number, ubicacionDestinoId: number, cantidad: number|string}} datos
 * @returns {{movimiento: object, stock: {ubicacionId: number, cantidad: number}[]}}
 */
export function registrarTransferencia(bd, datos) {
  const productoId = aIdentificador(datos?.productoId, "productoId");
  const origenId = aIdentificador(datos?.ubicacionOrigenId, "ubicacionOrigenId");
  const destinoId = aIdentificador(datos?.ubicacionDestinoId, "ubicacionDestinoId");
  const cantidad = aCantidadPositiva(datos?.cantidad, "cantidad");

  if (origenId === destinoId) {
    throw new ErrorDeValidacion(
      "La ubicacion de origen y la de destino deben ser distintas.",
      "ubicacionDestinoId",
    );
  }

  return enTransaccion(bd, () => {
    const producto = exigirProducto(bd, productoId);
    const origen = exigirUbicacion(bd, origenId);
    const destino = exigirUbicacion(bd, destinoId);

    const movimiento = insertarMovimiento(bd, {
      tipo: "transferencia",
      lote: datos?.lote,
      documento: datos?.documento,
      productoId,
      origenId,
      destinoId,
      cantidad,
    });

    const restante = moverStock(bd, producto, origen, -cantidad);
    const sumado = moverStock(bd, producto, destino, cantidad);
    return {
      movimiento,
      stock: [
        { ubicacionId: origenId, cantidad: restante },
        { ubicacionId: destinoId, cantidad: sumado },
      ],
    };
  });
}

/**
 * Corrige el saldo de una ubicacion sin que haya llegado ni salido mercancia:
 * sobra o falta contra el conteo fisico. `sentido` decide para donde va.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {{productoId: number, ubicacionId: number, cantidad: number|string, sentido: "aumento"|"disminucion"}} datos
 * @returns {{movimiento: object, stock: {ubicacionId: number, cantidad: number}[]}}
 */
export function registrarAjuste(bd, datos) {
  const productoId = aIdentificador(datos?.productoId, "productoId");
  const ubicacionId = aIdentificador(datos?.ubicacionId, "ubicacionId");
  const cantidad = aCantidadPositiva(datos?.cantidad, "cantidad");
  const sentido = datos?.sentido;

  if (!SENTIDOS_AJUSTE.includes(sentido)) {
    throw new ErrorDeValidacion(
      `El sentido del ajuste debe ser "${SENTIDOS_AJUSTE[0]}" o "${SENTIDOS_AJUSTE[1]}".`,
      "sentido",
    );
  }

  const esAumento = sentido === "aumento";

  return enTransaccion(bd, () => {
    const producto = exigirProducto(bd, productoId);
    const ubicacion = exigirUbicacion(bd, ubicacionId);

    const movimiento = insertarMovimiento(bd, {
      tipo: "ajuste",
      lote: datos?.lote,
      documento: datos?.documento,
      productoId,
      origenId: esAumento ? null : ubicacionId,
      destinoId: esAumento ? ubicacionId : null,
      cantidad,
    });

    const nuevo = moverStock(
      bd,
      producto,
      ubicacion,
      esAumento ? cantidad : -cantidad,
    );
    return {
      movimiento,
      stock: [{ ubicacionId, cantidad: nuevo }],
    };
  });
}

/**
 * Saldo actual de un producto en una ubicacion. Si nunca se movio, es cero.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {number} productoId
 * @param {number} ubicacionId
 * @returns {number}
 */
export function stockEn(bd, productoId, ubicacionId) {
  const fila = bd
    .prepare(
      "SELECT cantidad FROM stock WHERE producto_id = ? AND ubicacion_id = ?",
    )
    .get(productoId, ubicacionId);
  return fila ? fila.cantidad : 0;
}

/**
 * Existencias de un producto, ubicacion por ubicacion, incluidas las que estan
 * en cero porque alguna vez tuvieron movimiento.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {number} productoId
 * @returns {{ubicacionId: number, almacenId: number, codigoUbicacion: string, cantidad: number}[]}
 */
export function existenciasDeProducto(bd, productoId) {
  const id = aIdentificador(productoId, "productoId");
  return bd
    .prepare(
      `SELECT s.ubicacion_id     AS ubicacionId,
              u.almacen_id       AS almacenId,
              u.codigo           AS codigoUbicacion,
              s.cantidad         AS cantidad
         FROM stock s
         JOIN ubicacion u ON u.id = s.ubicacion_id
        WHERE s.producto_id = ?
        ORDER BY u.almacen_id, u.codigo`,
    )
    .all(id);
}

/** Total de un producto sumando todas las ubicaciones. */
export function totalDeProducto(bd, productoId) {
  const id = aIdentificador(productoId, "productoId");
  const fila = bd
    .prepare(
      "SELECT COALESCE(SUM(cantidad), 0) AS total FROM stock WHERE producto_id = ?",
    )
    .get(id);
  return redondear(fila.total, DECIMALES_CANTIDAD);
}

/**
 * Ejecuta un trabajo dentro de una transaccion. Usa un savepoint en vez de
 * `BEGIN` para poder anidarse si quien llama ya abrio la suya; un savepoint
 * suelto abre transaccion por si mismo y `RELEASE` la cierra.
 *
 * @template T
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {() => T} trabajo
 * @returns {T}
 */
function enTransaccion(bd, trabajo) {
  const nombre = `mov_${siguienteSavepoint()}`;
  bd.exec(`SAVEPOINT ${nombre}`);
  try {
    const resultado = trabajo();
    bd.exec(`RELEASE ${nombre}`);
    return resultado;
  } catch (error) {
    bd.exec(`ROLLBACK TO ${nombre}`);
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
 * Suma o resta existencias y devuelve el saldo nuevo.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {{id: number, sku: string}} producto
 * @param {{id: number, codigo: string}} ubicacion
 * @param {number} delta
 * @returns {number}
 */
function moverStock(bd, producto, ubicacion, delta) {
  const actual = stockEn(bd, producto.id, ubicacion.id);
  const nuevo = redondear(actual + delta, DECIMALES_CANTIDAD);

  if (nuevo < 0) {
    throw new ErrorDeNegocio(
      `No hay existencias suficientes de ${producto.sku} en la ubicacion ` +
        `${ubicacion.codigo}: hay ${formatear(actual)} y se necesitan ` +
        `${formatear(Math.abs(delta))}.`,
      "existencias_insuficientes",
    );
  }

  bd.prepare(
    `INSERT INTO stock (producto_id, ubicacion_id, cantidad, actualizado_en)
     VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT (producto_id, ubicacion_id) DO UPDATE SET
       cantidad       = excluded.cantidad,
       actualizado_en = excluded.actualizado_en`,
  ).run(producto.id, ubicacion.id, nuevo);

  return nuevo;
}

/**
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {{tipo: string, productoId: number, origenId?: number|null, destinoId?: number|null, cantidad: number}} datos
 * @returns {object}
 */
function insertarMovimiento(bd, datos) {
  const resultado = bd
    .prepare(
      `INSERT INTO movimiento
         (tipo, producto_id, ubicacion_origen_id, ubicacion_destino_id, cantidad, lote, documento)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      datos.tipo,
      datos.productoId,
      datos.origenId ?? null,
      datos.destinoId ?? null,
      datos.cantidad,
      limpiarTraza(datos?.lote),
      limpiarTraza(datos?.documento),
    );

  return leerMovimiento(bd, Number(resultado.lastInsertRowid));
}

/**
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {number} id
 * @returns {object}
 */
function leerMovimiento(bd, id) {
  const fila = bd
    .prepare(
      `SELECT id,
              tipo,
              producto_id          AS productoId,
              ubicacion_origen_id  AS ubicacionOrigenId,
              ubicacion_destino_id AS ubicacionDestinoId,
              cantidad,
              creado_en            AS creadoEn,
              lote,
              documento
         FROM movimiento
        WHERE id = ?`,
    )
    .get(id);
  if (!fila) {
    throw new ErrorNoEncontrado("movimiento", id);
  }
  return fila;
}

/**
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {number} id
 * @returns {{id: number, sku: string, nombre: string}}
 */
function exigirProducto(bd, id) {
  const fila = bd
    .prepare("SELECT id, sku, nombre FROM producto WHERE id = ?")
    .get(id);
  if (!fila) {
    throw new ErrorNoEncontrado("producto", id);
  }
  return fila;
}

/**
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {number} id
 * @returns {{id: number, almacenId: number, codigo: string}}
 */
function exigirUbicacion(bd, id) {
  const fila = bd
    .prepare(
      `SELECT id, almacen_id AS almacenId, codigo FROM ubicacion WHERE id = ?`,
    )
    .get(id);
  if (!fila) {
    throw new ErrorNoEncontrado("ubicacion", id);
  }
  return fila;
}

/**
 * Identificador entero positivo. Acepta el numero o la cadena que llega por
 * HTTP, porque `"7"` y `7` son el mismo producto.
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

/**
 * Cantidad legible en un mensaje: sin los ceros que sobran al final.
 *
 * @param {number} valor
 * @returns {string}
 */
function formatear(valor) {
  return String(redondear(valor, DECIMALES_CANTIDAD));
}
/**
 * Limpia un dato de traza. Un lote o un documento vacio queda en nulo; uno
 * que pase de 64 caracteres es error del cliente, no del sistema.
 *
 * @param {unknown} valor
 * @returns {string|null}
 */
function limpiarTraza(valor) {
  if (valor === null || valor === undefined) return null;
  const texto = String(valor).trim();
  if (texto === "") return null;
  if (texto.length > 64) {
    throw new ErrorDeValidacion(
      "El lote o el documento no puede pasar de 64 caracteres.",
      "lote",
    );
  }
  return texto;
}

/**
 * Movimientos que se hicieron con un lote. Responde de donde salio una unidad
 * cuando el cliente reclama: el lote va en cada movimiento.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {string} lote
 * @returns {object[]}
 */
export function buscarPorLote(bd, lote) {
  const dato = limpiarTraza(lote);
  if (dato === null) {
    throw new ErrorDeValidacion(
      "Falta el lote que se quiere rastrear.",
      "lote",
    );
  }
  return consultaTraza(bd, "lote", dato);
}

/**
 * Movimientos despachados con un documento: factura, remesa o guia.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {string} documento
 * @returns {object[]}
 */
export function buscarPorDocumento(bd, documento) {
  const dato = limpiarTraza(documento);
  if (dato === null) {
    throw new ErrorDeValidacion(
      "Falta el documento que se quiere rastrear.",
      "documento",
    );
  }
  return consultaTraza(bd, "documento", dato);
}

/**
 * Movimientos que comparten un dato de traza, con el producto pegado.
 * El campo sale de una lista blanca, nunca del cliente.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {"lote"|"documento"} campo
 * @param {string} valor
 * @returns {object[]}
 */
function consultaTraza(bd, campo, valor) {
  const columnas = { lote: "lote", documento: "documento" };
  const columna = columnas[campo];
  if (!columna) {
    throw new ErrorDeValidacion("Dato de traza desconocido.", "campo");
  }
  const sql =
    "SELECT m.id AS id, m.tipo AS tipo, m.producto_id AS productoId, " +
    "m.ubicacion_origen_id AS origenId, m.ubicacion_destino_id AS destinoId, " +
    "m.cantidad AS cantidad, m.lote AS lote, m.documento AS documento, " +
    "m.creado_en AS creadoEn, p.sku AS sku, p.nombre AS producto " +
    "FROM movimiento m JOIN producto p ON p.id = m.producto_id " +
    "WHERE m." + columna + " = ? ORDER BY m.id";
  return bd.prepare(sql).all(valor);
}
