/* Lumina desktop — a page (LM.docs.html, js/docs-files.js) as a PDF.
   Drawn in a hidden window that runs no scripts and can load nothing, so
   whatever text ended up in the document stays text.                    */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");

const MAX_HTML = 8 * 1024 * 1024;

async function htmlToPdf(html) {
  const { BrowserWindow, session } = require("electron");
  html = String(html || "");
  if (!html || html.length > MAX_HTML) throw new Error("Too much for one PDF.");
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "lumina-pdf-")), file = path.join(dir, "page.html"), url = require("url").pathToFileURL(file).href;
  const box = session.fromPartition("lumina-pdf");
  box.webRequest.onBeforeRequest(function (d, cb) { cb({ cancel: !/^file:.*\/lumina-pdf-[^/]+\/page\.html$/.test(d.url) }); });
  const w = new BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { session: box, sandbox: true, javascript: false, contextIsolation: true, nodeIntegration: false } });
  try {
    await fs.promises.writeFile(file, html, "utf8");
    await w.loadURL(url);
    const o = { printBackground: true, preferCSSPageSize: true };
    const pdf = await w.webContents.printToPDF(o);
    /* slides carry their own numbers, and one page needs none */
    const pages = (pdf.toString("latin1").match(/\/Type\s*\/Page\b(?!s)/g) || []).length;
    if (pages < 2 || /@page\{size:13\.333in/.test(html)) return pdf;
    return await w.webContents.printToPDF(Object.assign({ displayHeaderFooter: true, headerTemplate: "<span></span>",
      footerTemplate: '<div style="width:100%;text-align:center;font:9px sans-serif;color:#5F6B7A"><span class="pageNumber"></span> / <span class="totalPages"></span></div>' }, o));
  } finally {
    w.destroy();
    fs.promises.rm(dir, { recursive: true, force: true }).catch(function () { /* the system clears it */ });
  }
}

module.exports = { htmlToPdf: htmlToPdf };
