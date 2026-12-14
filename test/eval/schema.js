"use strict";
/**
 * Minimal JSON Schema (2020-12 subset) validator for docs/schemas/*.json. No dependency on purpose.
 * Supports: $ref (#/$defs/..), type (incl. arrays of types), enum, const, pattern, min/max, min/maxLength, min/maxItems,
 * uniqueItems, minProperties, maxProperties, required, properties, additionalProperties (bool or schema), items, oneOf, anyOf, allOf, if/then.
 * `format: date-time` is checked with a strict ISO regex. Unknown keywords are ignored.
 */
const fs = require("node:fs");
const path = require("node:path");

const SCHEMA_DIR = path.join(__dirname, "..", "..", "docs", "schemas");
const loadSchema = (name) => JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, name), "utf8"));

const typeOf = (v) => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

const validate = (schema, value, root = schema) => {
  const errors = [];
  const walk = (sc, v, at) => {
    if (sc === true || sc === undefined) return;
    if (sc === false) return errors.push(`${at}: not allowed`);
    if (sc.$ref) {
      const target = sc.$ref.replace(/^#\//, "").split("/").reduce((o, k) => (o ? o[k] : undefined), root);
      if (!target) return errors.push(`${at}: unresolved ${sc.$ref}`);
      return walk(target, v, at);
    }
    const t = typeOf(v);
    if (sc.type) {
      const types = Array.isArray(sc.type) ? sc.type : [sc.type];
      if (!(types.includes(t) || (t === "integer" && types.includes("number")))) return errors.push(`${at}: expected ${types.join("|")}, got ${t}`);
    }
    if ("const" in sc && v !== sc.const) errors.push(`${at}: must equal ${JSON.stringify(sc.const)}`);
    if (sc.enum && !sc.enum.includes(v)) errors.push(`${at}: ${JSON.stringify(v)} not in enum`);
    if (t === "string") {
      if (sc.minLength !== undefined && v.length < sc.minLength) errors.push(`${at}: shorter than ${sc.minLength}`);
      if (sc.maxLength !== undefined && v.length > sc.maxLength) errors.push(`${at}: longer than ${sc.maxLength}`);
      if (sc.pattern && !new RegExp(sc.pattern).test(v)) errors.push(`${at}: does not match ${sc.pattern}`);
      if (sc.format === "date-time" && !DATE_TIME.test(v)) errors.push(`${at}: not a date-time`);
    }
    if (t === "integer" || t === "number") {
      if (sc.minimum !== undefined && v < sc.minimum) errors.push(`${at}: below ${sc.minimum}`);
      if (sc.maximum !== undefined && v > sc.maximum) errors.push(`${at}: above ${sc.maximum}`);
    }
    if (t === "array") {
      if (sc.minItems !== undefined && v.length < sc.minItems) errors.push(`${at}: fewer than ${sc.minItems} items`);
      if (sc.maxItems !== undefined && v.length > sc.maxItems) errors.push(`${at}: more than ${sc.maxItems} items`);
      if (sc.uniqueItems && new Set(v.map((x) => JSON.stringify(x))).size !== v.length) errors.push(`${at}: items not unique`);
      if (sc.items) v.forEach((x, i) => walk(sc.items, x, `${at}[${i}]`));
    }
    if (t === "object") {
      for (const k of sc.required || []) if (!(k in v)) errors.push(`${at}.${k}: required`);
      if (sc.minProperties !== undefined && Object.keys(v).length < sc.minProperties) errors.push(`${at}: fewer than ${sc.minProperties} properties`);
      if (sc.maxProperties !== undefined && Object.keys(v).length > sc.maxProperties) errors.push(`${at}: more than ${sc.maxProperties} properties`);
      const props = sc.properties || {};
      for (const [k, sub] of Object.entries(props)) if (k in v) walk(sub, v[k], `${at}.${k}`);
      for (const k of Object.keys(v)) {
        if (k in props) continue;
        if (sc.additionalProperties === false) errors.push(`${at}.${k}: additional property not allowed`);
        else if (sc.additionalProperties && typeof sc.additionalProperties === "object") walk(sc.additionalProperties, v[k], `${at}.${k}`);
      }
    }
    if (sc.oneOf) {
      const n = sc.oneOf.filter((s) => validate(s, v, root).length === 0).length;
      if (n !== 1) errors.push(`${at}: matches ${n} of oneOf (needs exactly 1)`);
    }
    if (sc.anyOf && !sc.anyOf.some((s) => validate(s, v, root).length === 0)) errors.push(`${at}: matches none of anyOf`);
    if (sc.allOf) sc.allOf.forEach((s) => walk(s, v, at));
    if (sc.if && validate(sc.if, v, root).length === 0 && sc.then) walk(sc.then, v, at);
  };
  walk(schema, value, "$");
  return errors;
};

/** Floats are refused anywhere in a tool output (contract section 8 rule 3). Returns the path of the first one, or null. */
const findFloat = (v, at = "$") => {
  if (typeof v === "number") return Number.isInteger(v) ? null : at;
  if (Array.isArray(v)) for (let i = 0; i < v.length; i += 1) { const f = findFloat(v[i], `${at}[${i}]`); if (f) return f; }
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { const f = findFloat(x, `${at}.${k}`); if (f) return f; }
  return null;
};

module.exports = { validate, findFloat, loadSchema };
