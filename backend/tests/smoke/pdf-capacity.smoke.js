// Explicit local Chromium check: no database, SMTP, remote HTML or .env loading.
import assert from "node:assert/strict";
import puppeteer from "puppeteer";
import { buildQuotePdfHtml } from "../../src/services/quotePdfTemplate.service.js";
import { renderHtmlToPdf, closePdfRenderer } from "../../src/services/quotePdfGenerator.service.js";

let launches = 0;
let active = 0;
let peak = 0;
const originalLaunch = puppeteer.launch.bind(puppeteer);
puppeteer.launch = async (options) => {
  launches += 1;
  const browser = await originalLaunch(options);
  const createContext = browser.createBrowserContext.bind(browser);
  browser.createBrowserContext = async () => {
    const context = await createContext();
    active += 1; peak = Math.max(peak, active);
    const close = context.close.bind(context);
    context.close = async () => { try { await close(); } finally { active -= 1; } };
    return context;
  };
  return browser;
};

try {
  const html = buildQuotePdfHtml({ id: 1, folio: "TEST-PDF", client: { business_name: "PDF smoke test" },
    user: { full_name: "Test User" }, items: [{ product_name: "Test product", quantity: 2, unit_price: 100, base_unit_price: 100, discount: 0 }] });
  await renderHtmlToPdf(html, { folio: "TEST-PDF" });
  peak = 0;
  const results = await Promise.all(Array.from({ length: 6 }, (_, index) => renderHtmlToPdf(html, { folio: `TEST-${index}` })));
  for (const pdf of results) {
    assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
    assert.ok(pdf.length > 1000);
  }
  assert.equal(launches, 1);
  assert.equal(peak, 2);
  assert.equal(active, 0);
  console.log(JSON.stringify({ generated: results.length, browserLaunches: launches, peakContexts: peak, remainingContexts: active }));
} finally {
  await closePdfRenderer();
  puppeteer.launch = originalLaunch;
}
