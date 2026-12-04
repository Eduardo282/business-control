const MESSAGES = {
  PDF_BUSY: "Hay demasiados PDF en proceso. Intenta nuevamente en unos segundos.",
  PDF_TIMEOUT: "La generacion del PDF excedio el tiempo de espera. Intenta nuevamente.",
  PDF_UNAVAILABLE: "El generador de PDF no esta disponible temporalmente.",
  PDF_RENDER_FAILED: "No se pudo generar el PDF. Intenta nuevamente.",
};

export class PdfWorkError extends Error {
  constructor(code, cause) {
    super(MESSAGES[code], cause ? { cause } : undefined);
    this.name = "PdfWorkError";
    this.code = code;
  }
}
