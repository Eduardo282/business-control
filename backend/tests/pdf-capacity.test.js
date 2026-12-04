import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import puppeteer from "puppeteer";
import { createPdfWorkQueue } from "../src/services/pdf/pdfWorkQueue.js";
import { createPdfRenderer } from "../src/services/pdf/pdfRenderer.js";
import { renderHtmlToPdf, closePdfRenderer } from "../src/services/quotePdfGenerator.service.js";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function flush() { for (let i = 0; i < 30; i += 1) await Promise.resolve(); }

function browserDouble(options = {}) {
  const browser = new EventEmitter();
  const child = options.child || new EventEmitter();
  if (!options.child) {
    child.exitCode = null; child.signalCode = null;
    child.kill = (signal) => { child.signalCode = signal; child.emit("exit"); return true; };
  }
  browser.contexts = [];
  browser.closed = 0;
  browser.process = () => child;
  browser.close = async () => {
    browser.closed += 1;
    if (options.close) return options.close();
    child.exitCode = 0;
    child.emit("exit");
    browser.emit("disconnected");
  };
  browser.createBrowserContext = async () => {
    if (options.createContext) return options.createContext();
    const context = { closed: 0 };
    context.page = {
      async setContent(html, config) {
        context.html = html;
        context.contentOptions = config;
        return options.setContent?.();
      },
      async pdf(config) { context.pdfOptions = config; return options.pdf ? options.pdf(context) : Uint8Array.from([37, 80, 68, 70]); },
    };
    context.newPage = async () => options.newPage ? options.newPage(context) : context.page;
    context.close = async () => { context.closed += 1; return options.closeContext?.(); };
    browser.contexts.push(context);
    return context;
  };
  return browser;
}

test("PDF queue caps active and waiting work, preserves FIFO, and does not execute rejected tasks", async () => {
  const queue = createPdfWorkQueue({ concurrency: 2, maxQueue: 2 });
  const gates = Array.from({ length: 4 }, deferred);
  const starts = [];
  const jobs = gates.map((gate, index) => queue.run(() => { starts.push(index); return gate.promise; }));
  await flush();
  assert.deepEqual(starts, [0, 1]);
  assert.deepEqual(queue.stats(), { active: 2, queued: 2, accepting: true });
  await assert.rejects(queue.run(() => assert.fail("Full queue must reject")), { code: "PDF_BUSY" });
  gates[1].resolve("one");
  await flush();
  assert.deepEqual(starts, [0, 1, 2]);
  gates[0].resolve("zero");
  await flush();
  assert.deepEqual(starts, [0, 1, 2, 3]);
  gates[2].resolve("two"); gates[3].resolve("three");
  assert.deepEqual(await Promise.all(jobs), ["zero", "one", "two", "three"]);
});

test("expired queued PDFs never run later and do not release active slots", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const gate = deferred();
  const queue = createPdfWorkQueue({ concurrency: 1, maxQueue: 1, waitTimeoutMs: 100 });
  const active = queue.run(() => gate.promise);
  const waiting = assert.rejects(queue.run(() => assert.fail("Expired task ran")), { code: "PDF_BUSY" });
  t.mock.timers.tick(100);
  await waiting;
  assert.deepEqual(queue.stats(), { active: 1, queued: 0, accepting: true });
  gate.resolve(); await active; await flush();
  assert.equal(await queue.run(() => 42), 42);
});

test("queue recovers from throws/rejections and stop rejects only waiting and future work", async () => {
  const queue = createPdfWorkQueue({ concurrency: 1, maxQueue: 1 });
  await assert.rejects(queue.run(() => { throw new Error("failed"); }), /failed/);
  assert.equal(await queue.run(async () => 7), 7);
  await flush();
  const gate = deferred();
  const active = queue.run(() => gate.promise);
  const waiting = assert.rejects(queue.run(() => assert.fail()), { code: "PDF_UNAVAILABLE" });
  queue.stop();
  await waiting;
  await assert.rejects(queue.run(() => assert.fail()), { code: "PDF_UNAVAILABLE" });
  gate.resolve("finished"); assert.equal(await active, "finished");
});

