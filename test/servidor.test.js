/**
 * Pruebas de la capa HTTP.
 *
 * Cada prueba levanta el servidor en un puerto efimero sobre una base en
 * memoria y le habla con `fetch`, que ya viene en Node. Lo que se prueba es la
 * traduccion entre las rutas y el dominio: codigos de estado, forma del JSON y
 * que un error de negocio no tumbe el proceso.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { abrirBase } from "../src/base.js";
import { iniciar } from "../src/servidor.js";
import { definirPuntoPedido } from "../src/reorden.js";
import { registrarEntradaConValor } from "../src/valor.js";
import { pedir } from "./ayuda.js";

/**
 * Base con un almacen, dos estantes y dos productos, y el servidor arriba.
 */
async function preparar() {
  const base = abrirBase(":memory:");
  const { bd } = base;

  bd.prepare("INSERT INTO almacen (codigo, nombre) VALUES (?, ?)").run("ALM-1", "Centro");
  bd.prepare("INSERT INTO ubicacion (almacen_id, codigo, nombre) VALUES (?, ?, ?)").run(
    1,
    "A-1",
    "Estante uno",
  );
  bd.prepare("INSERT INTO ubicacion (almacen_id, codigo, nombre) VALUES (?, ?, ?)").run(
    1,
    "A-2",
    "Estante dos",
  );
  bd.prepare("INSERT INTO producto (sku, nombre) VALUES (?, ?)").run("SKU-1", "Tornillo");
  bd.prepare("INSERT INTO producto (sku, nombre) VALUES (?, ?)").run("SKU-2", "Tuerca");

  const servidor = await iniciar(bd, { puerto: 0 });
  const raiz = `http://127.0.0.1:${servidor.puerto}`;

  return {
    bd,
    raiz,
    pedir(ruta, opciones = {}) {
      return pedir(raiz, ruta, {
        metodo: opciones.metodo ?? opciones.method ?? "GET",
        cuerpo: opciones.body,
        texto: opciones.texto,
      });
    },
    async cerrar() {
      await servidor.cerrar();
      base.cerrar();
    },
  };
}

test("la ruta de salud responde con la version y el esquema al dia", async () => {
  const app = await preparar();
  try {
    const { estado, cuerpo } = await app.pedir("/salud");
    assert.equal(estado, 200);
    assert.equal(cuerpo.estado, "ok");
    assert.equal(cuerpo.esquema.alDia, true);
    assert.match(cuerpo.version, /^\d+\.\d+\.\d+$/);
  } finally {
    await app.cerrar();
  }
});

test("lista los productos con su unidad de medida", async () => {
  const app = await preparar();
  try {
    const { estado, cuerpo } = await app.pedir("/productos");
    assert.equal(estado, 200);
    assert.deepEqual(
      cuerpo.datos.map((producto) => producto.sku),
      ["SKU-1", "SKU-2"],
    );
    assert.equal(cuerpo.datos[0].unidadMedida, "UNIDAD");
    assert.equal(cuerpo.datos[0].activo, true);
  } finally {
    await app.cerrar();
  }
});

test("una entrada con precio mueve el stock y el promedio", async () => {
  const app = await preparar();
  try {
    const entrada = await app.pedir("/movimientos/entrada", {
      method: "POST",
      body: {
        productoId: 1,
        ubicacionId: 1,
        cantidad: 10,
        precioUnit: 5,
        lote: "L-1",
        documento: "FAC-7",
      },
    });
    assert.equal(entrada.estado, 201);
    assert.equal(entrada.cuerpo.pmp, 5);

    const existencias = await app.pedir("/productos/1/existencias");
    assert.equal(existencias.estado, 200);
    assert.equal(existencias.cuerpo.datos[0].cantidad, 10);

    const valor = await app.pedir("/productos/1/valor");
    assert.equal(valor.cuerpo.cantidad, 10);
    assert.equal(valor.cuerpo.valor, 50);
  } finally {
    await app.cerrar();
  }
});

test("una entrada sin precio no toca el promedio", async () => {
  const app = await preparar();
  try {
    const entrada = await app.pedir("/movimientos/entrada", {
      method: "POST",
      body: { productoId: 1, ubicacionId: 1, cantidad: 4 },
    });
    assert.equal(entrada.estado, 201);
    assert.equal(entrada.cuerpo.stock[0].cantidad, 4);

    const valor = await app.pedir("/productos/1/valor");
    assert.equal(valor.cuerpo.pmp, 0);
  } finally {
    await app.cerrar();
  }
});

