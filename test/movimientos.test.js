/**
 * Pruebas de los movimientos de existencias.
 *
 * Cada prueba abre su propia base en memoria: no comparten estado y se pueden
 * correr en cualquier orden.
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
  totalDeProducto,
  existenciasDeProducto,
} from "../src/movimientos.js";
import { ErrorDeNegocio, ErrorDeValidacion, ErrorNoEncontrado } from "../src/errores.js";

/**
 * Base de prueba con un almacen, dos ubicaciones y dos productos.
 */
function prepararBase() {
  const base = abrirBase(":memory:");
  const { bd } = base;

  const almacen = bd
    .prepare("INSERT INTO almacen (codigo, nombre) VALUES (?, ?)")
    .run("ALM-01", "Almacen principal");

  for (const [codigo, nombre] of [
    ["A-01", "Estante A"],
    ["B-01", "Estante B"],
  ]) {
    bd.prepare(
      "INSERT INTO ubicacion (almacen_id, codigo, nombre) VALUES (?, ?, ?)",
    ).run(Number(almacen.lastInsertRowid), codigo, nombre);
  }

  for (const [sku, nombre] of [
    ["TOR-001", "Tornillo 1/4"],
    ["CLA-002", "Clavo 2 pulgadas"],
  ]) {
    bd.prepare("INSERT INTO producto (sku, nombre) VALUES (?, ?)").run(
      sku,
      nombre,
    );
  }

  return {
    bd,
    cerrar: base.cerrar,
    productoId: 1,
    otroProductoId: 2,
    ubicacionA: 1,
    ubicacionB: 2,
  };
}

test("una entrada deja existencias en la ubicacion destino", () => {
  const { bd, cerrar, productoId, ubicacionA } = prepararBase();
  try {
    const resultado = registrarEntrada(bd, {
      productoId,
      ubicacionId: ubicacionA,
      cantidad: 10,
    });

    assert.equal(resultado.movimiento.tipo, "entrada");
    assert.equal(resultado.movimiento.ubicacionDestinoId, ubicacionA);
    assert.equal(resultado.movimiento.ubicacionOrigenId, null);
    assert.equal(resultado.movimiento.cantidad, 10);
    assert.equal(resultado.stock[0].cantidad, 10);
    assert.equal(stockEn(bd, productoId, ubicacionA), 10);
  } finally {
    cerrar();
  }
});

test("dos entradas suman sobre el saldo que ya habia", () => {
  const { bd, cerrar, productoId, ubicacionA } = prepararBase();
  try {
    registrarEntrada(bd, { productoId, ubicacionId: ubicacionA, cantidad: 5 });
    registrarEntrada(bd, { productoId, ubicacionId: ubicacionA, cantidad: 2.5 });

    assert.equal(stockEn(bd, productoId, ubicacionA), 7.5);
    // 0.1 + 0.2 no debe dejar cola binaria.
    registrarEntrada(bd, { productoId, ubicacionId: ubicacionA, cantidad: 0.1 });
    registrarEntrada(bd, { productoId, ubicacionId: ubicacionA, cantidad: 0.2 });
    assert.equal(stockEn(bd, productoId, ubicacionA), 7.8);
  } finally {
    cerrar();
  }
});

test("una salida descuenta del saldo", () => {
  const { bd, cerrar, productoId, ubicacionA } = prepararBase();
  try {
    registrarEntrada(bd, { productoId, ubicacionId: ubicacionA, cantidad: 20 });
    const resultado = registrarSalida(bd, {
      productoId,
      ubicacionId: ubicacionA,
      cantidad: 7,
    });

    assert.equal(resultado.movimiento.tipo, "salida");
    assert.equal(resultado.movimiento.ubicacionOrigenId, ubicacionA);
    assert.equal(resultado.stock[0].cantidad, 13);
  } finally {
    cerrar();
  }
});

test("una salida mayor al saldo se rechaza y no deja rastro", () => {
  const { bd, cerrar, productoId, ubicacionA } = prepararBase();
  try {
    registrarEntrada(bd, { productoId, ubicacionId: ubicacionA, cantidad: 3 });

    assert.throws(
      () => registrarSalida(bd, { productoId, ubicacionId: ubicacionA, cantidad: 4 }),
      (error) => {
        assert.ok(error instanceof ErrorDeNegocio);
        assert.equal(error.codigo, "existencias_insuficientes");
        assert.match(error.message, /No hay existencias suficientes de TOR-001/);
        assert.match(error.message, /hay 3 y se necesitan 4/);
        return true;
      },
    );

    assert.equal(stockEn(bd, productoId, ubicacionA), 3);
    const movimientos = bd
      .prepare("SELECT COUNT(*) AS total FROM movimiento")
      .get();
    assert.equal(movimientos.total, 1);
  } finally {
    cerrar();
  }
});

