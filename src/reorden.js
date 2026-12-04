/**
 * Alertas de reorden y rotacion de existencias.
 *
 * Dos preguntas responde este modulo: que hay que pedir y que tanto se mueve.
 *
 * - **Reorden.** Cada producto puede tener un punto de pedido. Cuando la
 *   existencia baja a ese punto o por debajo, hay alerta. El punto puede ser
 *   general para el producto o propio de un almacen; el del almacen manda
 *   cuando existe.
 * - **Rotacion.** Cuantas unidades salieron en un periodo contra la existencia
 *   promedio que hubo en ese mismo periodo. Una rotacion alta dice que el
 *   producto trabaja solo; una baja, que esta parado ocupando bodega.
 *
 * Nada de esto se guarda calculado: se deriva de `stock` y `movimiento` cada
 * vez que se consulta, para que no existan dos numeros que se desincronicen.
 */

import { ErrorDeValidacion, ErrorNoEncontrado } from "./errores.js";
import { redondear, DECIMALES_CANTIDAD } from "./numero.js";

/** Decimales del indice de rotacion: dos bastan para comparar productos. */
export const DECIMALES_ROTACION = 2;

/** Precision del promedio de existencias. */
const DECIMALES_PROMEDIO = 3;

/**
 * Fija el punto de pedido de un producto.
 *
 * Sin `almacenId` el punto es general y aplica a cualquier bodega que no tenga
 * uno propio. Con `almacenId` el punto vale solo para ese almacen. Volver a
 * llamar con los mismos datos actualiza el punto en vez de duplicarlo.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {{productoId: number|string, almacenId?: number|string|null,
 *          punto: number|string, cantidadReorden?: number|string|null}} datos
 * @returns {{productoId: number, almacenId: number|null, punto: number, cantidadReorden: number|null}}
 */
export function definirPuntoPedido(bd, datos) {
  const productoId = aIdentificador(datos?.productoId, "productoId");
  const almacenId =
    datos?.almacenId === null || datos?.almacenId === undefined || datos?.almacenId === ""
      ? null
      : aIdentificador(datos.almacenId, "almacenId");
  const punto = aNoNegativo(datos?.punto, "punto");
  const cantidadReorden =
    datos?.cantidadReorden === null ||
    datos?.cantidadReorden === undefined ||
    datos?.cantidadReorden === ""
      ? null
      : aNoNegativo(datos.cantidadReorden, "cantidadReorden");

  exigirProducto(bd, productoId);
  if (almacenId !== null) {
    exigirAlmacen(bd, almacenId);
  }

  bd.prepare(
    `INSERT INTO punto_pedido (producto_id, almacen_id, punto, cantidad_reorden, al_dia)
     VALUES (?, ?, ?, ?, datetime('now'))
     ON CONFLICT (producto_id, almacen_clave) DO UPDATE SET
       punto            = excluded.punto,
       cantidad_reorden = excluded.cantidad_reorden,
       al_dia           = excluded.al_dia`,
  ).run(productoId, almacenId, punto, cantidadReorden);

  return { productoId, almacenId, punto, cantidadReorden };
}

/**
 * Borra el punto de pedido de un producto en un alcance. Borrar uno que no
 * existe no es error: el resultado que se busca es el mismo.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {number|string} productoId
 * @param {number|string|null} [almacenId]
 * @returns {boolean} true si habia algo que borrar
 */
export function quitarPuntoPedido(bd, productoId, almacenId = null) {
  const id = aIdentificador(productoId, "productoId");
  const almacen =
    almacenId === null || almacenId === undefined || almacenId === ""
      ? null
      : aIdentificador(almacenId, "almacenId");
  const resultado = bd
    .prepare(
      `DELETE FROM punto_pedido
        WHERE producto_id = ? AND almacen_clave = COALESCE(?, 0)`,
    )
    .run(id, almacen);
  return resultado.changes > 0;
}

/**
 * Punto de pedido vigente para un producto, mirando primero el del almacen y
 * despues el general. Devuelve null cuando no hay ninguno definido.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {number|string} productoId
 * @param {number|string|null} [almacenId]
 * @returns {number|null}
 */
export function puntoDePedido(bd, productoId, almacenId = null) {
  const id = aIdentificador(productoId, "productoId");
  const almacen =
    almacenId === null || almacenId === undefined || almacenId === ""
      ? null
      : aIdentificador(almacenId, "almacenId");

  const fila = bd
    .prepare(
      `SELECT punto
         FROM punto_pedido
        WHERE producto_id = ?
          AND almacen_clave IN (COALESCE(?, 0), 0)
        ORDER BY almacen_clave DESC
        LIMIT 1`,
    )
    .get(id, almacen);
  return fila ? fila.punto : null;
}

