import {
  defaultFieldResolver, getArgumentValues, getNamedType, getVariableValues,
  GraphQLError, isListType, isNonNullType, isObjectType, Kind, visit,
} from "graphql";
import { collectFields, collectSubfields } from "graphql/execution/collectFields.js";

const stateKey = Symbol("graphql-result-budget");
const wrappedKey = Symbol("graphql-result-budget-installed");
export const DEFAULT_QUERY_LIMITS = Object.freeze({
  maxCost: 20_000_000,
  maxSelections: 1000,
  maxRootFields: 50,
  maxListItems: 5000,
  maxInputItems: 5000,
  maxInputDepth: 32,
  maxResolvedFields: 100_000,
  maxResponseBytes: 12 * 1024 * 1024,
  maxQueryBytes: 64 * 1024,
});
const expensiveFields = new Set(["generateQuotePdf", "sendQuoteEmail", "sendSaleEmail", "resolveQuoteRequest"]);
const pagedFields = new Set(["clients", "products", "quotes", "sales"]);

function budgetError(code, message, status = code === "QUERY_RESULT_LIMIT" ? 413 : 400) {
  return new GraphQLError(message, { extensions: { code, http: { status } } });
}

export function queryLimits(overrides = {}) {
  const limits = { ...DEFAULT_QUERY_LIMITS, ...overrides };
  for (const value of Object.values(limits)) {
    if (!Number.isSafeInteger(value) || value < 1) throw new Error("Invalid GraphQL budget configuration");
  }
  return limits;
}

export function graphqlDocumentGuard(overrides = {}) {
  const limits = queryLimits(overrides);
  return (req, res, next) => {
    const source = req.method === "GET" ? req.query?.query : req.body?.query;
    if (typeof source === "string" && Buffer.byteLength(source) > limits.maxQueryBytes) {
      return res.status(413).json({ errors: [budgetError("QUERY_COST_LIMIT", "GraphQL document exceeds the size limit.", 413).toJSON()] });
    }
    return next();
  };
}

function assertInputSize(value, limits, ancestors = new Set(), depth = 0) {
  if (!value || typeof value !== "object") return;
  if (depth > limits.maxInputDepth) throw budgetError("QUERY_INPUT_LIMIT", "GraphQL input exceeds the nesting limit.");
  if (ancestors.has(value)) throw budgetError("QUERY_INPUT_LIMIT", "Invalid GraphQL input.");
  if (Array.isArray(value) && value.length > limits.maxInputItems) {
    throw budgetError("QUERY_INPUT_LIMIT", "GraphQL input exceeds the item limit.");
  }
  ancestors.add(value);
  for (const item of Object.values(value)) assertInputSize(item, limits, ancestors, depth + 1);
  ancestors.delete(value);
}

function listMultiplier(parentType, fieldName, field, args, limits) {
  let type = field.type;
  if (isNonNullType(type)) type = type.ofType;
  if (!isListType(type)) return 1;
  if (parentType.name === "Mutation") {
    return Array.isArray(args.inputs) ? Math.max(1, args.inputs.length) : 50;
  }
  if (parentType.name === "Query") {
    if (pagedFields.has(fieldName) && args.limit != null) {
      return Math.min(100, args.limit > 0 ? args.limit : 50);
    }
    return limits.maxListItems;
  }
  return ["items", "price_history", "update_history"].includes(fieldName) ? 200 : 50;
}

export function assertQueryBudget({ schema, operation, document, variables = {}, limits: overrides = {} }) {
  const limits = queryLimits(overrides);
  for (const definition of operation.variableDefinitions || []) {
    assertInputSize(variables[definition.variable.name.value], limits);
  }
  const variableResult = getVariableValues(schema, operation.variableDefinitions || [], variables, { maxErrors: 50 });
  if (variableResult.errors) {
    const error = variableResult.errors[0];
    throw new GraphQLError(error.message, { nodes: error.nodes, originalError: error,
      extensions: { code: "BAD_USER_INPUT", http: { status: 400 } } });
  }
  const values = variableResult.coerced || {};
  assertInputSize(values, limits);
  const fragments = new Map(document.definitions.filter((node) => node.kind === Kind.FRAGMENT_DEFINITION)
    .map((node) => [node.name.value, node]));
  const root = operation.operation === "mutation" ? schema.getMutationType() : schema.getQueryType();
  const rootSelections = collectFields(schema, Object.fromEntries(fragments), values, root, operation.selectionSet);
  let selections = 0;
  const rootFields = rootSelections.size;
  if (rootFields > limits.maxRootFields) throw budgetError("QUERY_COST_LIMIT", "Too many GraphQL root fields.");
  const heavyFields = [...rootSelections.values()].filter((nodes) => expensiveFields.has(nodes[0].name.value)).length;
  if (heavyFields > 1) throw budgetError("QUERY_COST_LIMIT", "Only one document or email operation is allowed per request.");
  visit(document, {
    enter(node) {
      if (![Kind.FIELD, Kind.FRAGMENT_SPREAD, Kind.INLINE_FRAGMENT].includes(node.kind)) return;
      if (++selections > limits.maxSelections) throw budgetError("QUERY_COST_LIMIT", "GraphQL selection limit exceeded.");
      if (node.kind === Kind.FIELD && (node.alias?.value.length || 0) > 128) {
        throw budgetError("QUERY_COST_LIMIT", "GraphQL alias is too long.");
      }
    },
  });
  function costOf(fields, parentType, atRoot) {
    let cost = 0;
    for (const nodes of fields.values()) {
      const node = nodes[0];
      const field = parentType?.getFields?.()[node.name.value];
      if (!field) { cost++; continue; }
      const args = getArgumentValues(field, node, values);
      assertInputSize(args, limits);
      const multiplier = listMultiplier(parentType, node.name.value, field, args, limits);
      const childType = getNamedType(field.type);
      const children = isObjectType(childType)
        ? collectSubfields(schema, Object.fromEntries(fragments), values, childType, nodes) : new Map();
      const child = children.size ? costOf(children, childType, false) : 0;
      cost += 1 + multiplier * child + (atRoot && expensiveFields.has(node.name.value) ? 100_000 : 0);
      if (cost > limits.maxCost) throw budgetError("QUERY_COST_LIMIT", "GraphQL query exceeds the cost budget.");
    }
    return cost;
  }
  const cost = costOf(rootSelections, root, true);
  return { cost, selections, rootFields };
}

