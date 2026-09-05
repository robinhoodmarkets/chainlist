import path from 'path';
import fs from 'fs';
import { fileURLToPath, pathToFileURL } from 'url';
import { fetchWithCache } from '../../utils/fetch.js';

// Resolved from import.meta.url rather than from process.cwd(), so the script
// behaves the same however it is invoked.
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const isExtracRpcsFileChanged = (process.env.EXTRA_RPC_CHANGED || '').trim().length > 0;

// `|| ''` on both variables. FILES_CHANGED used to be read as
// `process.env.FILES_CHANGED.split(' ')`, which throws
// "TypeError: Cannot read properties of undefined (reading 'split')" before any
// validation runs whenever the variable is unset -- running this script by hand,
// or from any workflow that only exports EXTRA_RPC_CHANGED. The sibling line
// already guarded against exactly that.
// Empty segments are dropped here instead of being re-checked at every use.
const addedOrModified = (process.env.FILES_CHANGED || '')
  .split(' ')
  .map((filePath) => filePath.trim())
  .filter(Boolean);

const rpcTrackingSet = new Set(['none', 'limited', 'yes', 'unspecified']);

// Function to write to step summary
function writeToStepSummary(content) {
  if (process.env.GITHUB_STEP_SUMMARY) {
    try {
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, content + '\n');
    } catch (error) {
      console.error('Failed to write to step summary:', error.message);
    }
  }
}

// Main async function to run validation
async function runValidation() {
  // Collect all errors
  const errors = [];

  if (isExtracRpcsFileChanged) {
    try {
      await validateExtracRpcs();
    } catch (error) {
      errors.push(error.message);
      writeToStepSummary(`❌ ${error.message}`);
    }
  }

  // Process chain files sequentially to avoid overwhelming the system
  for (const filePath of addedOrModified) {
    try {
      await validateChainFile(filePath);
    } catch (error) {
      errors.push(error.message);
      writeToStepSummary(`❌ ${error.message}`);
    }
  }

  // If there are errors, throw them all at once
  if (errors.length > 0) {
    const errorSummary = errors.join('\n');
    writeToStepSummary(`\n## Validation Summary\n\n${errors.length} validation error(s) found:\n\n${errorSummary}`);
    throw new Error(`Validation failed with ${errors.length} error(s):\n${errorSummary}`);
  }

  // Write success message to step summary
  writeToStepSummary('✅ All chain files validated successfully!');
}