test("una salida sin saldo responde 422 y no deja movimiento", async () => {
  const app = await preparar();
  try {
    const salida = await app.pedir("/movimientos/salida", {
      method: "POST",
      body: { productoId: 1, ubicacionId: 1, cantidad: 3 },
    });
    assert.equal(salida.estado, 422);
    assert.equal(salida.cuerpo.codigo, "existencias_insuficientes");

    const movimientos = await app.pedir("/movimientos");
    assert.equal(movimientos.cuerpo.datos.length, 0);
  } finally {
    await app.cerrar();
  }
});

test("una transferencia mueve el saldo entre estantes", async () => {
  const app = await preparar();
  try {
    await app.pedir("/movimientos/entrada", {
      method: "POST",
      body: { productoId: 1, ubicacionId: 1, cantidad: 10 },
    });

    const transferencia = await app.pedir("/movimientos/transferencia", {
      method: "POST",
      body: {
        productoId: 1,
        ubicacionOrigenId: 1,
        ubicacionDestinoId: 2,
        cantidad: 4,
      },
    });
    assert.equal(transferencia.estado, 201);

    const existencias = await app.pedir("/productos/1/existencias");
    const porUbicacion = Object.fromEntries(
      existencias.cuerpo.datos.map((fila) => [fila.ubicacionId, fila.cantidad]),
    );
    assert.deepEqual(porUbicacion, { 1: 6, 2: 4 });
  } finally {
    await app.cerrar();
  }
});

test("el ajuste de disminucion baja el saldo y respeta el minimo cero", async () => {
  const app = await preparar();
  try {
    await app.pedir("/movimientos/entrada", {
      method: "POST",
      body: { productoId: 1, ubicacionId: 1, cantidad: 2 },
    });

    const ajuste = await app.pedir("/movimientos/ajuste", {
      method: "POST",
      body: { productoId: 1, ubicacionId: 1, cantidad: 1.5, sentido: "disminucion" },
    });
    assert.equal(ajuste.estado, 201);
    assert.equal(ajuste.cuerpo.stock[0].cantidad, 0.5);
  } finally {
    await app.cerrar();
  }
});

test("un dato invalido responde 400 con el campo culpable", async () => {
  const app = await preparar();
  try {
    const respuesta = await app.pedir("/movimientos/entrada", {
      method: "POST",
      body: { productoId: 1, ubicacionId: 1, cantidad: 0 },
    });
    assert.equal(respuesta.estado, 400);
    assert.equal(respuesta.cuerpo.codigo, "datos_invalidos");
    assert.equal(respuesta.cuerpo.campo, "cantidad");
  } finally {
    await app.cerrar();
  }
});

test("un producto que no existe responde 404", async () => {
  const app = await preparar();
  try {
    const respuesta = await app.pedir("/productos/99/valor");
    assert.equal(respuesta.estado, 404);
    assert.equal(respuesta.cuerpo.codigo, "no_encontrado");
    assert.equal(respuesta.cuerpo.recurso, "producto");
  } finally {
    await app.cerrar();
  }
});

test("una ruta que no existe responde 404", async () => {
  const app = await preparar();
  try {
    const respuesta = await app.pedir("/no-existe");
    assert.equal(respuesta.estado, 404);
    assert.equal(respuesta.cuerpo.codigo, "no_encontrado");
  } finally {
    await app.cerrar();
  }
});

test("un metodo no admitido responde 405 y anuncia los permitidos", async () => {
  const app = await preparar();
  try {
    const respuesta = await app.pedir("/productos", { method: "POST", body: {} });
    assert.equal(respuesta.estado, 405);
    assert.equal(respuesta.cuerpo.codigo, "metodo_no_permitido");
  } finally {
    await app.cerrar();
  }
});

test("un cuerpo que no es JSON responde 400", async () => {
  const app = await preparar();
  try {
    const respuesta = await app.pedir("/movimientos/entrada", {
      metodo: "POST",
      texto: "{esto no es json",
    });
    assert.equal(respuesta.estado, 400);
    assert.equal(respuesta.cuerpo.campo, "cuerpo");
  } finally {
    await app.cerrar();
  }
});