test("una transferencia mueve existencias de una ubicacion a otra", () => {
  const { bd, cerrar, productoId, ubicacionA, ubicacionB } = prepararBase();
  try {
    registrarEntrada(bd, { productoId, ubicacionId: ubicacionA, cantidad: 10 });

    const resultado = registrarTransferencia(bd, {
      productoId,
      ubicacionOrigenId: ubicacionA,
      ubicacionDestinoId: ubicacionB,
      cantidad: 4,
    });

    assert.equal(resultado.movimiento.tipo, "transferencia");
    assert.deepEqual(resultado.stock, [
      { ubicacionId: ubicacionA, cantidad: 6 },
      { ubicacionId: ubicacionB, cantidad: 4 },
    ]);
    assert.equal(totalDeProducto(bd, productoId), 10);
  } finally {
    cerrar();
  }
});

test("una transferencia al mismo lugar se rechaza", () => {
  const { bd, cerrar, productoId, ubicacionA } = prepararBase();
  try {
    registrarEntrada(bd, { productoId, ubicacionId: ubicacionA, cantidad: 5 });

    assert.throws(
      () =>
        registrarTransferencia(bd, {
          productoId,
          ubicacionOrigenId: ubicacionA,
          ubicacionDestinoId: ubicacionA,
          cantidad: 1,
        }),
      (error) => {
        assert.ok(error instanceof ErrorDeValidacion);
        assert.match(error.message, /deben ser distintas/);
        return true;
      },
    );
    assert.equal(stockEn(bd, productoId, ubicacionA), 5);
  } finally {
    cerrar();
  }
});

test("una transferencia sin saldo suficiente no descuenta nada", () => {
  const { bd, cerrar, productoId, ubicacionA, ubicacionB } = prepararBase();
  try {
    registrarEntrada(bd, { productoId, ubicacionId: ubicacionA, cantidad: 2 });

    assert.throws(
      () =>
        registrarTransferencia(bd, {
          productoId,
          ubicacionOrigenId: ubicacionA,
          ubicacionDestinoId: ubicacionB,
          cantidad: 5,
        }),
      ErrorDeNegocio,
    );

    assert.equal(stockEn(bd, productoId, ubicacionA), 2);
    assert.equal(stockEn(bd, productoId, ubicacionB), 0);
  } finally {
    cerrar();
  }
});

test("un ajuste por aumento sube el saldo", () => {
  const { bd, cerrar, productoId, ubicacionA } = prepararBase();
  try {
    registrarEntrada(bd, { productoId, ubicacionId: ubicacionA, cantidad: 5 });
    const resultado = registrarAjuste(bd, {
      productoId,
      ubicacionId: ubicacionA,
      cantidad: 1.5,
      sentido: "aumento",
    });

    assert.equal(resultado.movimiento.tipo, "ajuste");
    assert.equal(resultado.movimiento.ubicacionDestinoId, ubicacionA);
    assert.equal(resultado.movimiento.ubicacionOrigenId, null);
    assert.equal(stockEn(bd, productoId, ubicacionA), 6.5);
  } finally {
    cerrar();
  }
});

test("un ajuste por disminucion baja el saldo", () => {
  const { bd, cerrar, productoId, ubicacionA } = prepararBase();
  try {
    registrarEntrada(bd, { productoId, ubicacionId: ubicacionA, cantidad: 5 });
    const resultado = registrarAjuste(bd, {
      productoId,
      ubicacionId: ubicacionA,
      cantidad: 2,
      sentido: "disminucion",
    });

    assert.equal(resultado.movimiento.ubicacionOrigenId, ubicacionA);
    assert.equal(stockEn(bd, productoId, ubicacionA), 3);
  } finally {
    cerrar();
  }
});

