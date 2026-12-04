import { unwrapId } from "../domain/clientRules.js";

const SNAPSHOT_STATEMENTS = [
  `UPDATE quotes q
       JOIN clients c ON q.client_id = c.id
       SET q.client_name = COALESCE(q.client_name, c.business_name)
       WHERE q.client_id = ?`,
  `UPDATE quotes q
       JOIN client_contacts cc ON q.contact_id = cc.id
       SET q.contact_name = COALESCE(q.contact_name, cc.full_name)
       WHERE q.client_id = ?`,
  `UPDATE sales s
       JOIN clients c ON s.client_id = c.id
       SET s.client_name = COALESCE(s.client_name, c.business_name)
       WHERE s.client_id = ?`,
  `UPDATE sales s
       JOIN client_contacts cc ON s.contact_id = cc.id
       SET s.contact_name = COALESCE(s.contact_name, cc.full_name)
       WHERE s.client_id = ?`,
];

/**
 * Deletes a client (physical deletion). Snapshots business_name and contact
 * names on quotes and sales first; contacts cascade, quotes and sales set
 * client_id to NULL.
 */
export function buildDeleteClientUseCase({ getConnection, revokeSessions, publishSessionRevocation }) {
  return async function deleteClientAction(idOrObj) {
    const id = unwrapId(idOrObj);
    if (!id) return false;

    const connection = await getConnection();
    try {
      await connection.beginTransaction();
      await connection.query("SELECT id FROM clients WHERE id = ? FOR UPDATE", [id]);

      for (const statement of SNAPSHOT_STATEMENTS) {
        await connection.query(statement, [id]);
      }

      const [result] = await connection.query("DELETE FROM clients WHERE id = ?", [id]);
      await revokeSessions({ kind: "portal", clientId: id }, connection);

      await connection.commit();
      publishSessionRevocation({ kind: "portal", clientId: id });
      return result.affectedRows > 0;
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
  };
}
