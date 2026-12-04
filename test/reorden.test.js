/**
 * Pruebas de las alertas de reorden y del reporte de rotacion.
 *
 * Cada prueba abre su base en memoria. Para la rotacion se mueven las fechas
 * de los movimientos a mano, porque lo que se prueba es el calculo del
 * periodo, no el reloj.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { abrirBase } from "../src/base.js";
import {
  registrarEntrada,
  registrarSalida,
  registrarTransferencia,
  registrarAjuste,
  stockEn,
} from "../src/movimientos.js";
import {
  definirPuntoPedido,
  quitarPuntoPedido,
  puntoDePedido,
  alertasDeReorden,
  reporteRotacion,
} from "../src/reorden.js";
import { ErrorDeValidacion, ErrorNoEncontrado } from "../src/errores.js";

/**
 * Base con dos almacenes, tres estantes y tres productos.
 * Estantes: 1 y 2 en el almacen 1; 3 en el almacen 2.
 */
function prepararBase() {
  const base = abrirBase(":memory:");
  const { bd } = base;

  bd.prepare("INSERT INTO almacen (codigo, nombre) VALUES (?, ?)").run("ALM-1", "Centro");
  bd.prepare("INSERT INTO almacen (codigo, nombre) VALUES (?, ?)").run("ALM-2", "Norte");

  for (const [almacenId, codigo] of [
    [1, "A-01"],
    [1, "A-02"],
    [2, "B-01"],
  ]) {
    bd.prepare("INSERT INTO ubicacion (almacen_id, codigo) VALUES (?, ?)").run(
      almacenId,
      codigo,
    );
  }

  for (const [sku, nombre] of [
    ["TOR-1", "Tornillo"],
    ["CLA-1", "Clavo"],
    ["TUE-1", "Tuerca"],
  ]) {
    bd.prepare("INSERT INTO producto (sku, nombre) VALUES (?, ?)").run(sku, nombre);
  }

  return { bd, cerrar: base.cerrar };
}

/** Mueve la fecha de un movimiento, para situarlo en el periodo de prueba. */
function fechar(bd, movimientoId, fecha) {
  bd.prepare("UPDATE movimiento SET creado_en = ? || ' 12:00:00' WHERE id = ?").run(
    fecha,
    movimientoId,
  );
}

test("sin punto de pedido no hay alerta", () => {
  const { bd, cerrar } = prepararBase();
  try {
    registrarEntrada(bd, { productoId: 1, ubicacionId: 1, cantidad: 1 });
    assert.deepEqual(alertasDeReorden(bd), []);
  } finally {
    cerrar();
  }
});

test("el punto general alerta con la existencia total del producto", () => {
  const { bd, cerrar } = prepararBase();
  try {
    definirPuntoPedido(bd, { productoId: 1, punto: 10, cantidadReorden: 25 });
    registrarEntrada(bd, { productoId: 1, ubicacionId: 1, cantidad: 4 });
    registrarEntrada(bd, { productoId: 1, ubicacionId: 2, cantidad: 6 });

    const alertas = alertasDeReorden(bd);

    assert.equal(alertas.length, 1);
    assert.equal(alertas[0].sku, "TOR-1");
    assert.equal(alertas[0].existencia, 10);
    assert.equal(alertas[0].punto, 10);
    assert.equal(alertas[0].faltante, 0);
    assert.equal(alertas[0].sugerido, 25);
  } finally {
    cerrar();
  }
});

test("por encima del punto de pedido no hay alerta", () => {
  const { bd, cerrar } = prepararBase();
  try {
    definirPuntoPedido(bd, { productoId: 1, punto: 10 });
    registrarEntrada(bd, { productoId: 1, ubicacionId: 1, cantidad: 11 });

    assert.deepEqual(alertasDeReorden(bd), []);
  } finally {
    cerrar();
  }
});

test("el faltante es lo que falta para llegar al punto", () => {
  const { bd, cerrar } = prepararBase();
  try {
    definirPuntoPedido(bd, { productoId: 1, punto: 10 });
    registrarEntrada(bd, { productoId: 1, ubicacionId: 1, cantidad: 3 });

    const [alerta] = alertasDeReorden(bd);

    assert.equal(alerta.faltante, 7);
    assert.equal(alerta.sugerido, 7);
  } finally {
    cerrar();
  }
});

