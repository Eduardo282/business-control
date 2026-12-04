import { sessionKind } from "./session";

const activeOperations = new WeakSet();

class CookieOperation {
  constructor(kind) { this.kind = kind; }
}

export function isCookieOperation(kind, operation) {
  return Boolean(operation && activeOperations.has(operation) && operation.kind === kind);
}

export async function withSessionCookieLock(scope, action, operation) {
  const kind = sessionKind(scope);
  if (isCookieOperation(kind, operation)) return action(operation);
  if (typeof navigator.locks?.request !== "function") {
    throw Object.assign(new Error("Este navegador no permite coordinar sesiones de forma segura. Usa un navegador compatible con HTTPS."),
      { code: "COOKIE_COORDINATION_UNAVAILABLE" });
  }
  return navigator.locks.request(`business-control:session-cookie:${kind}`, { mode: "exclusive" }, async () => {
    const currentOperation = new CookieOperation(kind);
    activeOperations.add(currentOperation);
    try { return await action(currentOperation); }
    finally { activeOperations.delete(currentOperation); }
  });
}
