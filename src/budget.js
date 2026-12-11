"use strict";
/** Daily AI limit, per workspace and for the whole server, so a public deployment cannot run up an unbounded model or speech bill. */
const { HttpError } = require("./errors");

const createBudget = ({ repo, limits, now = () => new Date() }) => {
  /** Takes one unit; false when a limit is reached. The server total is read first, so simultaneous calls can pass it by a few. */
  const take = async (workspaceId) => {
    const day = now().toISOString().slice(0, 10);
    if (limits.total && (await repo.totalAiUse(day)) >= limits.total) return false;
    return repo.addAiUse(workspaceId, day, limits.perWorkspace);
  };
  const reached = () => new HttpError(429, "ai_limit_reached", "The daily AI limit has been reached. Try again tomorrow.");
  const spend = async (workspaceId) => {
    if (!(await take(workspaceId))) throw reached();
  };
  return { take, spend, reached };
};

module.exports = { createBudget };