test("invalid PDF capacity and timeout configuration fails early", () => {
  for (const options of [{ concurrency: 0 }, { concurrency: 1.5 }, { maxQueue: -1 }, { waitTimeoutMs: 0 }]) {
    assert.throws(() => createPdfWorkQueue(options));
  }
  assert.throws(() => createPdfRenderer());
  assert.throws(() => createPdfRenderer({ launchBrowser() {}, renderTimeoutMs: 0 }));
});

test("renderer reuses one browser but isolates and closes every job context", async () => {
  const browser = browserDouble();
  const launches = [];
  const renderer = createPdfRenderer({ launchBrowser: async (options) => { launches.push(options); return browser; } });
  const results = await Promise.all([renderer.render("first", { format: "A4" }), renderer.render("second", { format: "Letter" })]);
  assert.equal(launches.length, 1);
  assert.equal(launches[0].protocolTimeout, 30000);
  assert.ok(results.every(Buffer.isBuffer));
  assert.deepEqual(browser.contexts.map((context) => context.html), ["first", "second"]);
  assert.deepEqual(browser.contexts.map((context) => context.pdfOptions.format), ["A4", "Letter"]);
  assert.ok(browser.contexts.every((context) => context.closed === 1));
  await renderer.close();
  assert.equal(browser.closed, 1);
});

test("context cleanup holds the queue slot until it finishes", async () => {
  const cleanup = deferred();
  const browser = browserDouble({ closeContext: () => cleanup.promise });
  const renderer = createPdfRenderer({ launchBrowser: async () => browser, concurrency: 1 });
  const first = renderer.render("first");
  await flush();
  const second = renderer.render("second");
  await flush();
  assert.equal(browser.contexts.length, 1);
  assert.equal(renderer.stats().queued, 1);
  cleanup.resolve();
  await Promise.all([first, second]);
  assert.equal(browser.contexts.length, 2);
  await renderer.close();
});

test("content, print, and new-page failures close their context and preserve the cause", async () => {
  for (const phase of ["newPage", "setContent", "pdf"]) {
    const failure = new Error(phase);
    const browser = browserDouble({ [phase]: () => { throw failure; } });
    const renderer = createPdfRenderer({ launchBrowser: async () => browser });
    await assert.rejects(renderer.render("html"), (error) => error.code === "PDF_RENDER_FAILED" && error.cause === failure);
    assert.equal(browser.contexts[0].closed, 1);
    await renderer.close();
  }
});

test("launch failures stop retries when child termination cannot be confirmed", async () => {
  let calls = 0;
  const renderer = createPdfRenderer({ launchBrowser: async () => { calls += 1; throw new Error("launch failed"); } });
  await assert.rejects(renderer.render("html"), { code: "PDF_RENDER_FAILED" });
  await assert.rejects(renderer.render("retry"), { code: "PDF_UNAVAILABLE" });
  assert.equal(calls, 1);
  await assert.rejects(renderer.close(), { code: "PDF_UNAVAILABLE" });
});

test("a stale disconnect cannot discard a newer browser", async () => {
  const old = browserDouble();
  const replacement = browserDouble();
  let calls = 0;
  const renderer = createPdfRenderer({ launchBrowser: async () => {
    calls += 1;
    return calls === 1 ? old : replacement;
  } });
  await renderer.render("html");
  old.emit("disconnected");
  await renderer.render("new");
  old.emit("disconnected");
  await renderer.render("reuse");
  assert.equal(calls, 2);
  await renderer.close();
});

test("one total render deadline retires Chromium before capacity is reused", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const print = deferred();
  const browser = browserDouble({ pdf: () => print.promise });
  const replacement = browserDouble();
  let launches = 0;
  const renderer = createPdfRenderer({ launchBrowser: async () => ++launches === 1 ? browser : replacement,
    concurrency: 1, renderTimeoutMs: 100, cleanupTimeoutMs: 20 });
  const first = assert.rejects(renderer.render("stuck"), { code: "PDF_TIMEOUT" });
  await flush();
  const next = renderer.render("next");
  t.mock.timers.tick(100);
  await first;
  assert.equal(browser.closed, 1);
  assert.ok(Buffer.isBuffer(await next));
  print.reject(new Error("late failure"));
  await flush();
  await renderer.close();
});

