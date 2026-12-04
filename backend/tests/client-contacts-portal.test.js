import test from "node:test";
import assert from "node:assert/strict";

const { Client } = await import("../src/graphql/resolvers/types.js");

const companyContacts = [
  { id: 7, client_id: 3, full_name: "Portal user", email: "me@example.test", has_portal_access: true },
  { id: 8, client_id: 3, full_name: "Coworker", email: "coworker@example.test", has_portal_access: true },
];
const ctxFor = (user) => ({ user, loaders: { contactsByClientId: { load: async () => companyContacts } } });

test("portal contacts only receive their own contact from Client.contacts", async () => {
  const contacts = await Client.contacts({ id: 3 }, {}, ctxFor({ role: "CONTACT_PORTAL", clientId: 3, contactId: 7 }));
  assert.deepEqual(contacts.map((contact) => contact.id), [7]);
});

test("portal contacts cannot read another company's contacts", async () => {
  await assert.rejects(Client.contacts({ id: 4 }, {}, ctxFor({ role: "CONTACT_PORTAL", clientId: 3, contactId: 7 })));
});

test("backoffice roles still receive every company contact", async () => {
  const contacts = await Client.contacts({ id: 3 }, {}, ctxFor({ role: "ADMIN", userId: 1 }));
  assert.deepEqual(contacts.map((contact) => contact.id), [7, 8]);
});
