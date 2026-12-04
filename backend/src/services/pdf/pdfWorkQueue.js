import { PdfWorkError } from "./pdfErrors.js";

export function createPdfWorkQueue({ concurrency = 2, maxQueue = 8, waitTimeoutMs = 5000 } = {}) {
  for (const [key, value, minimum] of [["concurrency", concurrency, 1], ["maxQueue", maxQueue, 0], ["waitTimeoutMs", waitTimeoutMs, 1]]) {
    if (!Number.isSafeInteger(value) || value < minimum) throw new Error(`Invalid PDF queue ${key}`);
  }
  let active = 0;
  let stopped;
  const waiting = [];

  function start(entry) {
    clearTimeout(entry.timer);
    active += 1;
    Promise.resolve().then(entry.task).then(entry.resolve, entry.reject).finally(() => {
      active -= 1;
      if (waiting.length && !stopped) start(waiting.shift());
    });
  }

  return {
    run(task) {
      if (stopped) return Promise.reject(stopped);
      if (active >= concurrency && waiting.length >= maxQueue) return Promise.reject(new PdfWorkError("PDF_BUSY"));
      return new Promise((resolve, reject) => {
        const entry = { task, resolve, reject };
        if (active < concurrency) start(entry);
        else {
          entry.timer = setTimeout(() => {
            const index = waiting.indexOf(entry);
            if (index >= 0) waiting.splice(index, 1);
            reject(new PdfWorkError("PDF_BUSY"));
          }, waitTimeoutMs);
          waiting.push(entry);
        }
      });
    },
    stop(error = new PdfWorkError("PDF_UNAVAILABLE")) {
      stopped = error;
      for (const entry of waiting.splice(0)) {
        clearTimeout(entry.timer);
        entry.reject(error);
      }
    },
    stats: () => ({ active, queued: waiting.length, accepting: !stopped }),
  };
}