test("a timeout during context creation cannot continue late rendering", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const creation = deferred();
  const browser = browserDouble({ createContext: () => creation.promise });
  const renderer = createPdfRenderer({ launchBrowser: async () => browser, renderTimeoutMs: 100, cleanupTimeoutMs: 20 });
  const job = assert.rejects(renderer.render("html"), { code: "PDF_TIMEOUT" });
  await flush();
  t.mock.timers.tick(100);
  await job;
  creation.resolve({ newPage: () => assert.fail("Cancelled job must not create a page") });
  await flush();
  assert.equal(browser.closed, 1);
  await renderer.close();
});

test("a stuck launcher disables new work and closes any browser that arrives late", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const launch = deferred();
  const browser = browserDouble();
  const renderer = createPdfRenderer({ launchBrowser: () => launch.promise, renderTimeoutMs: 100, cleanupTimeoutMs: 20 });
  const job = assert.rejects(renderer.render("html"), { code: "PDF_TIMEOUT" });
  await flush();
  t.mock.timers.tick(100);
  await flush();
  t.mock.timers.tick(20);
  await job;
  await assert.rejects(renderer.render("later"), { code: "PDF_UNAVAILABLE" });
  launch.resolve(browser);
  await flush();
  assert.equal(browser.contexts.length, 0);
  assert.equal(browser.closed, 1);
});

test("late-launch cleanup uses the owned child kill fallback", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const launch = deferred();
  const child = new EventEmitter();
  child.exitCode = null; child.signalCode = null;
  let kills = 0;
  child.kill = () => { kills += 1; child.signalCode = "SIGKILL"; child.emit("exit"); return true; };
  const browser = browserDouble({ child, close: async () => { throw new Error("close failed"); } });
  const renderer = createPdfRenderer({ launchBrowser: () => launch.promise, renderTimeoutMs: 100, cleanupTimeoutMs: 20 });
  const job = assert.rejects(renderer.render("html"), { code: "PDF_TIMEOUT" });
  await flush(); t.mock.timers.tick(100); await flush(); t.mock.timers.tick(20);
  await job;
  launch.resolve(browser);
  await flush();
  await renderer.close();
  assert.equal(kills, 1);
  assert.equal(browser.contexts.length, 0);
});

test("an expired retirement waiter cannot launch a replacement browser", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const closure = deferred();
  const browser = browserDouble({ close: () => closure.promise });
  let launches = 0;
  const renderer = createPdfRenderer({ launchBrowser: async () => { launches += 1; return browser; },
    renderTimeoutMs: 100, cleanupTimeoutMs: 500 });
  await renderer.render("warmup");
  await flush();
  browser.emit("disconnected");
  const job = assert.rejects(renderer.render("waiting"), { code: "PDF_TIMEOUT" });
  await flush(); t.mock.timers.tick(100); await job;
  closure.resolve(); await flush();
  assert.equal(launches, 1);
  assert.equal(renderer.stats().active, 0);
  await renderer.close();
});

test("a stalled page creation cannot write HTML after the job is cancelled", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const page = deferred();
  const browser = browserDouble({ newPage: () => page.promise });
  const renderer = createPdfRenderer({ launchBrowser: async () => browser, renderTimeoutMs: 100, cleanupTimeoutMs: 20 });
  const job = assert.rejects(renderer.render("html"), { code: "PDF_TIMEOUT" });
  await flush();
  t.mock.timers.tick(100);
  await job;
  page.resolve({ setContent: () => assert.fail("Cancelled job wrote HTML") });
  await flush();
  assert.equal(browser.closed, 1);
});

test("failed context cleanup retires the browser without discarding a valid PDF", async () => {
  const browser = browserDouble({ closeContext: async () => { throw new Error("context close failed"); } });
  const renderer = createPdfRenderer({ launchBrowser: async () => browser });
  assert.ok(Buffer.isBuffer(await renderer.render("html")));
  assert.equal(browser.closed, 1);
  await renderer.close();
});

test("failed graceful close kills only the owned Chromium child and confirms its exit", async () => {
  const child = new EventEmitter();
  child.exitCode = null; child.signalCode = null;
  child.kill = (signal) => { assert.equal(signal, "SIGKILL"); child.signalCode = signal; child.emit("exit"); return true; };
  const browser = browserDouble({ child, closeContext: async () => { throw new Error("close failed"); },
    close: async () => { throw new Error("browser close failed"); } });
  const renderer = createPdfRenderer({ launchBrowser: async () => browser });
  assert.ok(Buffer.isBuffer(await renderer.render("html")));
  assert.equal(child.listenerCount("exit"), 0);
  await renderer.close();
});

