import { createApiClient } from "../services/createApiClient";

export const adminAxiosClient = createApiClient({ kind: "admin" });
