/**
 * Servidor HTTP de la API de inventario.
 *
 * Usa el modulo `node:http` que trae Node: cero dependencias externas. Cada
 * ruta es una funcion pequena que recibe la peticion ya leida, llama a un
 * modulo de dominio y devuelve un objeto; el servidor se encarga de
 * serializarlo, de los codigos de estado y de traducir los errores del
 * dominio a una respuesta JSON.
 *
 * Las rutas no guardan estado: todo vive en la base que se pasa al crear el
 * servidor, asi que una misma instancia atiende peticiones concurrentes sin
 * mezclar datos de una con otra.
 */

import { createServer } from "node:http";

import { version } from "./version.js";
import { estadoEsquema } from "./base.js";
import {
  ErrorDeNegocio,
  ErrorDeValidacion,
  ErrorNoEncontrado,
} from "./errores.js";
import {
  registrarEntrada,
  registrarSalida,
  registrarTransferencia,
  registrarAjuste,
  existenciasDeProducto,
  buscarPorLote,
  buscarPorDocumento,
} from "./movimientos.js";
import {
  registrarEntradaConValor,
  valorDeProducto,
  valorDeAlmacen,
  valorInventario,
} from "./valor.js";
import {
  definirPuntoPedido,
  quitarPuntoPedido,
  puntoDePedido,
  alertasDeReorden,
  reporteRotacion,
} from "./reorden.js";

/** Tamano maximo de un cuerpo JSON, en bytes. */
export const LIMITE_CUERPO = 1024 * 1024;

/**
 * Crea el servidor HTTP sobre una base ya abierta.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @returns {import("node:http").Server}
 */
export function crearServidor(bd) {
  if (!bd) {
    throw new Error("El servidor necesita una base de datos abierta.");
  }

  const servidor = createServer(async (peticion, respuesta) => {
    try {
      const url = new URL(peticion.url, `http://${peticion.headers.host ?? "localhost"}`);

      if (peticion.method === "OPTIONS") {
        respuesta.writeHead(204, cabecerasBase());
        respuesta.end();
        return;
      }

      const cuerpo = await leerCuerpo(peticion);
      const resultado = await despachar(bd, peticion.method, url, cuerpo);
      responder(respuesta, resultado.estado ?? 200, resultado.cuerpo);
    } catch (error) {
      responderError(respuesta, error);
    }
  });

  // Cualquier promesa suelta que falle se responde como error interno en vez de
  // tumbar el proceso.
  servidor.on("clientError", (error, socket) => {
    if (!socket.writable) return;
    socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
  });

  return servidor;
}

/**
 * Levanta el servidor en un puerto.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {{puerto?: number, host?: string}} [opciones]
 * @returns {Promise<{servidor: import("node:http").Server, puerto: number, cerrar: () => Promise<void>}>}
 */
export function iniciar(bd, opciones = {}) {
  const puerto = opciones.puerto ?? 3000;
  const host = opciones.host ?? "127.0.0.1";
  const servidor = crearServidor(bd);

  return new Promise((resolver, rechazar) => {
    servidor.once("error", rechazar);
    servidor.listen(puerto, host, () => {
      servidor.off("error", rechazar);
      const direccion = servidor.address();
      resolver({
        servidor,
        puerto: typeof direccion === "object" && direccion ? direccion.port : puerto,
        cerrar: () =>
          new Promise((listo, fallo) =>
            servidor.close((error) => (error ? fallo(error) : listo())),
          ),
      });
    });
  });
}

/**
 * Tabla de rutas. El patron se compara contra la ruta sin query string y los
 * grupos con nombre llegan en `parametros`.
 *
 * @type {{metodo: string, patron: RegExp, manejar: Function}[]}
 */
