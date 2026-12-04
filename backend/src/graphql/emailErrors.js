import { GraphQLError } from "graphql";
import { EmailDeliveryError } from "../errors/emailErrors.js";

export async function withEmailErrors(operation) {
  try { return await operation(); }
  catch (error) {
    if (!(error instanceof EmailDeliveryError)) throw error;
    throw new GraphQLError(error.message, { extensions: { code: error.code } });
  }
}
