import { GraphQLError } from "graphql";

export function rateLimited(retryAfterSeconds) {
  return new GraphQLError(`Demasiados intentos. Espera ${retryAfterSeconds} segundos antes de volver a intentarlo.`, {
    extensions: { code: "RATE_LIMITED", details: { retryAfterSeconds } },
  });
}

export function unauthenticated(message = "No autenticado") {
  return new GraphQLError(message, {
    extensions: { code: "UNAUTHENTICATED" },
  });
}

export function forbidden(message = "No autorizado") {
  return new GraphQLError(message, {
    extensions: { code: "FORBIDDEN" },
  });
}

export function notFound(message = "Recurso no encontrado") {
  return new GraphQLError(message, {
    extensions: { code: "NOT_FOUND" },
  });
}