const RUTAS = [
  { metodo: "GET", patron: /^\/salud$/, manejar: salud },
  { metodo: "GET", patron: /^\/almacenes$/, manejar: listarAlmacenes },
  { metodo: "GET", patron: /^\/almacenes\/(?<id>\d+)$/, manejar: verAlmacen },
  { metodo: "GET", patron: /^\/almacenes\/(?<id>\d+)\/valor$/, manejar: valorAlmacen },
  { metodo: "GET", patron: /^\/almacenes\/(?<id>\d+)\/ubicaciones$/, manejar: ubicacionesDeAlmacen },
  { metodo: "GET", patron: /^\/ubicaciones$/, manejar: listarUbicaciones },
  { metodo: "GET", patron: /^\/productos$/, manejar: listarProductos },
  { metodo: "GET", patron: /^\/productos\/(?<id>\d+)$/, manejar: verProducto },
  { metodo: "GET", patron: /^\/productos\/(?<id>\d+)\/existencias$/, manejar: existencias },
  { metodo: "GET", patron: /^\/productos\/(?<id>\d+)\/valor$/, manejar: valorProducto },
  { metodo: "GET", patron: /^\/productos\/(?<id>\d+)\/punto-pedido$/, manejar: verPuntoPedido },
  { metodo: "PUT", patron: /^\/productos\/(?<id>\d+)\/punto-pedido$/, manejar: ponerPuntoPedido },
  { metodo: "DELETE", patron: /^\/productos\/(?<id>\d+)\/punto-pedido$/, manejar: borrarPuntoPedido },
  { metodo: "GET", patron: /^\/inventario\/valor$/, manejar: verValorInventario },
  { metodo: "GET", patron: /^\/movimientos$/, manejar: buscarMovimientos },
  { metodo: "POST", patron: /^\/movimientos\/entrada$/, manejar: entrada },
  { metodo: "POST", patron: /^\/movimientos\/salida$/, manejar: salida },
  { metodo: "POST", patron: /^\/movimientos\/transferencia$/, manejar: transferencia },
  { metodo: "POST", patron: /^\/movimientos\/ajuste$/, manejar: ajuste },
  { metodo: "GET", patron: /^\/alertas$/, manejar: alertas },
  { metodo: "GET", patron: /^\/rotacion$/, manejar: rotacion },
];

/**
 * Busca la ruta de la peticion y ejecuta su manejador.
 *
 * @param {import("node:sqlite").DatabaseSync} bd
 * @param {string} metodo
 * @param {URL} url
 * @param {object|undefined} cuerpo
 */
async function despachar(bd, metodo, url, cuerpo) {
  const ruta = url.pathname.replace(/\/+$/, "") || "/";
  const porRuta = RUTAS.filter((candidata) => candidata.patron.test(ruta));

  if (porRuta.length === 0) {
    throw new ErrorNoEncontrado("ruta", ruta);
  }

  const coincidencia = porRuta.find((candidata) => candidata.metodo === metodo);
  if (!coincidencia) {
    const permitidos = [...new Set(porRuta.map((candidata) => candidata.metodo))];
    const error = new ErrorDeValidacion(
      `El metodo ${metodo} no se admite en ${ruta}.`,
      "metodo",
    );
    error.estadoHttp = 405;
    error.codigo = "metodo_no_permitido";
    error.permitidos = permitidos;
    throw error;
  }

  const parametros = coincidencia.patron.exec(ruta)?.groups ?? {};
  const contexto = { bd, url, parametros, cuerpo: cuerpo ?? {} };
  return coincidencia.manejar(contexto);
}

// --- Manejadores -----------------------------------------------------------

function salud({ bd }) {
  const esquema = estadoEsquema(bd);
  return {
    cuerpo: {
      estado: "ok",
      version,
      esquema: { version: esquema.version, alDia: esquema.alDia },
    },
  };
}

function listarAlmacenes({ bd }) {
  const filas = bd
    .prepare(
      `SELECT id, codigo, nombre, activo, creado_en AS creadoEn
         FROM almacen ORDER BY codigo`,
    )
    .all();
  return { cuerpo: { datos: filas.map(conBooleano("activo")) } };
}

function verAlmacen({ bd, parametros }) {
  const fila = bd
    .prepare(
      `SELECT id, codigo, nombre, activo, creado_en AS creadoEn
         FROM almacen WHERE id = ?`,
    )
    .get(Number(parametros.id));
  if (!fila) throw new ErrorNoEncontrado("almacen", parametros.id);
  return { cuerpo: conBooleano("activo")(fila) };
}

function valorAlmacen({ bd, parametros }) {
  return { cuerpo: valorDeAlmacen(bd, parametros.id) };
}

function ubicacionesDeAlmacen({ bd, parametros }) {
  const almacen = bd.prepare("SELECT id FROM almacen WHERE id = ?").get(Number(parametros.id));
  if (!almacen) throw new ErrorNoEncontrado("almacen", parametros.id);
  return { cuerpo: { datos: ubicaciones(bd, Number(parametros.id)) } };
}

function listarUbicaciones({ bd, url }) {
  const almacenId = url.searchParams.get("almacenId");
  const datos =
    almacenId === null || almacenId === ""
      ? ubicaciones(bd, null)
      : ubicaciones(bd, almacenId);
  return { cuerpo: { datos } };
}