/**
 * Productos que llegaron a su punto de pedido o lo pasaron hacia abajo.
 *
 * Sin `almacenId` compara la existencia total del producto contra su punto
 * general. Con `almacenId` compara solo lo que hay en ese almacen contra su
 * punto propio, o contra el general si no tiene uno.
 *
 * La lista sale ordenada por faltante: lo primero es lo que mas urge pedir.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {{almacenId?: number|string|null}} [opciones]
 * @returns {object[]}
 */
export function alertasDeReorden(bd, opciones = {}) {
  const almacenId =
    opciones?.almacenId === null ||
    opciones?.almacenId === undefined ||
    opciones?.almacenId === ""
      ? null
      : aIdentificador(opciones.almacenId, "almacenId");

  if (almacenId !== null) {
    exigirAlmacen(bd, almacenId);
  }

  const filas =
    almacenId === null
      ? bd
          .prepare(
            `SELECT p.id       AS productoId,
                    p.sku      AS sku,
                    p.nombre   AS nombre,
                    pp.punto   AS punto,
                    pp.cantidad_reorden AS cantidadReorden,
                    COALESCE((
                      SELECT SUM(s.cantidad) FROM stock s WHERE s.producto_id = p.id
                    ), 0) AS existencia
               FROM producto p
               JOIN punto_pedido pp
                 ON pp.producto_id = p.id AND pp.almacen_clave = 0
              WHERE p.activo = 1`,
          )
          .all()
      : bd
          .prepare(
            `SELECT p.id       AS productoId,
                    p.sku      AS sku,
                    p.nombre   AS nombre,
                    pp.punto   AS punto,
                    pp.cantidad_reorden AS cantidadReorden,
                    COALESCE((
                      SELECT SUM(s.cantidad)
                        FROM stock s
                        JOIN ubicacion u ON u.id = s.ubicacion_id
                       WHERE s.producto_id = p.id AND u.almacen_id = ?
                    ), 0) AS existencia
               FROM producto p
               JOIN punto_pedido pp
                 ON pp.producto_id = p.id
                AND pp.almacen_clave = COALESCE((
                      SELECT pp2.almacen_clave
                        FROM punto_pedido pp2
                       WHERE pp2.producto_id = p.id AND pp2.almacen_id = ?
                    ), 0)
              WHERE p.activo = 1`,
          )
          .all(almacenId, almacenId);

  return filas
    .map((fila) => {
      const existencia = redondear(fila.existencia, DECIMALES_CANTIDAD);
      const punto = fila.punto;
      const faltante = redondear(punto - existencia, DECIMALES_CANTIDAD);
      return {
        productoId: fila.productoId,
        sku: fila.sku,
        nombre: fila.nombre,
        almacenId,
        existencia,
        punto,
        faltante,
        sugerido:
          fila.cantidadReorden === null
            ? Math.max(faltante, 0)
            : fila.cantidadReorden,
      };
    })
    .filter((alerta) => alerta.existencia <= alerta.punto)
    .sort((a, b) => b.faltante - a.faltante);
}

/**
 * Reporte de rotacion de un periodo.
 *
 * La rotacion es unidades despachadas divididas por la existencia promedio del
 * periodo. La existencia promedio es el saldo que hubo dia por dia sumado y
 * dividido por los dias del periodo, no el promedio entre el saldo inicial y el
 * final: con dos puntos, una entrada grande a mitad de mes pasaria por saldo
 * promedio sin haber estado nunca en bodega tanto tiempo.
 *
 * El saldo de cada dia se reconstruye sumando al saldo inicial el movimiento
 * neto de los dias anteriores. El saldo inicial sale de restar al saldo actual
 * el movimiento neto de todo el periodo, asi que todo se deriva de `stock` y
 * `movimiento` y no hace falta una tabla de historico.
 *
 * `diasCobertura` dice para cuantos dias alcanza lo que hay hoy al ritmo de
 * despacho del periodo, que es el dato con el que se decide un punto de pedido.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {{desde: string, hasta: string, almacenId?: number|string|null}} opciones
 * @returns {{desde: string, hasta: string, dias: number, partes: object[], total: object}}
 */
