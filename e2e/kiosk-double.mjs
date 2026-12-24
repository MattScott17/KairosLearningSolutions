// A stand-in for the kiosk's Firebase callables, for pages that read them on the server
// (the Classes page). Browser-side calls are still answered per test with page.route.
// Also answers the public settings/website Firestore doc (business hours).
// Started by playwright.config.ts before the site builds; the site finds it via KIOSK_FUNCTIONS_URL
// and KIOSK_FIRESTORE_URL.
import http from "node:http";
import { openClasses, websiteDoc } from "./kiosk-fixtures.mjs";

const port = Number(process.env.KIOSK_DOUBLE_PORT || 3199);

http
  .createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.method === "POST" && req.url?.endsWith("/listOpenClasses")) {
      res.end(JSON.stringify({ result: process.env.KIOSK_DOUBLE_EMPTY ? { classes: [], invoicing: false } : openClasses }));
      return;
    }
    if (req.method === "GET" && req.url?.endsWith("/documents/settings/website")) {
      res.end(JSON.stringify(websiteDoc));
      return;
    }
    res.end(JSON.stringify({ ok: true }));
  })
  .listen(port, "127.0.0.1");
