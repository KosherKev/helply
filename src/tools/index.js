"use strict";
/** Helply's side of the diagnostic tool contract (docs/TOOL_CONTRACT.md). The tools themselves live in each product. */
const { createRegistry } = require("./registry");
const { createKeyring, verifyAssertion, ownerRef } = require("./keys");
const { createExecutor } = require("./executor");
const { lintManifest, isIdentityShaped } = require("./lint");

const createTools = ({ driver, vault, fetchImpl, now, checkUrl, limits, onAlert }) => {
  const keyring = createKeyring({ driver, vault, now });
  const registry = createRegistry({ driver, vault, fetchImpl, now, checkUrl });
  const executor = createExecutor({ driver, registry, keyring, fetchImpl, now, limits, onAlert });
  return { registry, keyring, executor };
};

module.exports = { createTools, lintManifest, isIdentityShaped, verifyAssertion, ownerRef };
