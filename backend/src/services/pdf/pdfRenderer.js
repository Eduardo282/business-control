import { PdfWorkError } from "./pdfErrors.js";
import { createPdfWorkQueue } from "./pdfWorkQueue.js";

// A timeout does not cancel a Promise. Callers must close its Chromium resources.
async function within(promise, milliseconds) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new PdfWorkError("PDF_TIMEOUT")), milliseconds);
    })]);
  } finally { clearTimeout(timer); }
}

async function killOwnedBrowser(browser, timeoutMs) {
  const child = browser.process();
  if (!child) throw new Error("Cannot confirm ownership of the PDF browser process");
  if (child.exitCode !== null || child.signalCode !== null) return;
  let onExit;
  const exited = new Promise((resolve) => { onExit = resolve; child.once("exit", onExit); });
  try {
    if (!child.kill("SIGKILL")) throw new Error("Could not stop the PDF browser process");
    await within(exited, timeoutMs);
  } finally { child.off("exit", onExit); }
}

export function createPdfRenderer({
  launchBrowser, concurrency = 2, maxQueue = 8, waitTimeoutMs = 5000,
  renderTimeoutMs = 30000, cleanupTimeoutMs = 5000,
} = {}) {
  if (typeof launchBrowser !== "function") throw new Error("PDF browser launcher is required");
  for (const duration of [renderTimeoutMs, cleanupTimeoutMs]) {
    if (!Number.isSafeInteger(duration) || duration < 1) throw new Error("Invalid PDF renderer timeout");
  }
  const queue = createPdfWorkQueue({ concurrency, maxQueue, waitTimeoutMs });
  const owned = new Set();
  let current;
  let unavailable;

  function stop(cause) {
    unavailable = new PdfWorkError("PDF_UNAVAILABLE", cause);
    queue.stop(unavailable);
    return unavailable;
  }

  async function dispose(record, browser) {
    if (record.cleaned) return;
    if (record.disposing) return record.disposing;
    record.disposing = (async () => {
      try { await within(browser.close(), cleanupTimeoutMs); }
      catch { /* Confirm termination below even when Puppeteer's close callback fails. */ }
      // A repeated close may be a no-op; only the child exit confirms cleanup.
      await killOwnedBrowser(browser, cleanupTimeoutMs);
      record.cleaned = true;
      owned.delete(record);
    })();
    try { await record.disposing; }
    finally { record.disposing = undefined; }
  }

  async function retire(record) {
    if (record.retiring) return record.retiring;
    record.retiring = (async () => {
      try {
        const browser = await within(record.promise, cleanupTimeoutMs);
        await dispose(record, browser);
      } catch (cause) {
        const error = stop(cause);
        if (!record.browser && !record.launchFailed) {
          // Keep ownership: late launch cleanup needs the same bounded kill fallback.
          record.lateCleanup = record.promise.then((browser) => dispose(record, browser));
          record.lateCleanup.catch(stop);
        }
        throw error;
      } finally {
        if (current === record) current = undefined;
      }
    })();
    return record.retiring;
  }

  async function getBrowserRecord(assertActive) {
    if (current?.retiring) await current.retiring;
    assertActive();
    if (unavailable) throw unavailable;
    if (!current) {
      const record = {};
      owned.add(record);
      record.promise = Promise.resolve().then(() => launchBrowser({
        headless: "new",
        timeout: renderTimeoutMs,
        protocolTimeout: renderTimeoutMs,
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
      })).then((browser) => {
        record.browser = browser;
        browser.on("disconnected", () => {
          if (current === record && !record.retiring) retire(record).catch(() => {});
        });
        return browser;
      }).catch((error) => {
        record.launchFailed = true;
        // Puppeteer may reject before its post-spawn cleanup finishes.
        stop(error);
        throw error;
      });
      current = record;
    }
    return current;
  }

  async function render(html, pdfOptions) {
    let record;
    let context;
    let cancelled = false;
    let result;
    let failure;
    const assertActive = () => { if (cancelled) throw new PdfWorkError("PDF_TIMEOUT"); };
    const work = (async () => {
      record = await getBrowserRecord(assertActive);
      const browser = await record.promise;
      assertActive();
      context = await browser.createBrowserContext();
      assertActive();
      const page = await context.newPage();
      assertActive();
      await page.setContent(html, { waitUntil: "domcontentloaded", timeout: renderTimeoutMs });
      assertActive();
      return page.pdf({ ...pdfOptions, timeout: renderTimeoutMs });
    })();
    try { result = Buffer.from(await within(work, renderTimeoutMs)); }
    catch (cause) {
      failure = cause instanceof PdfWorkError ? cause
        : new PdfWorkError(cause.name === "TimeoutError" ? "PDF_TIMEOUT" : "PDF_RENDER_FAILED", cause);
    }
    cancelled = true;
    try {
      if (record && !record.launchFailed && (failure?.code === "PDF_TIMEOUT" || !context)) await retire(record);
      else if (context) {
        try { await within(context.close(), cleanupTimeoutMs); }
        catch { await retire(record); }
      }
    } catch (cleanupError) { failure ||= cleanupError; }
    if (failure) throw failure;
    return result;
  }

  return {
    render: (html, options = {}) => queue.run(() => render(html, options)),
    stats: queue.stats,
    async close() {
      stop();
      let failure;
      for (const record of [...owned]) {
        try {
          if (record.lateCleanup) {
            try { await within(record.lateCleanup, cleanupTimeoutMs * 3); }
            catch (error) {
              if (!record.browser) throw error;
              await dispose(record, record.browser);
            }
          } else if (record.retiring && record.browser) {
            try { await record.retiring; } catch { /* Retry owned cleanup on explicit shutdown. */ }
            if (!record.cleaned) await dispose(record, record.browser);
          } else await retire(record);
        } catch (error) { failure ||= error; }
      }
      if (failure) throw failure;
    },
  };
}
