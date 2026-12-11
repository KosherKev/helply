"use strict";
/**
 * Store facade. `repo` is the async repository (every method takes a workspace id and returns a promise).
 * `forWorkspace(id)` binds one workspace so the agent can call plain methods without ever naming a tenant.
 * `createStore()` with no arguments gives an in-memory database with one default workspace (tests, demo);
 * it returns at once and every call waits for migrations and the default workspace (`store.ready`).
 * Pass `driver` (see src/db/index.js) to choose the backend; `db` (a node:sqlite handle) is still accepted.
 */
const { openDriver, sqliteDriver } = require("../db");
const { createRepo, chunkText } = require("./repo");

const DEFAULT_WORKSPACE_ID = "ws_default";

const scope = (repo, ws) => {
  if (!ws) throw new Error("workspace id is required");
  return {
    workspaceId: ws,
    addKnowledge: (d) => repo.addKnowledge(ws, d),
    retrieve: (query, k) => repo.retrieve(ws, query, k),
    listKnowledge: () => repo.listKnowledge(ws),
    deleteKnowledge: (id) => repo.deleteKnowledge(ws, id),
    createTicket: (t) => repo.createTicket(ws, t),
    /** Joins the conversation's open ticket when it is the same problem. `_created` / `_escalated` tell the caller what happened. */
    recordTicket: async (t) => {
      const r = await repo.recordTicket(ws, t);
      return { ...r.ticket, _created: r.created, _escalated: r.escalated };
    },
    listTickets: async ({ status } = {}) => (await repo.listTickets(ws, { status, limit: 100 })).data,
    getTicket: (id) => repo.getTicket(ws, id),
    updateTicket: (id, patch) => repo.updateTicket(ws, id, patch),
  };
};

const createStore = ({ driver, db, ensureDefault = true } = {}) => {
  const d = driver || (db ? Object.assign(sqliteDriver(db), { ready: Promise.resolve() }) : openDriver());
  // Every repo call waits for `gate` (schema ready + default workspace). Setup itself uses the ungated driver.
  let gate;
  const gated = new Proxy(d, {
    get: (t, k) => (["all", "get", "run", "tx"].includes(k) ? async (...a) => { await gate; return t[k](...a); } : t[k]),
  });
  const setup = createRepo(d);
  gate = Promise.resolve(d.ready).then(async () => {
    if (ensureDefault && !(await setup.getWorkspace(DEFAULT_WORKSPACE_ID))) await setup.createWorkspace({ id: DEFAULT_WORKSPACE_ID, name: "Default workspace", slug: "default" });
  });
  gate.catch(() => {}); // a failure is reported by whoever awaits `ready` / the first call
  const repo = createRepo(gated);
  return { repo, driver: d, ready: gate, close: () => gate.catch(() => {}).then(() => d.close()), DEFAULT_WORKSPACE_ID, forWorkspace: (ws) => scope(repo, ws), ...(ensureDefault ? scope(repo, DEFAULT_WORKSPACE_ID) : {}) };
};

module.exports = { createStore, chunkText, DEFAULT_WORKSPACE_ID };
