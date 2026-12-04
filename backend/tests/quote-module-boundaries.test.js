import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

import * as quoteActions from "../src/modules/quotes/quoteActions.js";

const quotesDir = new URL("../src/modules/quotes/", import.meta.url);

function sources(folder) {
  const dir = new URL(`${folder}/`, quotesDir);
  return readdirSync(dir)
    .filter((name) => name.endsWith(".js"))
    .map((name) => ({ name: `${folder}/${name}`, code: readFileSync(new URL(name, dir), "utf8") }));
}

function importSpecifiers(code) {
  return [...code.matchAll(/(?:from\s+|import\s*\(\s*)["']([^"']+)["']/g)].map((match) => match[1]);
}

test("quoteActions keeps the public action contract", () => {
  const contract = [
    "acceptPortalQuoteAction", "assertGenericQuoteStatusUpdateAllowed", "deletePortalQuoteAction",
    "deleteQuoteAction", "dismissAllQuoteNotificationsAction", "dismissQuoteNotificationAction",
    "generateQuotePdfAction", "getPendingQuoteRequestsCountAction", "getQuoteAction",
    "getQuoteItemsAction", "getUnreadQuoteRequestsAction", "listPortalQuotesAction",
    "listQuotesAction", "listQuotesByClientAction", "listQuotesByUserAction",
    "markQuoteNotificationReadAction", "registerQuoteAction", "rejectPortalQuoteAction",
    "rejectQuoteAction", "requestQuoteAction", "resolveQuoteRequestAction",
    "sendQuoteEmailAction", "toggleQuotePortalAction", "updatePortalQuoteRequestAction",
    "updateQuoteStatusAction", "VALID_ADMIN_QUOTE_STATUSES",
  ];
  assert.deepEqual(Object.keys(quoteActions).sort(), [...contract].sort());
  for (const name of contract) assert.ok(quoteActions[name], `${name} must be exported`);
});

test("quoteActions is only a composition root: no SQL or transaction handling", () => {
  const code = readFileSync(new URL("quoteActions.js", quotesDir), "utf8");
  assert.doesNotMatch(code, /beginTransaction|\.commit\(|\.rollback\(|SELECT\s|INSERT\s/i);
  assert.ok(code.split("\n").length < 150, "move logic into application use cases");
});

test("domain modules import only domain or pure code", () => {
  for (const { name, code } of sources("domain")) {
    for (const specifier of importSpecifiers(code)) {
      assert.doesNotMatch(
        specifier,
        /repositories|services|config|graphql|middlewares|infrastructure|application|^\.\.\/[^/]+\.js$/,
        `${name} must not import ${specifier}`,
      );
    }
    assert.doesNotMatch(code, /import\s*\(/, `${name} must not use dynamic imports`);
  }
});

test("application modules receive infrastructure by injection", () => {
  for (const { name, code } of sources("application")) {
    for (const specifier of importSpecifiers(code)) {
      assert.doesNotMatch(
        specifier,
        /repositories|services|config|graphql|middlewares|infrastructure|^\.\.\/[^/]+\.js$/,
        `${name} must not import ${specifier}`,
      );
    }
    assert.doesNotMatch(code, /import\s*\(/, `${name} must not use dynamic imports`);
  }
});

test("no module outside the quotes composition imports a use case directly", () => {
  const resolvers = ["query/quotes.query.js", "mutation/quotes.mutation.js"];
  for (const file of resolvers) {
    const code = readFileSync(new URL(`../src/graphql/resolvers/${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(code, /quotes\/application\//, `${file} must go through quoteActions.js`);
  }
});
