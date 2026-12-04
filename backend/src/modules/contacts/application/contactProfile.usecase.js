import {
  buildContactUpdateData,
  buildPortalAccessEmail,
  portalAccessLinkExpiry,
  shouldRevokePortalSessions,
  unwrapClientId,
  unwrapContactUpdate,
  unwrapId,
} from "../domain/contactRules.js";

export function buildContactProfileUseCases({
  getConnection,
  contactRepository,
  passwords,
  portalAccess,
  sendEmail,
  publishSessionRevocation,
}) {
  const {
    bulkCreateContacts,
    createContact,
    findContactById,
    listContactsByClient,
    softDeleteContact,
    updateContact,
  } = contactRepository;
  const { comparePassword, hashPassword } = passwords;
  const { buildPortalUrl, credentialDigest } = portalAccess;

  async function listContactsByClientAction(clientIdOrObj) {
    return listContactsByClient(unwrapClientId(clientIdOrObj));
  }

  async function getContactAction(idOrObj) {
    return findContactById(unwrapId(idOrObj));
  }

  async function createContactAction(payload) {
    const insertId = await createContact(payload);
    return findContactById(insertId);
  }

  async function bulkCreateContactsAction({ inputs }) {
    return bulkCreateContacts(inputs);
  }

  /** Updates a contact with optional portal password hashing and welcome email dispatch. */
  async function updateContactAction(id, input) {
    const { targetId, targetInput } = unwrapContactUpdate(id, input);
    const { has_portal_access, portal_password } = targetInput;
    const data = buildContactUpdateData(targetInput);

    const connection = await getConnection();
    try {
      await connection.beginTransaction();
      await connection.query("SELECT id FROM client_contacts WHERE id = ? FOR UPDATE", [targetId]);
      const previous = await findContactById(targetId, connection);
      if (!previous) throw new Error("Contacto no encontrado.");
      if (portal_password && has_portal_access !== false) {
        if (previous.portal_password_hash && await comparePassword(portal_password, previous.portal_password_hash)) {
          data.portal_password_hash = previous.portal_password_hash;
        } else {
          data.portal_password_hash = await hashPassword(portal_password);
        }
      }

      if (Object.keys(data).length > 0) {
        await updateContact(targetId, data, connection);
      }

      const contact = await findContactById(targetId, connection);
      let emailDelivery = null;

      if (portal_password && contact?.has_portal_access) {
        if (!contact.is_active || !contact.email) throw new Error("El acceso requiere un contacto activo con correo.");
        const portalUrl = buildPortalUrl("/portal/login").toString();
        const { subject, text, html } = buildPortalAccessEmail({
          contact,
          portalPassword: portal_password,
          portalUrl,
        });
        const digest = credentialDigest(contact.portal_password_hash);

        emailDelivery = await sendEmail(contact.email, subject, text, html, [], {
          kind: "portal-access", entityId: targetId, queryRunner: connection,
          requestId: targetInput.request_id,
          identity: { email: contact.email, credentialDigest: digest },
          guard: { contactId: targetId, credentialDigest: digest, expiresAt: portalAccessLinkExpiry() },
        });
      }

      await connection.commit();
      if (shouldRevokePortalSessions(data)) {
        publishSessionRevocation({ kind: "portal", subjectId: targetId });
      }
      return {
        ...contact,
        has_portal_access: Boolean(contact?.has_portal_access),
        email_delivery: emailDelivery,
      };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  /**
   * Disables a contact without deleting it. Snapshots contact_name on quotes
   * and sales before changing the contact state.
   */
  async function deleteContactAction(idOrObj) {
    const id = unwrapId(idOrObj);
    if (!id) return false;

    const connection = await getConnection();
    try {
      await connection.beginTransaction();

      await connection.query(
        `UPDATE quotes q
         JOIN client_contacts cc ON q.contact_id = cc.id
         SET q.contact_name = COALESCE(q.contact_name, cc.full_name)
         WHERE q.contact_id = ?`,
        [id],
      );
      await connection.query(
        `UPDATE sales s
         JOIN client_contacts cc ON s.contact_id = cc.id
         SET s.contact_name = COALESCE(s.contact_name, cc.full_name)
         WHERE s.contact_id = ?`,
        [id],
      );

      const disabled = await softDeleteContact(id, connection);

      await connection.commit();
      if (disabled) publishSessionRevocation({ kind: "portal", subjectId: id });
      return disabled;
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
  }

  return {
    bulkCreateContactsAction,
    createContactAction,
    deleteContactAction,
    getContactAction,
    listContactsByClientAction,
    updateContactAction,
  };
}