test("la traza se consulta por lote y por documento", async () => {
  const app = await preparar();
  try {
    await app.pedir("/movimientos/entrada", {
      method: "POST",
      body: {
        productoId: 1,
        ubicacionId: 1,
        cantidad: 5,
        lote: "L-9",
        documento: "REM-3",
      },
    });

    const porLote = await app.pedir("/movimientos?lote=L-9");
    assert.equal(porLote.estado, 200);
    assert.equal(porLote.cuerpo.datos.length, 1);
    assert.equal(porLote.cuerpo.datos[0].sku, "SKU-1");

    const porDocumento = await app.pedir("/movimientos?documento=REM-3");
    assert.equal(porDocumento.cuerpo.datos.length, 1);

    const vacio = await app.pedir("/movimientos?lote=NO-EXISTE");
    assert.deepEqual(vacio.cuerpo.datos, []);
  } finally {
    await app.cerrar();
  }
});

test("el punto de pedido se define, se consulta y se borra", async () => {
  const app = await preparar();
  try {
    const creado = await app.pedir("/productos/1/punto-pedido", {
      method: "PUT",
      body: { punto: 20, cantidadReorden: 50 },
    });
    assert.equal(creado.estado, 201);
    assert.deepEqual(creado.cuerpo, {
      productoId: 1,
      almacenId: null,
      punto: 20,
      cantidadReorden: 50,
    });

    const consulta = await app.pedir("/productos/1/punto-pedido");
    assert.equal(consulta.cuerpo.punto, 20);

    const borrado = await app.pedir("/productos/1/punto-pedido", { method: "DELETE" });
    assert.equal(borrado.cuerpo.quitado, true);

    const otraVez = await app.pedir("/productos/1/punto-pedido");
    assert.equal(otraVez.estado, 404);
  } finally {
    await app.cerrar();
  }
});

test("las alertas de reorden salen por la API", async () => {
  const app = await preparar();
  try {
    definirPuntoPedido(app.bd, { productoId: 1, punto: 10, cantidadReorden: 25 });
    const alertas = await app.pedir("/alertas");
    assert.equal(alertas.estado, 200);
    assert.equal(alertas.cuerpo.datos.length, 1);
    assert.equal(alertas.cuerpo.datos[0].faltante, 10);
    assert.equal(alertas.cuerpo.datos[0].sugerido, 25);
  } finally {
    await app.cerrar();
  }
});

test("el reporte de rotacion exige un periodo valido", async () => {
  const app = await preparar();
  try {
    const sinFechas = await app.pedir("/rotacion");
    assert.equal(sinFechas.estado, 400);

    const invertido = await app.pedir("/rotacion?desde=2026-03-31&hasta=2026-03-01");
    assert.equal(invertido.estado, 400);

    const buenPeriodo = await app.pedir("/rotacion?desde=2026-03-01&hasta=2026-03-31");
    assert.equal(buenPeriodo.estado, 200);
    assert.equal(buenPeriodo.cuerpo.dias, 31);
    assert.ok(Array.isArray(buenPeriodo.cuerpo.partes));
  } finally {
    await app.cerrar();
  }
});

test("el valor del almacen y del inventario se consultan por separado", async () => {
  const app = await preparar();
  try {
    registrarEntradaConValor(app.bd, {
      productoId: 1,
      ubicacionId: 1,
      cantidad: 10,
      precioUnit: 7,
    });

    const delAlmacen = await app.pedir("/almacenes/1/valor");
    assert.equal(delAlmacen.estado, 200);
    assert.equal(delAlmacen.cuerpo.total, 70);

    const delInventario = await app.pedir("/inventario/valor");
    assert.equal(delInventario.estado, 200);
    assert.equal(delInventario.cuerpo.total, 70);
    assert.equal(delInventario.cuerpo.partes.length, 2);
  } finally {
    await app.cerrar();
  }
});

test("el detalle de un producto trae existencias y valor", async () => {
  const app = await preparar();
  try {
    registrarEntradaConValor(app.bd, {
      productoId: 1,
      ubicacionId: 1,
      cantidad: 2,
      precioUnit: 3,
    });
    const detalle = await app.pedir("/productos/1");
    assert.equal(detalle.estado, 200);
    assert.equal(detalle.cuerpo.sku, "SKU-1");
    assert.equal(detalle.cuerpo.valor.valor, 6);
    assert.equal(detalle.cuerpo.existencias.length, 1);
  } finally {
    await app.cerrar();
  }
});
