const AGENT_ROLES = new Set(["ADMIN", "VENTAS", "SOPORTE"]);

export function isChatAgent(user) {
  return Boolean(user?.userId && AGENT_ROLES.has(user.role) && !Object.hasOwn(user, "purpose"));
}

export function isPortalContact(user) {
  return Boolean(user?.contactId && user.role === "CONTACT_PORTAL" && !Object.hasOwn(user, "purpose"));
}

export function normalizeChatId(id) {
  const value = String(id ?? "");
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error("Identificador de conversacion invalido");
  }
  return Number(value);
}

export function resolveStartContactId(user, suppliedId) {
  if (isPortalContact(user)) {
    const ownId = normalizeChatId(user.contactId);
    if (suppliedId != null && normalizeChatId(suppliedId) !== ownId) throw new Error("No autorizado");
    return ownId;
  }
  if (isChatAgent(user)) return normalizeChatId(suppliedId);
  throw new Error("No autorizado");
}

export async function requireConversationAccess(user, id, getConversation) {
  if (!isChatAgent(user) && !isPortalContact(user)) throw new Error("No autorizado");
  const conversation = await getConversation(normalizeChatId(id));
  if (!conversation || (!isChatAgent(user) && String(conversation.contact_id) !== String(user.contactId))) {
    throw new Error("Conversacion no disponible");
  }
  return conversation;
}