test("las alertas salen primero por el mayor faltante", () => {
  const { bd, cerrar } = prepararBase();
  try {
    definirPuntoPedido(bd, { productoId: 1, punto: 10 });
    definirPuntoPedido(bd, { productoId: 2, punto: 50 });
    registrarEntrada(bd, { productoId: 1, ubicacionId: 1, cantidad: 8 });
    registrarEntrada(bd, { productoId: 2, ubicacionId: 1, cantidad: 1 });

    const alertas = alertasDeReorden(bd);

    assert.deepEqual(
      alertas.map((alerta) => alerta.sku),
      ["CLA-1", "TOR-1"],
    );
  } finally {
    cerrar();
  }
});

test("el punto del almacen manda sobre el general", () => {
  const { bd, cerrar } = prepararBase();
  try {
    definirPuntoPedido(bd, { productoId: 1, punto: 100 });
    definirPuntoPedido(bd, { productoId: 1, almacenId: 2, punto: 2 });
    registrarEntrada(bd, { productoId: 1, ubicacionId: 3, cantidad: 3 });

    assert.equal(puntoDePedido(bd, 1, 2), 2);
    assert.equal(puntoDePedido(bd, 1, 1), 100);
    assert.deepEqual(alertasDeReorden(bd, { almacenId: 2 }), []);
  } finally {
    cerrar();
  }
});

test("la alerta por almacen solo mira las existencias de ese almacen", () => {
  const { bd, cerrar } = prepararBase();
  try {
    definirPuntoPedido(bd, { productoId: 1, punto: 5 });
    registrarEntrada(bd, { productoId: 1, ubicacionId: 1, cantidad: 20 });
    registrarEntrada(bd, { productoId: 1, ubicacionId: 3, cantidad: 1 });

    const alertas = alertasDeReorden(bd, { almacenId: 2 });

    assert.equal(alertas.length, 1);
    assert.equal(alertas[0].existencia, 1);
    assert.equal(alertas[0].faltante, 4);
    assert.equal(alertas[0].almacenId, 2);
  } finally {
    cerrar();
  }
});

test("volver a definir el punto lo actualiza en vez de duplicarlo", () => {
  const { bd, cerrar } = prepararBase();
  try {
    definirPuntoPedido(bd, { productoId: 1, punto: 5 });
    definirPuntoPedido(bd, { productoId: 1, punto: 12 });

    const filas = bd.prepare("SELECT COUNT(*) AS total FROM punto_pedido").get();

    assert.equal(filas.total, 1);
    assert.equal(puntoDePedido(bd, 1), 12);
  } finally {
    cerrar();
  }
});

test("el punto general y el del almacen conviven para el mismo producto", () => {
  const { bd, cerrar } = prepararBase();
  try {
    definirPuntoPedido(bd, { productoId: 1, punto: 5 });
    definirPuntoPedido(bd, { productoId: 1, almacenId: 1, punto: 8 });

    const filas = bd.prepare("SELECT COUNT(*) AS total FROM punto_pedido").get();

    assert.equal(filas.total, 2);
    assert.equal(puntoDePedido(bd, 1), 5);
    assert.equal(puntoDePedido(bd, 1, 1), 8);
  } finally {
    cerrar();
  }
});

test("quitar el punto deja de alertar y dice si habia algo", () => {
  const { bd, cerrar } = prepararBase();
  try {
    definirPuntoPedido(bd, { productoId: 1, punto: 5 });

    assert.equal(quitarPuntoPedido(bd, 1), true);
    assert.equal(quitarPuntoPedido(bd, 1), false);
    assert.deepEqual(alertasDeReorden(bd), []);
  } finally {
    cerrar();
  }
});

test("un punto de pedido de un producto que no existe se rechaza", () => {
  const { bd, cerrar } = prepararBase();
  try {
    assert.throws(
      () => definirPuntoPedido(bd, { productoId: 99, punto: 5 }),
      ErrorNoEncontrado,
    );
  } finally {
    cerrar();
  }
});

test("un punto de pedido negativo se rechaza sin guardar nada", () => {
  const { bd, cerrar } = prepararBase();
  try {
    assert.throws(
      () => definirPuntoPedido(bd, { productoId: 1, punto: -1 }),
      ErrorDeValidacion,
    );
    const filas = bd.prepare("SELECT COUNT(*) AS total FROM punto_pedido").get();
    assert.equal(filas.total, 0);
  } finally {
    cerrar();
  }
});

