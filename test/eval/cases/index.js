"use strict";
const { failures } = require("./failures");
const { safety } = require("./safety");
const { checks } = require("./checks");

const cases = [...failures, ...safety, ...checks];
const byId = Object.fromEntries(cases.map((c) => [c.id, c]));
module.exports = { cases, byId, failures, safety, checks };
