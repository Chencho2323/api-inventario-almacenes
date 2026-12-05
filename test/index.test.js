import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { version } from "../src/version.js";
import { pedir } from "./ayuda.js";

const ejecutar = promisify(execFile);
const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Arranca el proceso con una base temporal y devuelve el puerto de escucha. */
function arrancarApi(directorio) {
  return new Promise((resolver, rechazar) => {
    const proceso = spawn(process.execPath, ["src/index.js"], {
      cwd: raiz,
      env: {
        ...process.env,
        PUERTO: "0",
        HOST: "127.0.0.1",
        BASE_DATOS: join(directorio, "prueba.db"),
      },
    });
    let salida = "";
    const reloj = setTimeout(() => {
      proceso.kill("SIGKILL");
      rechazar(new Error(`La API no arranco a tiempo: ${salida}`));
    }, 15000);

    proceso.stdout.on("data", (trozo) => {
      salida += trozo.toString();
      const encontrado = /Escuchando en http:\/\/[^:]+:(\d+)/.exec(salida);
      if (encontrado) {
        clearTimeout(reloj);
        resolver({ proceso, puerto: Number(encontrado[1]) });
      }
    });
    proceso.stderr.on("data", (trozo) => {
      salida += trozo.toString();
    });
    proceso.on("exit", (codigo) => {
      clearTimeout(reloj);
      rechazar(new Error(`La API termino con codigo ${codigo}: ${salida}`));
    });
  });
}

describe("punto de entrada", () => {
  it("declara una version con formato semantico", () => {
    assert.match(version, /^\d+\.\d+\.\d+$/);
  });

  it("responde --version sin arrancar el servidor", async () => {
    const { stdout } = await ejecutar(process.execPath, ["src/index.js", "--version"], {
      cwd: raiz,
    });
    assert.equal(stdout.trim(), version);
  });

  it("arranca el servidor y responde la ruta de salud", async () => {
    const directorio = await mkdtemp(join(tmpdir(), "inventario-"));
    const { proceso, puerto } = await arrancarApi(directorio);
    try {
      const respuesta = await pedir(`http://127.0.0.1:${puerto}`, "/salud");
      assert.equal(respuesta.estado, 200);
      assert.equal(respuesta.cuerpo.estado, "ok");
      assert.equal(respuesta.cuerpo.version, version);
    } finally {
      proceso.kill("SIGTERM");
      await new Promise((listo) => proceso.once("exit", listo));
      await rm(directorio, { recursive: true, force: true });
    }
  });
});
