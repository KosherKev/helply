"use strict";
const { failures } = require("./failures");
const { safety } = require("./safety");

const cases = [...failures, ...safety];
const byId = Object.fromEntries(cases.map((c) => [c.id, c]));
module.exports = { cases, byId, failures, safety };
