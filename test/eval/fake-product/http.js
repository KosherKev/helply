"use strict";
/** Serves the fake product over HTTP (GET /helply/v1/tools, POST /helply/v1/tools/:name) so a real executor can be pointed at it. */
const http = require("node:http");

const serve = (product, { port = 0, host = "127.0.0.1" } = {}) =>
  new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const send = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
      const m = /^\/helply\/v1\/tools(?:\/([a-z0-9_.]+))?$/.exec(req.url || "");
      if (!m) return send(404, { ok: false, status: "error" });
      if (req.method === "GET" && !m[1]) return send(200, product.manifest());
      if (req.method !== "POST" || !m[1]) return send(405, { ok: false, status: "error" });
      let raw = "";
      req.on("data", (c) => { raw += c; if (raw.length > 65536) req.destroy(); });
      req.on("end", () => {
        let parsed;
        try { parsed = JSON.parse(raw || "{}"); } catch { return send(400, { ok: false, status: "error" }); }
        const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || "")?.[1];
        const out = product.invoke(m[1], { args: parsed.args, assertion: req.headers["x-helply-assertion"], bearer });
        res.writeHead(out.http, { "content-type": out.contentType || "application/json" }); res.end(JSON.stringify(out.body));
      });
    });
    server.listen(port, host, () => resolve({ server, url: `http://${host}:${server.address().port}`, close: () => new Promise((r) => server.close(r)) }));
  });

module.exports = { serve };
