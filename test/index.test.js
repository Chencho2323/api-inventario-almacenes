import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { version } from "../src/version.js";

const ejecutar = promisify(execFile);
const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");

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

  it("avisa en el arranque normal que el HTTP todavia no esta habilitado", async () => {
    const { stdout } = await ejecutar(process.execPath, ["src/index.js"], { cwd: raiz });
    assert.match(stdout, new RegExp(`api-inventario-almacenes ${version.replace(/\./g, "\\.")}`));
    assert.match(stdout, /servidor HTTP todavia no esta habilitado/);
  });
});