export function reporteRotacion(bd, opciones) {
  const desde = aFecha(opciones?.desde, "desde");
  const hasta = aFecha(opciones?.hasta, "hasta");
  if (desde > hasta) {
    throw new ErrorDeValidacion(
      "La fecha inicial no puede ser posterior a la final.",
      "desde",
    );
  }

  const almacenId =
    opciones?.almacenId === null ||
    opciones?.almacenId === undefined ||
    opciones?.almacenId === ""
      ? null
      : aIdentificador(opciones.almacenId, "almacenId");
  if (almacenId !== null) {
    exigirAlmacen(bd, almacenId);
  }

  const dias = diasEntre(desde, hasta);

  const productos = bd
    .prepare("SELECT id, sku, nombre FROM producto WHERE activo = 1 ORDER BY sku")
    .all();

  const partes = productos
    .map((producto) => {
      const neto = movimientoNeto(bd, producto.id, desde, hasta, almacenId);
      const salidas = unidadesDespachadas(bd, producto.id, desde, hasta, almacenId);
      const existenciaFinal = existenciaNeta(bd, producto.id, almacenId);
      const existenciaInicial = redondear(existenciaFinal - neto, DECIMALES_CANTIDAD);
      const promedio = saldoPromedio(
        bd,
        producto.id,
        desde,
        hasta,
        almacenId,
        existenciaInicial,
        dias,
      );
      const rotacion =
        promedio <= 0
          ? 0
          : redondear(salidas / promedio, DECIMALES_ROTACION);
      const porDia = dias === 0 ? 0 : salidas / dias;
      const diasCobertura =
        porDia <= 0
          ? null
          : redondear(Math.max(existenciaFinal, 0) / porDia, 1);

      return {
        productoId: producto.id,
        sku: producto.sku,
        nombre: producto.nombre,
        salidas,
        existenciaInicial,
        existenciaFinal,
        existenciaPromedio: promedio,
        rotacion,
        diasCobertura,
      };
    })
    .filter(
      (parte) =>
        parte.salidas > 0 ||
        parte.existenciaInicial !== 0 ||
        parte.existenciaFinal !== 0,
    );

  const total = {
    salidas: redondear(
      partes.reduce((suma, parte) => suma + parte.salidas, 0),
      DECIMALES_CANTIDAD,
    ),
    existenciaPromedio: redondear(
      partes.reduce((suma, parte) => suma + parte.existenciaPromedio, 0),
      DECIMALES_PROMEDIO,
    ),
  };
  total.rotacion =
    total.existenciaPromedio <= 0
      ? 0
      : redondear(total.salidas / total.existenciaPromedio, DECIMALES_ROTACION);

  return { desde, hasta, dias, partes, total };
}

/**
 * Movimiento neto de un producto en el periodo: entradas menos salidas mas el
 * ajuste con su signo. La transferencia suma y resta lo mismo, asi que no
 * aparece.
 *
 * @returns {number}
 */
function movimientoNeto(bd, productoId, desde, hasta, almacenId) {
  const fila = bd
    .prepare(
      `SELECT COALESCE(SUM(
                CASE m.tipo
                  WHEN 'entrada' THEN m.cantidad
                  WHEN 'salida'  THEN -m.cantidad
                  WHEN 'ajuste'  THEN CASE WHEN m.ubicacion_destino_id IS NOT NULL
                                           THEN m.cantidad ELSE -m.cantidad END
                  ELSE 0
                END), 0) AS neto
         FROM movimiento m
        WHERE m.producto_id = ?
          AND date(m.creado_en) >= ?
          AND date(m.creado_en) <= ?
          AND (  ? IS NULL
              OR EXISTS (SELECT 1 FROM ubicacion u
                          WHERE u.id = m.ubicacion_origen_id
                            AND u.almacen_id = ?)
              OR EXISTS (SELECT 1 FROM ubicacion u
                          WHERE u.id = m.ubicacion_destino_id
                            AND u.almacen_id = ?))`,
    )
    .get(productoId, desde, hasta, almacenId, almacenId, almacenId);
  return redondear(fila.neto, DECIMALES_CANTIDAD);
}

/**
 * Saldo promedio del periodo, dia por dia.
 *
 * Recorre cada fecha del periodo y suma el saldo de ese dia. El saldo del
 * primer dia es `saldoInicial`; los siguientes le suman el movimiento neto de
 * los dias anteriores.
 *
 * @returns {number}
 */
