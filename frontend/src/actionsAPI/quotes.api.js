import { gql } from "../utils/graphqlClient";
import { withEmailIntent } from "./email.api";
import { adminAxiosClient } from "./adminAxiosClient";
import { withSalesInvalidation } from "../services/salesCacheMutation";

export const listQuotesApi = async (pagination = {}) => {
  const hasPagination = pagination.limit !== undefined || pagination.offset !== undefined;
  const query = hasPagination
    ? `
      query ListQuotes($limit: Int, $offset: Int) {
        quotes(limit: $limit, offset: $offset) {
          id
          folio
          created_at
          total
          status
          is_registered
          registered_at
          email_sent_at
          is_sent_to_client_portal
          client {
            id
            business_name
          }
          user {
            full_name
          }
          contact {
            id
            full_name
            email
          }
          items {
            id
            quantity
            discount
            total
            product {
              id
              folio
              name
              category
              product_type
            }
          }
        }
      }
    `
    : `
      query {
        quotes {
          id
          folio
          created_at
          total
          status
          is_registered
          registered_at
          email_sent_at
          is_sent_to_client_portal
          client {
            id
            business_name
          }
          user {
            full_name
          }
          contact {
            id
            full_name
            email
          }
          items {
            id
            quantity
            discount
            total
            product {
              id
              folio
              name
              category
              product_type
            }
          }
        }
      }
    `;
  const variables = {};
  if (hasPagination) {
    if (pagination.limit !== undefined && pagination.limit !== null) variables.limit = pagination.limit;
    if (pagination.offset !== undefined && pagination.offset !== null) variables.offset = pagination.offset;
  }
  const data = await gql(query, variables);
  return data.quotes;
};

// Portal viewers must never receive other contacts of the same company.
const QUOTE_CLIENT_CONTACTS_FIELDS = `
          contacts {
            id
            full_name
            email
            has_portal_access
          }`;

export const getQuoteApi = async (id, { portal = false } = {}) => {
  const query = `
    query GetQuote($id: ID!) {
      quote(id: $id) {
        id
        folio
        created_at
        total
        status
        is_registered
        registered_at
        email_sent_at
        notes
        is_sent_to_client_portal
        client {
          id
          business_name
          rfc
          address${portal ? "" : QUOTE_CLIENT_CONTACTS_FIELDS}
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
      }
    }
  `;
  const data = await gql(query, { id });
  return data.quote;
};

export const createQuoteApi = async (input) => {
  const query = `
    mutation CreateQuote($input: CreateQuoteInput!) {
      createQuote(input: $input) {
        id
        folio
        total
        status
        is_registered
        registered_at
        email_sent_at
        is_sent_to_client_portal
      }
    }
  `;
  const data = await gql(query, { input });
  return data.createQuote;
};
export const resolveQuoteRequestApi = async (requestId, input) => {
  const query = `
    mutation ResolveQuoterequest($requestId: ID!, $input: CreateQuoteInput!) {
      resolveQuoteRequest(requestId: $requestId, input: $input) {
        id
        folio
        total
        status
        is_registered
        registered_at
        email_sent_at
        is_sent_to_client_portal
      }
    }
  `;
  return withSalesInvalidation(async () => (await gql(query, { requestId, input })).resolveQuoteRequest,
    { input, fields: ["folio"] });
};
export const deleteQuoteApi = async (id) => {
  const query = `
    mutation DeleteQuote($id: ID!) {
      deleteQuote(id: $id)
    }
  `;
  return withSalesInvalidation(async () => (await gql(query, { id })).deleteQuote);
};

export const rejectQuoteApi = async (id) => {
  const query = `
    mutation RejectQuote($id: ID!) {
      rejectQuote(id: $id)
    }
  `;
  const data = await gql(query, { id });
  return data.rejectQuote;
};

export const updateQuoteStatusApi = async (id, status) => {
  const query = `
    mutation UpdateQuoteStatus($id: ID!, $status: String!) {
      updateQuoteStatus(id: $id, status: $status) {
        id
        status
      }
    }
  `;
  const data = await gql(query, { id, status });
  return data.updateQuoteStatus;
};

export const registerQuoteApi = async (id) => {
  const query = `
    mutation RegisterQuote($id: ID!) {
      registerQuote(id: $id) {
        id
        status
        is_registered
        registered_at
        is_sent_to_client_portal
      }
    }
  `;
  const data = await gql(query, { id });
  return data.registerQuote;
};

export const getPendingQuoteRequestsCountApi = async () => {
  const query = `
    query {
      pendingQuoteRequestsCount
    }
  `;
  try {
    const data = await gql(query);
    return data?.pendingQuoteRequestsCount || 0;
  } catch {
    return 0;
  }
};

export const getUnreadQuoteRequestsApi = async () => {
  const query = `
    query {
      unreadQuoteRequests {
        id
        created_at
        status
        portal_responded_at
        notification_read
        contact {
          id
          full_name
        }
        client {
          business_name
        }
      }
    }
  `;
  const data = await gql(query, {}, adminAxiosClient);
  return data.unreadQuoteRequests;
};

export const markQuoteNotificationReadApi = async (id) => {
  const query = `
    mutation($id: ID!) {
      markQuoteNotificationRead(id: $id)
    }
  `;
  const data = await gql(query, { id });
  return data.markQuoteNotificationRead;
};

export const dismissQuoteNotificationApi = async (id) => {
  const query = `
    mutation($id: ID!) {
      dismissQuoteNotification(id: $id)
    }
  `;
  const data = await gql(query, { id });
  return data.dismissQuoteNotification;
};

export const dismissAllQuoteNotificationsApi = async () => {
  const query = `
    mutation {
      dismissAllQuoteNotifications
    }
  `;
  const data = await gql(query);
  return data.dismissAllQuoteNotifications;
};

export const sendQuoteEmailApi = async ({
  quote_id,
  contact_email,
  message,
  request_id,
}) => {
  const query = `
    mutation SendEmail($quote_id: ID!, $contact_email: String!, $message: String!, $request_id: String) {
      sendQuoteEmail(quote_id: $quote_id, contact_email: $contact_email, message: $message, request_id: $request_id) {
        success
        message
        email_sent_at
        job_id
        delivery_status
      }
    }
  `;
  try {
    return await withEmailIntent(JSON.stringify(["quote", quote_id, contact_email, message]), async (intentId) => {
      const data = await gql(query, { quote_id, contact_email, message, request_id: intentId });
      return data.sendQuoteEmail;
    }, request_id);
  } catch (cause) {
    if (cause.code !== "NETWORK_ERROR") throw cause;
    // A lost HTTP response does not prove that SMTP rejected the message.
    const error = new Error("No se pudo confirmar el envío. Revisa el correo del destinatario antes de intentar de nuevo para evitar duplicados.", { cause });
    error.code = "EMAIL_UNCONFIRMED";
    throw error;
  }
};

export const toggleQuotePortalApi = async (id, access, contact_id) => {
  const query = `
    mutation TogglePortal($id: ID!, $access: Boolean!, $contact_id: ID) {
      toggleQuotePortal(id: $id, access: $access, contact_id: $contact_id)
    }
  `;
  const data = await gql(query, { id, access, contact_id });
  return data.toggleQuotePortal;
};

export const generateQuotePdfApi = async (quote_id) => {
  const query = `
    query GenerateQuotePdf($quote_id: ID!) {
      generateQuotePdf(quote_id: $quote_id)
    }
  `;
  const data = await gql(query, { quote_id });
  return data.generateQuotePdf;
};