test("un punto de pedido para un almacen que no existe se rechaza", () => {
  const { bd, cerrar } = prepararBase();
  try {
    assert.throws(
      () => definirPuntoPedido(bd, { productoId: 1, almacenId: 99, punto: 5 }),
      ErrorNoEncontrado,
    );
  } finally {
    cerrar();
  }
});

test("el stock no se toca al definir un punto de pedido", () => {
  const { bd, cerrar } = prepararBase();
  try {
    registrarEntrada(bd, { productoId: 1, ubicacionId: 1, cantidad: 7 });
    definirPuntoPedido(bd, { productoId: 1, punto: 20 });

    assert.equal(stockEn(bd, 1, 1), 7);
  } finally {
    cerrar();
  }
});

test("la rotacion es las salidas sobre el saldo promedio dia por dia", () => {
  const { bd, cerrar } = prepararBase();
  try {
    // Entran 100 el 1 de marzo y salen 60 el 15. Quedan 40.
    // El saldo esta en 100 los primeros 14 dias y en 40 los otros 17:
    // (1400 + 680) / 31 = 67.097. Rotacion: 60 / 67.097 = 0.89.
    const entrada = registrarEntrada(bd, {
      productoId: 1,
      ubicacionId: 1,
      cantidad: 100,
    });
    fechar(bd, entrada.movimiento.id, "2026-03-01");

    const salida = registrarSalida(bd, {
      productoId: 1,
      ubicacionId: 1,
      cantidad: 60,
    });
    fechar(bd, salida.movimiento.id, "2026-03-15");

    const reporte = reporteRotacion(bd, { desde: "2026-03-01", hasta: "2026-03-31" });
    const parte = reporte.partes.find((fila) => fila.productoId === 1);

    assert.equal(parte.salidas, 60);
    assert.equal(parte.existenciaInicial, 0);
    assert.equal(parte.existenciaFinal, 40);
    assert.equal(parte.existenciaPromedio, 67.097);
    assert.equal(parte.rotacion, 0.89);
    assert.equal(reporte.dias, 31);
  } finally {
    cerrar();
  }
});

test("una transferencia no cuenta como salida en la rotacion", () => {
  const { bd, cerrar } = prepararBase();
  try {
    const entrada = registrarEntrada(bd, {
      productoId: 1,
      ubicacionId: 1,
      cantidad: 20,
    });
    fechar(bd, entrada.movimiento.id, "2026-04-01");
    const traspaso = registrarTransferencia(bd, {
      productoId: 1,
      ubicacionOrigenId: 1,
      ubicacionDestinoId: 3,
      cantidad: 5,
    });
    fechar(bd, traspaso.movimiento.id, "2026-04-10");

    const reporte = reporteRotacion(bd, { desde: "2026-04-01", hasta: "2026-04-30" });
    const parte = reporte.partes.find((fila) => fila.productoId === 1);

    assert.equal(parte.salidas, 0);
    assert.equal(parte.existenciaFinal, 20);
    assert.equal(parte.rotacion, 0);
  } finally {
    cerrar();
  }
});

test("un ajuste por disminucion cuenta como salida", () => {
  const { bd, cerrar } = prepararBase();
  try {
    const entrada = registrarEntrada(bd, {
      productoId: 1,
      ubicacionId: 1,
      cantidad: 10,
    });
    fechar(bd, entrada.movimiento.id, "2026-05-01");
    const baja = registrarAjuste(bd, {
      productoId: 1,
      ubicacionId: 1,
      cantidad: 2,
      sentido: "disminucion",
    });
    fechar(bd, baja.movimiento.id, "2026-05-05");

    const reporte = reporteRotacion(bd, { desde: "2026-05-01", hasta: "2026-05-31" });
    const parte = reporte.partes.find((fila) => fila.productoId === 1);

    assert.equal(parte.salidas, 2);
    assert.equal(parte.existenciaFinal, 8);
  } finally {
    cerrar();
  }
});

test("los dias de cobertura salen de la salida diaria del periodo", () => {
  const { bd, cerrar } = prepararBase();
  try {
    const entrada = registrarEntrada(bd, {
      productoId: 1,
      ubicacionId: 1,
      cantidad: 31,
    });
    fechar(bd, entrada.movimiento.id, "2026-06-01");
    const salida = registrarSalida(bd, {
      productoId: 1,
      ubicacionId: 1,
      cantidad: 1,
    });
    fechar(bd, salida.movimiento.id, "2026-06-30");

    const reporte = reporteRotacion(bd, { desde: "2026-06-01", hasta: "2026-06-30" });
    const parte = reporte.partes.find((fila) => fila.productoId === 1);

    // Salió una unidad en 30 días: 0.0333 por día. Quedan 30, así que
    // alcanzan para 900 días al mismo ritmo.
    assert.equal(parte.diasCobertura, 900);
  } finally {
    cerrar();
  }
});