// Validate chainid-*.js files
async function validateChainFile(filePath) {
  const filename = path.basename(filePath);
  try {
    if (!filename.startsWith('chainid-') || !filename.endsWith('.js')) {
      throw new Error(`${filePath} does not match chainid-*.js pattern`);
    }

    // A file:// URL built with pathToFileURL, not path.join('..', '..', ...).
    //
    // A relative specifier resolved to the right file on Linux only by accident
    // of this script's own location, and on Windows path.join produces
    // backslashes, which are not legal in an ESM specifier -- the import failed
    // with ERR_MODULE_NOT_FOUND, so the script could not be run locally to
    // reproduce a CI failure.
    //
    // Note that this executes JavaScript authored by the pull request. That is
    // acceptable only because the workflow runs on `pull_request`, where a fork
    // gets a read-only token and no secrets; see the comment block at the top of
    // .github/workflows/validate-chain-files.yml.
    const modulePath = path.resolve(REPO_ROOT, filePath);
    const { data } = await import(pathToFileURL(modulePath).href);

    if (typeof data !== 'object' || !data) throw new Error('Data should be an object');

    const { features, faucets, nativeCurrency, explorers, parent } = data;

    numberCheck(data, 'chainId', true);
    numberCheck(data, 'networkId', true);
    stringCheck(data, 'name', true);
    stringCheck(data, 'shortName', true);
    stringCheck(data, 'chain', true);
    stringCheck(data, 'icon');
    stringCheck(data, 'infoURL');
    stringCheck(data, 'title');

    stringCheck(nativeCurrency, 'name', true);
    stringCheck(nativeCurrency, 'symbol', true);
    numberCheck(nativeCurrency, 'decimals', true);

    if (typeof explorers === 'object' && explorers !== null) {
      if (!Array.isArray(explorers)) {
        throw new Error('Explorers should be an array');
      }
      explorers.forEach((explorer) => {
        stringCheck(explorer, 'name', true);
        stringCheck(explorer, 'url', true);
        stringCheck(explorer, 'standard');
      });
    }

    if (typeof features === 'object' && features !== null) {
      if (!Array.isArray(features)) {
        throw new Error('Features should be an array');
      }
      features.forEach((feature) => {
        stringCheck(feature, 'name', true);
      });
    }

    if (Array.isArray(faucets)) {
      faucets.forEach((faucet) => {
        if (typeof faucet !== 'string') {
          throw new Error('Faucets should be an array of strings');
        }
      });
    }

    if (!Array.isArray(data.rpc) || data.rpc.length === 0) {
      throw new Error('RPCs should be a non-empty array');
    }

    // forEach, not map: validateRPC returns nothing and is called purely for its
    // throw. `.map` also passed the index and the whole array as extra arguments.
    data.rpc.forEach((rpc) => validateRPC(rpc));

    const { chainIdConfigMap } = await getChainlistConfig();

    const existing = hasOwn(chainIdConfigMap, data.chainId) ? chainIdConfigMap[data.chainId] : undefined;
    if (existing) {
      console.warn(`Chain ID ${data.chainId} already exists in chainlist.org/rpcs.json`);
      if (existing.shortName !== data.shortName)
        throw new Error(`Chain ID ${data.chainId} already exists with a different shortName: ${existing.shortName}`);

      if (existing.name !== data.name)
        throw new Error(`Chain ID ${data.chainId} already exists with a different name: ${existing.name}`);
    }

    if (parent) {
      stringCheck(parent, 'type', true);
      stringCheck(parent, 'chain', true);
      if (Array.isArray(parent.bridges)) {
        parent.bridges.forEach((bridge) => {
          stringCheck(bridge, 'url', true);
        });
      }
      if (!parent.chain.startsWith('eip155-')) {
        throw new Error(`Parent chain should start with eip155-: ${parent.chain}`);
      }
      const parentChainId = parent.chain.split('-')[1];
      // hasOwn, not truthiness. chainIdConfigMap is keyed by chain ID, so
      // `chainIdConfigMap['__proto__']`, `['constructor']` and `['toString']` were
      // all truthy through Object.prototype -- a pull request declaring
      // `parent: { chain: 'eip155-__proto__' }` passed this existence check with a
      // parent chain that does not exist. Verified: `({})['__proto__']` is truthy.
      if (!hasOwn(chainIdConfigMap, parentChainId)) {
        throw new Error(`Parent chain ${parentChainId} does not exist in chainlist.org/rpcs.json`);
      }
    }
  } catch (e) {
    throw new Error(`Validation failed for ${filename}: ${e.message}`);
  }
}

async function validateExtracRpcs() {
  try {
    const modulePath = path.resolve(REPO_ROOT, 'constants/extraRpcs.js');
    const { default: extraRpcs } = await import(pathToFileURL(modulePath).href);
    Object.entries(extraRpcs).forEach(([chainId, config]) => {
      validateRPCConfig(config, chainId);
    });
  } catch (e) {
    throw new Error(`extracRpcs.js import failed: ${e.message}`);
  }
}

function validateRPCConfig(config, configId) {
  if (typeof config !== 'object' || config === null) throw new Error('RPC config should be an object');
  if (!Array.isArray(config.rpcs)) throw new Error('RPC config rpc should be an array');
  config.rpcs.forEach((rpc) => validateRPC(rpc));

  if (hasOwn(config, 'rpcWorking') && typeof config.rpcWorking !== 'boolean') {
    throw new Error('RPC rpcWorking should be a boolean ' + configId);
  }

  if (
    hasOwn(config, 'websiteDead') &&
    typeof config.websiteDead !== 'boolean' &&
    typeof config.websiteDead !== 'string'
  ) {
    throw new Error('RPC websiteDead should be a boolean ' + configId);
  }
}

