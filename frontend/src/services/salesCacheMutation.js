import { getSessionSnapshot, isCurrentSession } from "./session";
import { invalidateSalesResources } from "./sessionQueryCache";

export async function withSalesInvalidation(work, { input, fields, summaryFields, detailOnly = false, kind } = {}) {
  const snapshots = [getSessionSnapshot("admin"), getSessionSnapshot("portal")];
  const origin = snapshots.find((snapshot) => snapshot.kind ===
    (kind || (window.location.pathname.startsWith("/portal") ? "portal" : "admin")));
  const relevant = !fields || Object.keys(input || {}).some((field) => fields.includes(field));
  const result = await work();
  if (result && relevant && origin.sessionId && isCurrentSession(origin)) {
    await Promise.all(snapshots.filter(isCurrentSession).map((snapshot) =>
      invalidateSalesResources(snapshot, {
        detailOnly: detailOnly || Boolean(summaryFields && !Object.keys(input || {}).some((field) => summaryFields.includes(field))),
      })));
  }
  return result;
}