function saldoPromedio(bd, productoId, desde, hasta, almacenId, saldoInicial, dias) {
  const porDia = new Map(
    bd
      .prepare(
        `SELECT date(m.creado_en) AS dia,
                SUM(CASE m.tipo
                      WHEN 'entrada' THEN m.cantidad
                      WHEN 'salida'  THEN -m.cantidad
                      WHEN 'ajuste'  THEN CASE WHEN m.ubicacion_destino_id IS NOT NULL
                                               THEN m.cantidad ELSE -m.cantidad END
                      ELSE 0
                    END) AS delta
           FROM movimiento m
          WHERE m.producto_id = ?
            AND date(m.creado_en) BETWEEN ? AND ?
            AND (  ? IS NULL
                OR EXISTS (SELECT 1 FROM ubicacion u
                            WHERE u.id = m.ubicacion_origen_id
                              AND u.almacen_id = ?)
                OR EXISTS (SELECT 1 FROM ubicacion u
                            WHERE u.id = m.ubicacion_destino_id
                              AND u.almacen_id = ?))
          GROUP BY dia`,
      )
      .all(productoId, desde, hasta, almacenId, almacenId, almacenId)
      .map((fila) => [fila.dia, fila.delta]),
  );

  let saldo = saldoInicial;
  let suma = 0;
  const cursor = new Date(`${desde}T00:00:00Z`);
  for (let i = 0; i < dias; i += 1) {
    const dia = cursor.toISOString().slice(0, 10);
    saldo = redondear(saldo + (porDia.get(dia) ?? 0), DECIMALES_CANTIDAD);
    suma += saldo;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dias === 0 ? 0 : redondear(suma / dias, DECIMALES_PROMEDIO);
}

/**
 * Unidades que salieron del inventario en el periodo: despachos y bajas por
 * ajuste. Una transferencia no cuenta, porque la mercancia sigue siendo de la
 * empresa.
 *
 * @returns {number}
 */
function unidadesDespachadas(bd, productoId, desde, hasta, almacenId) {
  const fila = bd
    .prepare(
      `SELECT COALESCE(SUM(
                CASE m.tipo
                  WHEN 'salida' THEN m.cantidad
                  WHEN 'ajuste' THEN CASE WHEN m.ubicacion_destino_id IS NULL
                                          THEN m.cantidad ELSE 0 END
                  ELSE 0
                END), 0) AS salidas
         FROM movimiento m
        WHERE m.producto_id = ?
          AND date(m.creado_en) >= ?
          AND date(m.creado_en) <= ?
          AND (  ? IS NULL
              OR EXISTS (SELECT 1 FROM ubicacion u
                          WHERE u.id = m.ubicacion_origen_id
                            AND u.almacen_id = ?)
              OR EXISTS (SELECT 1 FROM ubicacion u
                          WHERE u.id = m.ubicacion_destino_id
                            AND u.almacen_id = ?))`,
    )
    .get(productoId, desde, hasta, almacenId, almacenId, almacenId);
  return redondear(fila.salidas, DECIMALES_CANTIDAD);
}

/**
 * Existencia actual del producto, en todo el inventario o en un solo almacen.
 *
 * @returns {number}
 */
function existenciaNeta(bd, productoId, almacenId) {
  const fila =
    almacenId === null
      ? bd
          .prepare(
            "SELECT COALESCE(SUM(cantidad), 0) AS total FROM stock WHERE producto_id = ?",
          )
          .get(productoId)
      : bd
          .prepare(
            `SELECT COALESCE(SUM(s.cantidad), 0) AS total
               FROM stock s
               JOIN ubicacion u ON u.id = s.ubicacion_id
              WHERE s.producto_id = ? AND u.almacen_id = ?`,
          )
          .get(productoId, almacenId);
  return redondear(fila.total, DECIMALES_CANTIDAD);
}

/** Dias calendario entre dos fechas, contando el primero y el ultimo. */
function diasEntre(desde, hasta) {
  const inicio = Date.parse(`${desde}T00:00:00Z`);
  const fin = Date.parse(`${hasta}T00:00:00Z`);
  return Math.round((fin - inicio) / 86400000) + 1;
}

/**
 * Identificador entero positivo.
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
 * Numero finito mayor o igual a cero.
 * @param {unknown} valor
 * @param {string} campo
 * @returns {number}
 */
function aNoNegativo(valor, campo) {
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
    throw new ErrorDeValidacion(`El campo ${campo} no puede ser negativo.`, campo);
  }
  return redondear(numero, DECIMALES_CANTIDAD);
}

/**
 * Fecha en formato ISO corto (AAAA-MM-DD). Se devuelve tal cual para poder
 * compararla como texto contra `creado_en`, que SQLite guarda en UTC.
 *
 * @param {unknown} valor
 * @param {string} campo
 * @returns {string}
 */
function aFecha(valor, campo) {
  if (typeof valor !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(valor.trim())) {
    throw new ErrorDeValidacion(
      `El campo ${campo} debe ser una fecha AAAA-MM-DD.`,
      campo,
    );
  }
  const fecha = valor.trim();
  if (Number.isNaN(Date.parse(`${fecha}T00:00:00Z`))) {
    throw new ErrorDeValidacion(`El campo ${campo} no es una fecha valida.`, campo);
  }
  return fecha;
}

/** @param {import("node:sqlite").DatabaseSync} bd */
function exigirProducto(bd, id) {
  const fila = bd.prepare("SELECT id FROM producto WHERE id = ?").get(id);
  if (!fila) {
    throw new ErrorNoEncontrado("producto", id);
  }
  return fila;
}

/** @param {import("node:sqlite").DatabaseSync} bd */
function exigirAlmacen(bd, id) {
  const fila = bd.prepare("SELECT id FROM almacen WHERE id = ?").get(id);
  if (!fila) {
    throw new ErrorNoEncontrado("almacen", id);
  }
  return fila;
}
