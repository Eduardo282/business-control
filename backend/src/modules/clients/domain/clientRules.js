export function unwrapId(idOrObj) {
  return typeof idOrObj === "object" && idOrObj !== null ? idOrObj.id : idOrObj;
}

export function unwrapSearchQuery(params) {
  return typeof params === "string" ? params : params?.q;
}

export function unwrapClientUpdate(idOrObj, inputObj) {
  const wrapped = typeof idOrObj === "object" && idOrObj !== null && !inputObj;
  return {
    id: wrapped ? idOrObj.id : idOrObj,
    input: wrapped ? idOrObj.input : inputObj,
  };
}

/** Optional contact fields are stored as NULL when empty (falsy), as the create contract requires. */
export function buildClientCreateRecord(input) {
  return {
    business_name: input.business_name,
    rfc: input.rfc || null,
    email1: input.email1 || null,
    email2: input.email2 || null,
    celular: input.celular || null,
    telefono: input.telefono || null,
    codigo_postal: input.codigo_postal || null,
    ciudad: input.ciudad || null,
  };
}

/** Update only nullishes missing fields, so empty strings are preserved. */
export function buildClientUpdateRecord(input) {
  return {
    business_name: input.business_name,
    rfc: input.rfc ?? null,
    email1: input.email1 ?? null,
    email2: input.email2 ?? null,
    celular: input.celular ?? null,
    telefono: input.telefono ?? null,
    codigo_postal: input.codigo_postal ?? null,
    ciudad: input.ciudad ?? null,
  };
}
