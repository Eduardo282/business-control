import { beforeEach, describe, expect, it, vi } from "vitest";

const { gqlMock } = vi.hoisted(() => ({
  gqlMock: vi.fn(),
}));

vi.mock("../utils/graphqlClient", () => ({
  gql: gqlMock,
}));

import {
  getQuoteApi,
  listQuotesApi,
  sendQuoteEmailApi,
} from "./quotes.api.js";

describe("listQuotesApi", () => {
  beforeEach(() => {
    gqlMock.mockReset();
  });

  it("requests the item discount used by the sale detail", async () => {
    gqlMock.mockResolvedValue({ quotes: [] });

    await listQuotesApi();

    const [query] = gqlMock.mock.calls[0];
    expect(query).toMatch(/items\s*{[\s\S]*\bdiscount\b[\s\S]*}/);
  });

  it("requests the persisted email delivery timestamp", async () => {
    gqlMock.mockResolvedValue({ quote: { id: "42" } });

    await getQuoteApi("42");

    const [query] = gqlMock.mock.calls[0];
    expect(query).toMatch(/\bemail_sent_at\b/);
  });

  it("only requests company contacts for the backoffice view", async () => {
    gqlMock.mockResolvedValue({ quote: { id: "42" } });

    await getQuoteApi("42");
    await getQuoteApi("42", { portal: true });

    const [adminQuery] = gqlMock.mock.calls[0];
    const [portalQuery] = gqlMock.mock.calls[1];
    expect(adminQuery).toMatch(/\bcontacts\s*{/);
    expect(portalQuery).not.toMatch(/\bcontacts\b/);
    expect(portalQuery).toMatch(/\bcontact\s*{/);
  });

  it("returns the persisted email delivery timestamp after sending", async () => {
    gqlMock.mockResolvedValue({
      sendQuoteEmail: {
        success: true,
        message: "Correo enviado correctamente.",
        email_sent_at: "2026-06-14T00:00:00.000Z",
      },
    });

    const result = await sendQuoteEmailApi({
      quote_id: "42",
      contact_email: "contact@example.com",
      message: "Cotización adjunta",
    });

    const [query] = gqlMock.mock.calls[0];
    expect(query).toMatch(/\bemail_sent_at\b/);
    expect(result.email_sent_at).toBe("2026-06-14T00:00:00.000Z");
  });

  it("preserves accepted-but-unrecorded warnings and null timestamps", async () => {
    const receipt = { success: true, email_sent_at: null, message: "Accepted, recording failed; do not resend." };
    gqlMock.mockResolvedValue({ sendQuoteEmail: receipt });
    expect(await sendQuoteEmailApi({ quote_id: "42", contact_email: "contact@example.com", message: "text" })).toBe(receipt);
  });

  it("reports lost HTTP responses as unconfirmed without retrying the mutation", async () => {
    const failure = Object.assign(new Error("timeout"), { code: "NETWORK_ERROR" });
    gqlMock.mockRejectedValue(failure);
    await expect(sendQuoteEmailApi({ quote_id: "42", contact_email: "contact@example.com", message: "text" }))
      .rejects.toMatchObject({ code: "EMAIL_UNCONFIRMED", cause: failure, message: expect.stringMatching(/duplicados/) });
    expect(gqlMock).toHaveBeenCalledOnce();
  });

  it("preserves server rejection codes without retrying the mutation", async () => {
    const failure = Object.assign(new Error("Rejected"), { code: "EMAIL_REJECTED" });
    gqlMock.mockRejectedValue(failure);
    await expect(sendQuoteEmailApi({ quote_id: "42", contact_email: "contact@example.com", message: "text" })).rejects.toBe(failure);
    expect(gqlMock).toHaveBeenCalledOnce();
  });
});
