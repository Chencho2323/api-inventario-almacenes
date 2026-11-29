/**
 * Errores del dominio de inventario.
 *
 * Los mensajes se escriben pensando en quien los va a leer: el operario que
 * usa la API o el sistema que la consume. Por eso dicen que paso y sobre que
 * dato, sin tecnicismos ni codigos internos.
 */

/** Error esperado del negocio: el cliente puede corregirlo y reintentar. */
export class ErrorDeNegocio extends Error {
  /**
   * @param {string} mensaje Texto que vera quien consume la API.
   * @param {string} codigo Codigo estable para que el cliente lo programe.
   */
  constructor(mensaje, codigo = "error_de_negocio") {
    super(mensaje);
    this.name = "ErrorDeNegocio";
    this.codigo = codigo;
    this.estadoHttp = 422;
  }
}

/** Error de validacion de los datos de entrada. */
export class ErrorDeValidacion extends ErrorDeNegocio {
  /**
   * @param {string} mensaje Texto que vera quien consume la API.
   * @param {string} campo Campo que no cumple.
   */
  constructor(mensaje, campo) {
    super(mensaje, "datos_invalidos");
    this.name = "ErrorDeValidacion";
    this.campo = campo;
    this.estadoHttp = 400;
  }
}

/** Error de recurso inexistente. */
export class ErrorNoEncontrado extends ErrorDeNegocio {
  constructor(recurso, identificador) {
    super(
      `No existe el ${recurso} con identificador ${identificador}.`,
      "no_encontrado",
    );
    this.name = "ErrorNoEncontrado";
    this.recurso = recurso;
    this.identificador = identificador;
    this.estadoHttp = 404;
  }
}
