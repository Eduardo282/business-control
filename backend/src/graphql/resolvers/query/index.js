import * as auth from "./auth.query.js";
import * as roles from "./roles.query.js";
import * as clients from "./clients.query.js";
import * as contacts from "./contacts.query.js";
import * as products from "./products.query.js";
import * as quotes from "./quotes.query.js";
import * as sales from "./sales.query.js";
import * as services from "./services.query.js";
import * as categories from "./categories.query.js";
import * as formDrafts from "./formDrafts.query.js";
import * as email from "./email.query.js";

export default {
  ...email,
  ...auth,
  ...roles,
  ...clients,
  ...contacts,
  ...products,
  ...quotes,
  ...sales,
  ...services,
  ...categories,
  ...formDrafts,
};
