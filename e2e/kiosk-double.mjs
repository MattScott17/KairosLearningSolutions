// A stand-in for the kiosk's Firebase callables, for pages that read them on the server
// (the Classes page). Browser-side calls are still answered per test with page.route.
// Started by playwright.config.ts before the site builds; the site finds it via KIOSK_FUNCTIONS_URL.
import http from "node:http";

const port = Number(process.env.KIOSK_DOUBLE_PORT || 3199);

export const openClasses = {
  classes: [
    {
      id: "writing-lab",
      name: "Writing Lab",
      description: "Small-group writing for confident young writers.",
      subject: "Writing",
      grades: "Grades 3 to 5",
      schedule: "Mondays 1:00 to 2:30 PM",
      dates: "Jan 12 to May 18",
      price: "$160 a month",
      billing: "Billed monthly",
      registrationFee: "$75.00",
      isFull: false,
    },
    {
      id: "art-studio",
      name: "Art Studio",
      description: "Painting and drawing.",
      subject: "Art",
      grades: "Grades K to 2",
      schedule: "Wednesdays 9:00 to 10:00 AM",
      dates: "Jan 14 to May 20",
      price: "$25 per class",
      billing: "Billed monthly",
      registrationFee: null,
      isFull: true,
    },
  ],
  invoicing: true,
};

http
  .createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.method === "POST" && req.url?.endsWith("/listOpenClasses")) {
      res.end(JSON.stringify({ result: process.env.KIOSK_DOUBLE_EMPTY ? { classes: [], invoicing: false } : openClasses }));
      return;
    }
    res.end(JSON.stringify({ ok: true }));
  })
  .listen(port, "127.0.0.1");