function validateRPC(rpc) {
  if (typeof rpc === 'string' && rpc.length) return;
  if (typeof rpc !== 'object' || rpc === null) throw new Error('RPC should be an object');
  if (typeof rpc.url !== 'string') throw new Error('RPC url should be a string' + JSON.stringify(rpc));

  if (hasOwn(rpc, 'tracking')) {
    if (typeof rpc.tracking !== 'string') {
      throw new Error('RPC tracking should be a string ' + rpc.url);
    }
    if (!rpcTrackingSet.has(rpc.tracking)) {
      throw new Error('Unknown rpc tracking status ' + rpc.url);
    }
  }

  if (hasOwn(rpc, 'trackingDetails') && typeof rpc.trackingDetails !== 'string') {
    throw new Error('RPC trackingDetails should be a string ' + rpc.url);
  }

  if (hasOwn(rpc, 'name') && typeof rpc.name !== 'string') {
    throw new Error('RPC name should be a string ' + rpc.url);
  }
}

let chainlistConfig;

function getChainlistConfig() {
  if (!chainlistConfig) {
    chainlistConfig = _getChainlistConfig().catch((error) => {
      // A rejected promise must not stay in the cache. It used to, so a single
      // transient failure fetching chainlist.org/rpcs.json was replayed for every
      // remaining chain file in the pull request and reported as that many
      // separate validation errors.
      chainlistConfig = undefined;
      throw error;
    });
  }

  return chainlistConfig;

  async function _getChainlistConfig() {
    const rpcInfo = await fetchWithCache('https://chainlist.org/rpcs.json');
    console.log('Fetched RPC info from chainlist.org/rpcs.json');
    // Object.create(null) for all three maps: they are keyed by values taken from
    // an untrusted pull request, and a plain object would resolve keys such as
    // "__proto__", "constructor" or "toString" through Object.prototype.
    const chainIdConfigMap = Object.create(null);
    const shortNameChainIdMap = Object.create(null);
    const nameChainIdMap = Object.create(null);
    rpcInfo.forEach((chain) => {
      if (chain.chainId === undefined || chain.name === undefined || chain.shortName === undefined) {
        return;
      }
      chainIdConfigMap[chain.chainId] = {
        name: chain.name,
        shortName: chain.shortName,
        rpc: chain.rpc,
        website: chain.website,
        icon: chain.icon,
        tracking: chain.tracking,
        trackingDetails: chain.trackingDetails,
      };
      shortNameChainIdMap[chain.shortName] = chain.chainId;
      nameChainIdMap[chain.name] = chain.chainId;
    });

    return {
      chainIdConfigMap,
      shortNameChainIdMap,
      nameChainIdMap,
    };
  }
}

// Object.hasOwn instead of obj.hasOwnProperty(field) throughout.
//
// Every object inspected here is decoded from a pull request, and a file that
// declares `hasOwnProperty: 1` used to make the check itself throw
// "TypeError: config.hasOwnProperty is not a function" -- an internal-looking
// crash instead of a validation message. Object.hasOwn also works on the
// null-prototype maps above, which have no inherited hasOwnProperty at all.
function hasOwn(obj, field) {
  return Object.hasOwn(obj, field);
}

function stringCheck(obj, field, isMandatory = false) {
  if (typeof obj !== 'object' || !obj) throw new Error(`Cannot check "${field}": containing value is not an object`);

  if (isMandatory && !hasOwn(obj, field)) {
    throw new Error(`Chain ${field} is mandatory`);
  }
  if (hasOwn(obj, field) && typeof obj[field] !== 'string') {
    throw new Error(`Chain ${field} is not a string`);
  }
}

function numberCheck(obj, field, isMandatory = false) {
  if (typeof obj !== 'object' || !obj) throw new Error(`Cannot check "${field}": containing value is not an object`);

  if (isMandatory && !hasOwn(obj, field)) {
    throw new Error(`Chain ${field} is mandatory`);
  }
  if (hasOwn(obj, field) && typeof obj[field] !== 'number') {
    throw new Error(`Chain ${field} is not a number`);
  }
}

// Invoked last, after every declaration this module needs.
//
// The call used to sit above `const rpcTrackingSet`, which only worked because
// every path into validateRPC happens to cross an `await` first, letting module
// evaluation finish and the const initialise. Removing a single `await` -- or
// adding one synchronous early check -- would have turned that into
// "ReferenceError: Cannot access 'rpcTrackingSet' before initialization".
//
// process.exitCode rather than process.exit(1): process.exit tears the process
// down immediately and can truncate output still queued on a piped stdout/stderr,
// which is precisely the diagnostics a failing run needs.
runValidation().catch((error) => {
  console.error('Validation failed:', error.message);
  process.exitCode = 1;
});