function ubicaciones(bd, almacenId) {
  const base = `SELECT u.id AS id, u.almacen_id AS almacenId, u.codigo AS codigo,
                       u.nombre AS nombre, u.activo AS activo
                  FROM ubicacion u`;
  const filas =
    almacenId === null
      ? bd.prepare(`${base} ORDER BY u.almacen_id, u.codigo`).all()
      : bd
          .prepare(`${base} WHERE u.almacen_id = ? ORDER BY u.codigo`)
          .all(Number(almacenId));
  return filas.map(conBooleano("activo"));
}

function listarProductos({ bd }) {
  const filas = bd
    .prepare(
      `SELECT id, sku, nombre, unidad_medida AS unidadMedida, activo
         FROM producto ORDER BY sku`,
    )
    .all();
  return { cuerpo: { datos: filas.map(conBooleano("activo")) } };
}

function verProducto({ bd, parametros }) {
  const producto = bd
    .prepare(
      `SELECT id, sku, nombre, unidad_medida AS unidadMedida, activo
         FROM producto WHERE id = ?`,
    )
    .get(Number(parametros.id));
  if (!producto) throw new ErrorNoEncontrado("producto", parametros.id);
  return {
    cuerpo: {
      ...conBooleano("activo")(producto),
      existencias: existenciasDeProducto(bd, producto.id),
      valor: valorDeProducto(bd, producto.id),
    },
  };
}

function existencias({ bd, parametros }) {
  return { cuerpo: { datos: existenciasDeProducto(bd, parametros.id) } };
}

function valorProducto({ bd, parametros }) {
  return { cuerpo: valorDeProducto(bd, parametros.id) };
}

function verValorInventario({ bd }) {
  return { cuerpo: valorInventario(bd) };
}

function verPuntoPedido({ bd, url, parametros }) {
  const almacenId = url.searchParams.get("almacenId");
  const punto = puntoDePedido(bd, parametros.id, almacenId);
  if (punto === null) {
    const error = new ErrorNoEncontrado("punto de pedido", parametros.id);
    error.codigo = "sin_punto_pedido";
    throw error;
  }
  return { cuerpo: { productoId: Number(parametros.id), almacenId: aNumero(almacenId), punto } };
}

function ponerPuntoPedido({ bd, url, parametros, cuerpo }) {
  const almacenId = cuerpo.almacenId ?? url.searchParams.get("almacenId");
  const punto = definirPuntoPedido(bd, {
    productoId: parametros.id,
    almacenId,
    punto: cuerpo.punto,
    cantidadReorden: cuerpo.cantidadReorden,
  });
  return { estado: 201, cuerpo: punto };
}

function borrarPuntoPedido({ bd, url, parametros }) {
  const almacenId = url.searchParams.get("almacenId");
  const quitado = quitarPuntoPedido(bd, parametros.id, almacenId);
  if (!quitado) throw new ErrorNoEncontrado("punto de pedido", parametros.id);
  return { estado: 200, cuerpo: { quitado: true } };
}

function buscarMovimientos({ bd, url }) {
  const lote = url.searchParams.get("lote");
  const documento = url.searchParams.get("documento");

  if (lote !== null && lote !== "") {
    return { cuerpo: { datos: buscarPorLote(bd, lote) } };
  }
  if (documento !== null && documento !== "") {
    return { cuerpo: { datos: buscarPorDocumento(bd, documento) } };
  }
  if (lote !== null || documento !== null) {
    throw new ErrorDeValidacion(
      "Falta el lote o el documento que se quiere rastrear.",
      "lote",
    );
  }

  const filas = bd
    .prepare(
      `SELECT m.id AS id, m.tipo AS tipo, m.producto_id AS productoId,
              m.ubicacion_origen_id AS origenId,
              m.ubicacion_destino_id AS destinoId,
              m.cantidad AS cantidad, m.lote AS lote,
              m.documento AS documento, m.vr_unit AS vrUnit,
              m.creado_en AS creadoEn, p.sku AS sku, p.nombre AS producto
         FROM movimiento m JOIN producto p ON p.id = m.producto_id
        ORDER BY m.id DESC LIMIT 200`,
    )
    .all();
  return { cuerpo: { datos: filas } };
}

function entrada({ bd, cuerpo }) {
  const resultado = cuerpo.precioUnit === undefined || cuerpo.precioUnit === null
    ? registrarEntrada(bd, cuerpo)
    : registrarEntradaConValor(bd, cuerpo);
  return { estado: 201, cuerpo: resultado };
}

