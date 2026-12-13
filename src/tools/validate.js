"use strict";
/**
 * Argument validation for tool calls (docs/TOOL_CONTRACT.md section 4). A checker for the JSON Schema subset the contract allows.
 * It REJECTS: an unknown property, a value out of range, a float, a string that does not match. It never trims, clamps or coerces.
 */
const SUPPORTED = new Set(["type", "properties", "required", "additionalProperties", "enum", "pattern", "minLength", "maxLength", "minimum", "maximum", "maxItems", "minItems", "items", "uniqueItems", "description", "title", "default", "const"]);

/** @returns {string[]} problems, empty when the value is acceptable */
const check = (schema, value, at = "args") => {
  const t = schema.type;
  if (schema.const !== undefined && value !== schema.const) return [`${at}: must equal ${JSON.stringify(schema.const)}`];
  if (schema.enum && !schema.enum.includes(value)) return [`${at}: not one of the allowed values`];
  if (t === "object") {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return [`${at}: must be an object`];
    const errors = [];
    const props = schema.properties || {};
    for (const k of Object.keys(value)) if (!Object.prototype.hasOwnProperty.call(props, k)) errors.push(`${at}.${k}: unknown property`);
    for (const k of schema.required || []) if (!(k in value) || value[k] === undefined) errors.push(`${at}.${k}: required`);
    for (const [k, sub] of Object.entries(props)) if (Object.prototype.hasOwnProperty.call(value, k)) errors.push(...check(sub, value[k], `${at}.${k}`));
    return errors;
  }
  if (t === "string") {
    if (typeof value !== "string") return [`${at}: must be a string`];
    if (schema.maxLength !== undefined && value.length > schema.maxLength) return [`${at}: longer than ${schema.maxLength}`];
    if (schema.minLength !== undefined && value.length < schema.minLength) return [`${at}: shorter than ${schema.minLength}`];
    if (schema.pattern && !new RegExp(schema.pattern, "u").test(value)) return [`${at}: does not match the allowed pattern`];
    return [];
  }
  if (t === "integer") {
    if (typeof value !== "number" || !Number.isInteger(value)) return [`${at}: must be an integer`];
    if (schema.minimum !== undefined && value < schema.minimum) return [`${at}: below ${schema.minimum}`];
    if (schema.maximum !== undefined && value > schema.maximum) return [`${at}: above ${schema.maximum}`];
    return [];
  }
  if (t === "boolean") return typeof value === "boolean" ? [] : [`${at}: must be a boolean`];
  if (t === "array") {
    if (!Array.isArray(value)) return [`${at}: must be an array`];
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return [`${at}: more than ${schema.maxItems} items`];
    if (schema.minItems !== undefined && value.length < schema.minItems) return [`${at}: fewer than ${schema.minItems} items`];
    return value.flatMap((v, i) => check(schema.items || {}, v, `${at}[${i}]`));
  }
  return [`${at}: unsupported schema`]; // an unknown type fails closed
};

module.exports = { validateArgs: (schema, args) => check(schema, args), SUPPORTED };
