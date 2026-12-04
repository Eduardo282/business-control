export function buildContactLoginUseCase({ contactRepository, comparePassword, defaultSessionService }) {
  const { findContactsByEmail } = contactRepository;

  /** Authenticates a portal contact via email and password. */
  return async function loginContactAction(
    { email, password },
    { req, res, sessionService = defaultSessionService } = {},
  ) {
    const rows = await findContactsByEmail(email);

    if (rows.length === 0) {
      throw new Error("Credenciales inválidas o acceso al portal no habilitado.");
    }

    let matchedContact = null;
    for (const contact of rows) {
      if (!contact.portal_password_hash || !contact.is_active || contact.is_deleted) continue;
      const isValid = await comparePassword(password, contact.portal_password_hash);
      if (isValid) {
        matchedContact = contact;
        break;
      }
    }

    if (!matchedContact) {
      throw new Error("Credenciales inválidas.");
    }

    return sessionService.issue("portal", matchedContact.id, matchedContact.portal_password_hash, res, req);
  };
}