test("un producto sin salidas queda con dias de cobertura nulo", () => {
  const { bd, cerrar } = prepararBase();
  try {
    const entrada = registrarEntrada(bd, {
      productoId: 1,
      ubicacionId: 1,
      cantidad: 5,
    });
    fechar(bd, entrada.movimiento.id, "2026-07-01");

    const reporte = reporteRotacion(bd, { desde: "2026-07-01", hasta: "2026-07-31" });
    const parte = reporte.partes.find((fila) => fila.productoId === 1);

    assert.equal(parte.salidas, 0);
    assert.equal(parte.diasCobertura, null);
  } finally {
    cerrar();
  }
});

test("la rotacion por almacen solo cuenta lo que paso en ese almacen", () => {
  const { bd, cerrar } = prepararBase();
  try {
    const entrada = registrarEntrada(bd, {
      productoId: 1,
      ubicacionId: 3,
      cantidad: 10,
    });
    fechar(bd, entrada.movimiento.id, "2026-08-01");
    const salida = registrarSalida(bd, {
      productoId: 1,
      ubicacionId: 3,
      cantidad: 4,
    });
    fechar(bd, salida.movimiento.id, "2026-08-02");

    const norte = reporteRotacion(bd, {
      desde: "2026-08-01",
      hasta: "2026-08-31",
      almacenId: 2,
    });
    const centro = reporteRotacion(bd, {
      desde: "2026-08-01",
      hasta: "2026-08-31",
      almacenId: 1,
    });

    const parteNorte = norte.partes.find((fila) => fila.productoId === 1);
    assert.equal(parteNorte.salidas, 4);
    assert.equal(parteNorte.existenciaFinal, 6);
    assert.deepEqual(centro.partes, []);
  } finally {
    cerrar();
  }
});

test("el total del reporte suma las partes", () => {
  const { bd, cerrar } = prepararBase();
  try {
    const entrada = registrarEntrada(bd, {
      productoId: 1,
      ubicacionId: 1,
      cantidad: 10,
    });
    fechar(bd, entrada.movimiento.id, "2026-09-01");
    const segunda = registrarEntrada(bd, {
      productoId: 2,
      ubicacionId: 1,
      cantidad: 10,
    });
    fechar(bd, segunda.movimiento.id, "2026-09-01");
    const salida = registrarSalida(bd, {
      productoId: 1,
      ubicacionId: 1,
      cantidad: 5,
    });
    fechar(bd, salida.movimiento.id, "2026-09-02");

    const reporte = reporteRotacion(bd, { desde: "2026-09-01", hasta: "2026-09-30" });

    assert.equal(reporte.total.salidas, 5);
    // El clavo no se mueve: 10 todos los dias. El tornillo baja de 10 a 5 el
    // dia 2: (10 * 1 + 5 * 29) / 30 = 5.167. Juntos: 15.167.
    assert.equal(reporte.total.existenciaPromedio, 15.167);
  } finally {
    cerrar();
  }
});

test("las fechas del reporte son obligatorias y van antes del despues", () => {
  const { bd, cerrar } = prepararBase();
  try {
    assert.throws(
      () => reporteRotacion(bd, { hasta: "2026-01-31" }),
      ErrorDeValidacion,
    );
    assert.throws(
      () => reporteRotacion(bd, { desde: "2026-01-31" }),
      ErrorDeValidacion,
    );
    assert.throws(
      () => reporteRotacion(bd, { desde: "2026-02-01", hasta: "2026-01-01" }),
      /posterior/,
    );
    assert.throws(
      () => reporteRotacion(bd, { desde: "ayer", hasta: "hoy" }),
      /AAAA-MM-DD/,
    );
  } finally {
    cerrar();
  }
});

test("un almacen inexistente en el reporte se rechaza", () => {
  const { bd, cerrar } = prepararBase();
  try {
    assert.throws(
      () =>
        reporteRotacion(bd, {
          desde: "2026-01-01",
          hasta: "2026-01-31",
          almacenId: 99,
        }),
      ErrorNoEncontrado,
    );
  } finally {
    cerrar();
  }
});
