import { beforeEach, expect, it, vi } from "vitest";
const { gql } = vi.hoisted(() => ({ gql: vi.fn() }));
vi.mock("../utils/graphqlClient", () => ({ gql }));
import { emailNotice, withEmailIntent } from "./email.api";

beforeEach(() => gql.mockReset());

it("pending delivery is a warning even when legacy success is false", () => {
  for (const delivery_status of ["queued", "preparing", "sending", "uncertain"]) {
    expect(emailNotice({ success: false, delivery_status, email_sent_at: null }).type).toBe("warning");
  }
  expect(emailNotice({ delivery_status: "failed" }).type).toBe("error");
  expect(emailNotice({ success: true, delivery_status: "accepted", email_sent_at: null }).type).toBe("warning");
});

it("lost HTTP response retains the intent and queued receipts are queried instead of resubmitted", async () => {
  const send = vi.fn().mockRejectedValueOnce(new Error("network lost"))
    .mockResolvedValueOnce({ success: false, job_id: "pending-job", delivery_status: "queued" });
  await expect(withEmailIntent("network-recovery-test", send)).rejects.toThrow("network lost");
  await withEmailIntent("network-recovery-test", send);
  expect(send.mock.calls[0][0]).toBe(send.mock.calls[1][0]);
  gql.mockResolvedValue({ emailDelivery: { success: false, job_id: "pending-job", delivery_status: "sending" } });
  await withEmailIntent("network-recovery-test", send);
  expect(send).toHaveBeenCalledTimes(2);
  expect(gql.mock.calls[0][1]).toEqual({ job_id: "pending-job" });
});

it("reconciled acceptance permits a later intentional resend while uncertain delivery stays fenced", async () => {
  const send = vi.fn().mockResolvedValue({ success: false, job_id: "uncertain-job", delivery_status: "uncertain" });
  await withEmailIntent("manual-resend-test", send);
  gql.mockResolvedValueOnce({ emailDelivery: { success: false, job_id: "uncertain-job", delivery_status: "uncertain" } });
  await withEmailIntent("manual-resend-test", send);
  expect(send).toHaveBeenCalledOnce();
  gql.mockResolvedValueOnce({ emailDelivery: { success: true, job_id: "uncertain-job", delivery_status: "accepted", email_sent_at: "2026-09-30T00:00:00Z" } });
  await withEmailIntent("manual-resend-test", send);
  send.mockResolvedValueOnce({ success: false, job_id: "new-job", delivery_status: "queued" });
  await withEmailIntent("manual-resend-test", send);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[0][0]).not.toBe(send.mock.calls[1][0]);
});