test("un ajuste con sentido desconocido se rechaza", () => {
  const { bd, cerrar, productoId, ubicacionA } = prepararBase();
  try {
    assert.throws(
      () =>
        registrarAjuste(bd, {
          productoId,
          ubicacionId: ubicacionA,
          cantidad: 1,
          sentido: "otro",
        }),
      ErrorDeValidacion,
    );
  } finally {
    cerrar();
  }
});

test("no se puede mover un producto que no existe", () => {
  const { bd, cerrar, ubicacionA } = prepararBase();
  try {
    assert.throws(
      () => registrarEntrada(bd, { productoId: 99, ubicacionId: ubicacionA, cantidad: 1 }),
      ErrorNoEncontrado,
    );
  } finally {
    cerrar();
  }
});

test("no se puede mover a una ubicacion que no existe", () => {
  const { bd, cerrar, productoId } = prepararBase();
  try {
    assert.throws(
      () => registrarEntrada(bd, { productoId, ubicacionId: 99, cantidad: 1 }),
      ErrorNoEncontrado,
    );
  } finally {
    cerrar();
  }
});

test("una cantidad en cero o negativa se rechaza", () => {
  const { bd, cerrar, productoId, ubicacionA } = prepararBase();
  try {
    for (const cantidad of [0, -1]) {
      assert.throws(
        () => registrarEntrada(bd, { productoId, ubicacionId: ubicacionA, cantidad }),
        (error) => {
          assert.ok(error instanceof ErrorDeValidacion);
          assert.equal(error.campo, "cantidad");
          return true;
        },
      );
    }
    assert.equal(stockEn(bd, productoId, ubicacionA), 0);
  } finally {
    cerrar();
  }
});

test("acepta la cantidad como cadena, igual que llega por HTTP", () => {
  const { bd, cerrar, productoId, ubicacionA } = prepararBase();
  try {
    const resultado = registrarEntrada(bd, {
      productoId: String(productoId),
      ubicacionId: String(ubicacionA),
      cantidad: "3.250",
    });
    assert.equal(resultado.movimiento.cantidad, 3.25);
    assert.equal(stockEn(bd, productoId, ubicacionA), 3.25);
  } finally {
    cerrar();
  }
});

test("el stock de cada producto es independiente", () => {
  const { bd, cerrar, productoId, otroProductoId, ubicacionA } = prepararBase();
  try {
    registrarEntrada(bd, { productoId, ubicacionId: ubicacionA, cantidad: 8 });
    registrarEntrada(bd, { productoId: otroProductoId, ubicacionId: ubicacionA, cantidad: 3 });

    assert.equal(stockEn(bd, productoId, ubicacionA), 8);
    assert.equal(stockEn(bd, otroProductoId, ubicacionA), 3);
  } finally {
    cerrar();
  }
});

test("las existencias se listan por ubicacion", () => {
  const { bd, cerrar, productoId, ubicacionA, ubicacionB } = prepararBase();
  try {
    registrarEntrada(bd, { productoId, ubicacionId: ubicacionA, cantidad: 4 });
    registrarEntrada(bd, { productoId, ubicacionId: ubicacionB, cantidad: 6 });
    registrarSalida(bd, { productoId, ubicacionId: ubicacionA, cantidad: 4 });

    const filas = existenciasDeProducto(bd, productoId);
    assert.equal(filas.length, 2);
    assert.deepEqual(
      filas.map((fila) => [fila.codigoUbicacion, fila.cantidad]),
      [
        ["A-01", 0],
        ["B-01", 6],
      ],
    );
  } finally {
    cerrar();
  }
});

test("cada movimiento queda registrado con su tipo y fecha", () => {
  const { bd, cerrar, productoId, ubicacionA } = prepararBase();
  try {
    registrarEntrada(bd, { productoId, ubicacionId: ubicacionA, cantidad: 1 });
    registrarSalida(bd, { productoId, ubicacionId: ubicacionA, cantidad: 1 });
    registrarAjuste(bd, {
      productoId,
      ubicacionId: ubicacionA,
      cantidad: 1,
      sentido: "aumento",
    });

    const filas = bd
      .prepare("SELECT tipo, creado_en AS creadoEn FROM movimiento ORDER BY id")
      .all();
    assert.deepEqual(
      filas.map((fila) => fila.tipo),
      ["entrada", "salida", "ajuste"],
    );
    for (const fila of filas) {
      assert.ok(fila.creadoEn);
    }
  } finally {
    cerrar();
  }
});