function salida({ bd, cuerpo }) {
  return { estado: 201, cuerpo: registrarSalida(bd, cuerpo) };
}

function transferencia({ bd, cuerpo }) {
  return { estado: 201, cuerpo: registrarTransferencia(bd, cuerpo) };
}

function ajuste({ bd, cuerpo }) {
  return { estado: 201, cuerpo: registrarAjuste(bd, cuerpo) };
}

function alertas({ bd, url }) {
  const almacenId = url.searchParams.get("almacenId");
  return { cuerpo: { datos: alertasDeReorden(bd, { almacenId }) } };
}

function rotacion({ bd, url }) {
  const reporte = reporteRotacion(bd, {
    desde: url.searchParams.get("desde"),
    hasta: url.searchParams.get("hasta"),
    almacenId: url.searchParams.get("almacenId"),
  });
  return { cuerpo: reporte };
}

// --- Utilidades ------------------------------------------------------------

/** Convierte la columna 0/1 de SQLite en un booleano de JSON. */
function conBooleano(campo) {
  return (fila) => ({ ...fila, [campo]: fila[campo] === 1 });
}

function aNumero(valor) {
  if (valor === null || valor === undefined || valor === "") return null;
  const numero = Number(valor);
  return Number.isFinite(numero) ? numero : null;
}

/**
 * Lee el cuerpo JSON de la peticion. Un cuerpo vacio se trata como objeto
 * vacio porque hay rutas que no llevan datos.
 *
 * @param {import("node:http").IncomingMessage} peticion
 * @returns {Promise<object|undefined>}
 */
function leerCuerpo(peticion) {
  if (peticion.method === "GET" || peticion.method === "DELETE") {
    return Promise.resolve(undefined);
  }

  return new Promise((resolver, rechazar) => {
    const trozos = [];
    let tamano = 0;

    peticion.on("data", (trozo) => {
      tamano += trozo.length;
      if (tamano > LIMITE_CUERPO) {
        rechazar(
          new ErrorDeValidacion(
            `El cuerpo de la peticion pasa de ${LIMITE_CUERPO} bytes.`,
            "cuerpo",
          ),
        );
        peticion.destroy();
        return;
      }
      trozos.push(trozo);
    });

    peticion.on("end", () => {
      if (tamano === 0) {
        resolver(undefined);
        return;
      }
      const texto = Buffer.concat(trozos).toString("utf8").trim();
      if (texto === "") {
        resolver(undefined);
        return;
      }
      try {
        const datos = JSON.parse(texto);
        if (datos === null || typeof datos !== "object" || Array.isArray(datos)) {
          rechazar(
            new ErrorDeValidacion(
              "El cuerpo de la peticion debe ser un objeto JSON.",
              "cuerpo",
            ),
          );
          return;
        }
        resolver(datos);
      } catch {
        rechazar(
          new ErrorDeValidacion(
            "El cuerpo de la peticion no es JSON valido.",
            "cuerpo",
          ),
        );
      }
    });

    peticion.on("error", rechazar);
  });
}

function cabecerasBase() {
  return {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
    "access-control-allow-headers": "content-type",
    "cache-control": "no-store",
  };
}

function responder(respuesta, estado, cuerpo) {
  const texto = JSON.stringify(cuerpo ?? null);
  respuesta.writeHead(estado, cabecerasBase());
  respuesta.end(texto);
}

/**
 * Traduce un error a la respuesta JSON. Los errores del dominio ya traen su
 * codigo de estado; lo inesperado sale como 500 sin filtrar detalles internos.
 */
function responderError(respuesta, error) {
  const cabeceras = cabecerasBase();

  if (error instanceof ErrorDeNegocio) {
    if (error.permitidos) {
      cabeceras.allow = error.permitidos.join(", ");
    }
    const cuerpo = {
      error: error.message,
      codigo: error.codigo,
    };
    if (error.campo) cuerpo.campo = error.campo;
    if (error.recurso) {
      cuerpo.recurso = error.recurso;
      cuerpo.identificador = error.identificador;
    }
    respuesta.writeHead(error.estadoHttp ?? 400, cabeceras);
    respuesta.end(JSON.stringify(cuerpo));
    return;
  }

  console.error("Error no controlado en la API:", error);
  respuesta.writeHead(500, cabeceras);
  respuesta.end(
    JSON.stringify({
      error: "Ocurrio un error interno al procesar la peticion.",
      codigo: "error_interno",
    }),
  );
}
