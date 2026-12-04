import { gql } from "../utils/graphqlClient";
import { withEmailIntent } from "./email.api";
import { withSalesInvalidation } from "../services/salesCacheMutation";
import { adminAxiosClient } from "./adminAxiosClient";

const SALE_FIELDS = `
  id
  folio
  created_at
  total
  status
  email_sent_at
  is_sent_to_client_portal
  portal_sent_at
  notes
  quote {
    id
    folio
  }
  client {
    id
    business_name
    rfc
    address
    contacts {
      id
      full_name
      email
      has_portal_access
    }
  }
  contact {
    id
    full_name
    email
    phone
    position_title
    has_portal_access
  }
  user {
    full_name
    email
  }
  items {
    id
    quantity
    base_unit_price
    unit_price
    discount
    total
    product {
      id
      folio
      name
      category
      description
      users_count
    }
  }
`;

export async function listSalesApi(pagination = {}) {
  const hasPagination = pagination.limit !== undefined || pagination.offset !== undefined;
  const query = hasPagination
    ? `
      query ListSales($limit: Int, $offset: Int) {
        sales(limit: $limit, offset: $offset) {
          ${SALE_FIELDS}
        }
      }
    `
    : `
      query ListSales {
        sales {
          ${SALE_FIELDS}
        }
      }
    `;
  const variables = {};
  if (hasPagination) {
    if (pagination.limit !== undefined && pagination.limit !== null) variables.limit = pagination.limit;
    if (pagination.offset !== undefined && pagination.offset !== null) variables.offset = pagination.offset;
  }
  const data = await gql(query, variables);
  return data.sales;
}

export async function getSaleApi(id, config) {
  const query = `
    query GetSale($id: ID!) {
      sale(id: $id) {
        ${SALE_FIELDS}
      }
    }
  `;
  const data = config ? await gql(query, { id }, adminAxiosClient, config) : await gql(query, { id });
  return data.sale;
}

export async function createSaleFromQuoteApi(input) {
  const query = `
    mutation CreateSaleFromQuote($input: CreateSaleFromQuoteInput!) {
      createSaleFromQuote(input: $input) {
        id
        folio
        total
        status
      }
    }
  `;
  return withSalesInvalidation(async () => (await gql(query, { input })).createSaleFromQuote);
}

export async function toggleSalePortalApi(id, access, contact_id) {
  const query = `
    mutation ToggleSalePortal($id: ID!, $access: Boolean!, $contact_id: ID) {
      toggleSalePortal(id: $id, access: $access, contact_id: $contact_id)
    }
  `;
  return withSalesInvalidation(async () => (await gql(query, { id, access, contact_id })).toggleSalePortal);
}

export async function sendSaleEmailApi({ sale_id, contact_email, message, request_id }) {
  const query = `
    mutation SendSaleEmail($sale_id: ID!, $contact_email: String!, $message: String!, $request_id: String) {
      sendSaleEmail(sale_id: $sale_id, contact_email: $contact_email, message: $message, request_id: $request_id) {
        success
        message
        email_sent_at
        job_id
        delivery_status
      }
    }
  `;
  return withSalesInvalidation(() => withEmailIntent(JSON.stringify(["sale", sale_id, contact_email, message]), async (intentId) => {
    const data = await gql(query, { sale_id, contact_email, message, request_id: intentId });
    return data.sendSaleEmail;
  }, request_id));
}

export async function deleteSaleApi(id) {
  const query = `
    mutation DeleteSale($id: ID!) {
      deleteSale(id: $id)
    }
  `;
  return withSalesInvalidation(async () => (await gql(query, { id })).deleteSale);
}
