/**
 * Cliente HTTP minimo para las pruebas.
 *
 * Usa `node:http` en vez de `fetch` a proposito: `fetch` de Node pasa por el
 * proxy del entorno cuando lo hay y aqui lo que se prueba es el servidor
 * local, que no sale a internet.
 */

import { request } from "node:http";

/**
 * Hace una peticion y devuelve el estado y el cuerpo ya leido.
 *
 * @param {string} base Raiz, por ejemplo "http://127.0.0.1:3000".
 * @param {string} ruta
 * @param {{metodo?: string, cuerpo?: unknown, texto?: string}} [opciones]
 * @returns {Promise<{estado: number, cuerpo: any, cabeceras: object, texto: string}>}
 */
export function pedir(base, ruta, opciones = {}) {
  const url = new URL(ruta, base);
  const datos =
    opciones.texto !== undefined
      ? opciones.texto
      : opciones.cuerpo === undefined
        ? undefined
        : JSON.stringify(opciones.cuerpo);

  const cabeceras = { "content-type": "application/json" };
  if (datos !== undefined) {
    cabeceras["content-length"] = Buffer.byteLength(datos);
  }

  return new Promise((resolver, rechazar) => {
    const peticion = request(
      {
        hostname: url.hostname,
        port: url.port,
        path: `${url.pathname}${url.search}`,
        method: opciones.metodo ?? "GET",
        headers: cabeceras,
      },
      (respuesta) => {
        const trozos = [];
        respuesta.on("data", (trozo) => trozos.push(trozo));
        respuesta.on("end", () => {
          const texto = Buffer.concat(trozos).toString("utf8");
          resolver({
            estado: respuesta.statusCode,
            cabeceras: respuesta.headers,
            texto,
            cuerpo: texto ? JSON.parse(texto) : null,
          });
        });
      },
    );
    peticion.on("error", rechazar);
    if (datos !== undefined) peticion.write(datos);
    peticion.end();
  });
}