export function installResultBudgets(schema, overrides = {}) {
  if (schema[wrappedKey]) return;
  const limits = queryLimits(overrides);
  schema[wrappedKey] = true;
  for (const type of Object.values(schema.getTypeMap())) {
    if (type.name.startsWith("__") || !isObjectType(type)) continue;
    for (const field of Object.values(type.getFields())) {
      const resolve = field.resolve || defaultFieldResolver;
      field.resolve = function (source, args, context, info) {
        const state = context?.[stateKey];
        if (state?.failure) return null;
        const fail = (message) => {
          const error = budgetError("QUERY_RESULT_LIMIT", message);
          if (state) state.failure = error;
          throw error;
        };
        if (state && ++state.fields > limits.maxResolvedFields) {
          fail("GraphQL execution exceeds the field limit.");
        }
        const check = (result) => {
          if (state?.failure) return null;
          if (Array.isArray(result) && result.length > limits.maxListItems) {
            fail("GraphQL result exceeds the list limit. Request a smaller page.");
          }
          const type = getNamedType(info.returnType);
          if (state && result != null && isObjectType(type)) {
            // Reserve executable children before GraphQL expands a returned list.
            // GraphQL's own collector merges aliases/fragments and includes __typename.
            const children = collectSubfields(info.schema, info.fragments, info.variableValues, type, info.fieldNodes);
            const count = Array.isArray(result) ? result.filter((row) => row != null).length : 1;
            state.plannedFields += count * children.size;
            if (state.plannedFields > limits.maxResolvedFields) fail("GraphQL result exceeds the completion field limit.");
            for (const [name, nodes] of children) {
              state.bytes += count * (Buffer.byteLength(JSON.stringify(name)) + 2);
              if (nodes[0].name.value === "__typename") state.bytes += count * Buffer.byteLength(JSON.stringify(type.name));
            }
          }
          const leaves = Array.isArray(result) && !isObjectType(type) ? result : [result];
          for (const leaf of leaves) {
            if (["string", "number", "boolean"].includes(typeof leaf)) {
              if (typeof leaf === "string" && Buffer.byteLength(leaf) > limits.maxResponseBytes) {
                fail("GraphQL result exceeds the response size limit.");
              }
              const bytes = Buffer.byteLength(JSON.stringify(leaf));
              if (bytes > limits.maxResponseBytes) fail("GraphQL result exceeds the response size limit.");
              if (state) state.bytes += bytes;
            }
          }
          if (state?.bytes > limits.maxResponseBytes) fail("GraphQL execution exceeds the response size limit.");
          return result;
        };
        const result = resolve.call(this, source, args, context, info);
        // Returning the checked promise is essential: instrumentation callbacks
        // do not propagate asynchronous result errors to GraphQL execution.
        return result && typeof result.then === "function" ? result.then(check) : check(result);
      };
    }
  }
}

export function queryBudgetPlugin(overrides = {}) {
  const limits = queryLimits(overrides);
  return {
    async serverWillStart({ schema }) { installResultBudgets(schema, limits); },
    async requestDidStart() {
      return {
        async didResolveOperation({ schema, operation, document, source, request, contextValue }) {
          if (Buffer.byteLength(source || request.query || "") > limits.maxQueryBytes) {
            throw budgetError("QUERY_COST_LIMIT", "GraphQL document exceeds the size limit.", 413);
          }
          const { rootFields } = assertQueryBudget({ schema, operation, document, variables: request.variables, limits });
          contextValue[stateKey] = { fields: 0, plannedFields: rootFields, bytes: 0, failure: null };
        },
        async willSendResponse({ response, contextValue }) {
          if (response.body?.kind !== "single") return;
          const failure = contextValue?.[stateKey]?.failure;
          if (failure) {
            response.body.singleResult = { errors: [failure.toJSON()] };
            response.http.status = 413;
            return;
          }
          if (Buffer.byteLength(JSON.stringify(response.body.singleResult)) > limits.maxResponseBytes) {
            response.body.singleResult = { errors: [budgetError("QUERY_RESULT_LIMIT", "GraphQL response exceeds the size limit.").toJSON()] };
            response.http.status = 413;
          }
        },
      };
    },
  };
}
