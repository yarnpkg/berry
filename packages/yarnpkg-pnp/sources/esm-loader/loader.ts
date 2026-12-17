import nodeModule                            from 'module';

import {load as loadHook, loadSync}          from './hooks/load';
import {resolve as resolveHook, resolveSync} from './hooks/resolve';
import './fspatch';

export const resolve = resolveHook;
export const load = loadHook;

// Yarn preloads this file (`--import …?register`) and it registers its hooks by
// itself:
//
// - Without off-thread hooks (`module.register`, removed in Node.js 28) the
//   in-thread hooks are complete, so they're registered whenever this file is
//   evaluated.
//
// - Otherwise it adds itself to the off-thread hooks, like
//   `--experimental-loader` did, so that other off-thread hooks can import
//   packages from the PnP cache too. Passing that flag instead would make
//   Node.js run `String#split` with a RegExp much slower in the whole process
//   (https://github.com/nodejs/node/issues/68339). Off-thread, the exports above
//   are used.
const {register, registerHooks} = nodeModule as typeof nodeModule & {
  register?: (specifier: string) => void;
  registerHooks?: (hooks: {resolve: typeof resolveSync, load: typeof loadSync}) => unknown;
};

// @ts-expect-error - the tsconfig `module` setting predates `import.meta`; rollup bundles this file as ESM
const selfUrl = new URL(import.meta.url);

if (typeof register !== `function`) {
  if (typeof registerHooks === `function`) {
    registerHooks({resolve: resolveSync, load: loadSync});
  }
} else if (selfUrl.searchParams.has(`register`)) {
  selfUrl.search = ``;

  // `module.register` is deprecated (DEP0205) in favor of `registerHooks`, which
  // can't reach other off-thread hooks; this call is Yarn's, not the user's
  const {emitWarning} = process;
  process.emitWarning = function (this: typeof process, warning: string | Error, ...args: Array<any>) {
    if (args[1] !== `DEP0205` && args[0]?.code !== `DEP0205`) {
      emitWarning.call(this, warning, ...args);
    }
  } as typeof process.emitWarning;

  try {
    register(selfUrl.href);
  } finally {
    process.emitWarning = emitWarning;
  }
}
