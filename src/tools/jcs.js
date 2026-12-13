"use strict";
/** RFC 8785 (JCS) canonical JSON, for the integers, strings, booleans, nulls, arrays and objects the tool contract allows. */
const crypto = require("node:crypto");

const canonicalize = (value) => {
  if (value === null || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("jcs: non-finite number");
    return JSON.stringify(value); // ECMAScript number-to-string is what RFC 8785 specifies
  }
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  if (typeof value === "object") {
    // Members sort by UTF-16 code units, which is the default JavaScript string order.
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(value[k])}`).join(",")}}`;
  }
  throw new Error(`jcs: cannot serialise ${typeof value}`);
};

const sha256Hex = (text) => crypto.createHash("sha256").update(text, "utf8").digest("hex");
const argsSha256 = (args) => sha256Hex(canonicalize(args));

module.exports = { canonicalize, sha256Hex, argsSha256 };