test("unconfirmed browser termination stops waiting and future jobs", async () => {
  const child = new EventEmitter();
  child.exitCode = null; child.signalCode = null; child.kill = () => false;
  const browser = browserDouble({ child, closeContext: async () => { throw new Error("close failed"); },
    close: async () => { throw new Error("close failed"); } });
  const renderer = createPdfRenderer({ launchBrowser: async () => browser, concurrency: 1 });
  const first = assert.rejects(renderer.render("first"), { code: "PDF_UNAVAILABLE" });
  const second = assert.rejects(renderer.render("second"), { code: "PDF_UNAVAILABLE" });
  await Promise.all([first, second]);
  await assert.rejects(renderer.render("third"), { code: "PDF_UNAVAILABLE" });
  assert.equal(renderer.stats().accepting, false);
});

test("shutdown retries must confirm child exit even when repeated browser close resolves", async () => {
  const child = new EventEmitter();
  child.exitCode = null; child.signalCode = null;
  let kills = 0;
  child.kill = () => {
    kills += 1;
    if (kills < 3) return false;
    child.signalCode = "SIGKILL"; child.emit("exit"); return true;
  };
  let closes = 0;
  const browser = browserDouble({ child,
    closeContext: async () => { throw new Error("context close failed"); },
    close: async () => { if (++closes === 1) throw new Error("first close failed"); },
  });
  const renderer = createPdfRenderer({ launchBrowser: async () => browser });
  await assert.rejects(renderer.render("html"), { code: "PDF_UNAVAILABLE" });
  await assert.rejects(renderer.close(), /Could not stop/);
  assert.equal(child.signalCode, null);
  await renderer.close();
  assert.equal(kills, 3);
  assert.equal(child.signalCode, "SIGKILL");
});

test("concurrent shutdown retries share one disposal attempt", async () => {
  const retry = deferred();
  const child = new EventEmitter();
  child.exitCode = null; child.signalCode = null;
  let kills = 0;
  child.kill = () => {
    if (++kills === 1) return false;
    child.signalCode = "SIGKILL"; child.emit("exit"); return true;
  };
  let closes = 0;
  const browser = browserDouble({ child,
    closeContext: async () => { throw new Error("context close failed"); },
    close: async () => {
      if (++closes === 1) throw new Error("first close failed");
      return retry.promise;
    },
  });
  const renderer = createPdfRenderer({ launchBrowser: async () => browser });
  await assert.rejects(renderer.render("html"), { code: "PDF_UNAVAILABLE" });
  const shutdowns = [renderer.close(), renderer.close()];
  await flush();
  const attemptsWhilePending = closes;
  retry.resolve();
  await Promise.all(shutdowns);
  assert.equal(attemptsWhilePending, 2);
  assert.equal(kills, 2);
});

test("public PDF facade preserves layout options, HTML and Buffer result", async () => {
  const browser = browserDouble();
  const stub = mock.method(puppeteer, "launch", async () => browser);
  try {
    const result = await renderHtmlToPdf("<html>same content</html>", { folio: "ABC123", format: "Letter", printBackground: false });
    assert.ok(Buffer.isBuffer(result));
    const context = browser.contexts[0];
    assert.equal(context.html, "<html>same content</html>");
    assert.deepEqual(context.contentOptions, { waitUntil: "domcontentloaded", timeout: 30000 });
    assert.deepEqual(context.pdfOptions.margin, { top: "106px", bottom: "80px", left: "0", right: "0" });
    assert.equal(context.pdfOptions.format, "Letter");
    assert.equal(context.pdfOptions.printBackground, false);
    assert.equal(context.pdfOptions.displayHeaderFooter, true);
    assert.match(context.pdfOptions.headerTemplate, /Business Control/);
    assert.match(context.pdfOptions.headerTemplate, /ABC123/);
    assert.match(context.pdfOptions.footerTemplate, /pageNumber/);
    assert.match(context.pdfOptions.footerTemplate, /totalPages/);
  } finally { await closePdfRenderer(); stub.mock.restore(); }
});
