const messages = {
  EMAIL_RETRYABLE: "El servidor no recibio el correo. Se reintentara de forma limitada.",
  EMAIL_OUTBOX_NOT_CONFIGURED: "La cola de correo requiere una clave de cifrado estable configurada.",
  EMAIL_OUTBOX_UNAVAILABLE: "No se pudo confirmar el registro en la cola. Verifica la migracion y el estado antes de repetir la solicitud.",
  EMAIL_PAYLOAD_INVALID: "El contenido del correo no es valido o supera el limite permitido.",
  EMAIL_NOT_CONFIGURED: "El envio de correo no esta configurado. Revisa las credenciales SMTP.",
  EMAIL_BUSY: "Hay demasiados correos en proceso. Intenta de nuevo mas tarde.",
  EMAIL_REJECTED: "El servidor de correo rechazo al destinatario. Verifica su direccion.",
  EMAIL_UNCONFIRMED: "No se pudo confirmar el envio. Revisa el correo del destinatario antes de intentar de nuevo para evitar duplicados.",
};

export class EmailDeliveryError extends Error {
  constructor(code, cause) {
    super(messages[code] || messages.EMAIL_UNCONFIRMED, { cause });
    this.name = "EmailDeliveryError";
    this.code = code;
  }
}
