import { GraphQLError } from "graphql";
import { PdfWorkError } from "../services/pdf/pdfErrors.js";

export async function withPdfErrors(operation) {
  try { return await operation(); }
  catch (error) {
    if (!(error instanceof PdfWorkError)) throw error;
    throw new GraphQLError(error.message, { extensions: { code: error.code } });
  }
}
