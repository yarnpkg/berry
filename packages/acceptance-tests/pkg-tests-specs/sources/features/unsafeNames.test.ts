import {Filename, PortablePath, ppath, xfs} from '@yarnpkg/fslib';

const LINKERS = [`node-modules`, `pnpm`, `pnp`];

async function findEntriesWithBackslashes(dir: PortablePath): Promise<Array<PortablePath>> {
  const results: Array<PortablePath> = [];

  for (const entry of await xfs.readdirPromise(dir, {withFileTypes: true})) {
    const entryPath = ppath.join(dir, entry.name);

    if (entry.name.includes(`\\`))
      results.push(entryPath);

    if (entry.isDirectory() && entry.name !== `.yarn`) {
      results.push(...await findEntriesWithBackslashes(entryPath));
    }
  }

  return results;
}

async function removeInstallArtifacts(path: PortablePath) {
  await xfs.removePromise(ppath.join(path, Filename.nodeModules));
  await xfs.removePromise(ppath.join(path, Filename.pnpCjs));
  await xfs.removePromise(ppath.join(path, `.yarn/install-state.gz` as PortablePath));
}

describe(`Features`, () => {
  describe(`Unsafe package names`, () => {
    for (const nodeLinker of LINKERS) {
      describe(`w/ ${nodeLinker}`, () => {
        test(
          `it shouldn't install a dependency named ".." in the project root`,
          makeTemporaryEnv({
            dependencies: {[`dotdot-alias`]: `1.0.0`},
          }, {
            nodeLinker,
          }, async ({path, run}) => {
            await run(`install`);

            // The ".." dependency would otherwise be extracted into the
            // project root, overwriting the project's own manifest
            await expect(xfs.readJsonPromise(ppath.join(path, Filename.manifest))).resolves.toMatchObject({
              dependencies: {[`dotdot-alias`]: `1.0.0`},
            });

            await expect(xfs.existsPromise(ppath.join(path, `index.js`))).resolves.toEqual(false);
          }),
        );

        test(
          `it shouldn't install a dependency named ".." listed in the lockfile`,
          makeTemporaryEnv({
            dependencies: {[`one-fixed-dep`]: `1.0.0`},
          }, {
            nodeLinker,
          }, async ({path, run}) => {
            await run(`install`);

            const lockfilePath = ppath.join(path, Filename.lockfile);
            const lockfile = await xfs.readFilePromise(lockfilePath, `utf8`);

            const tamperedLockfile = lockfile.replace(/^ {4}no-deps: "npm:1\.0\.0"$/m, `    "..": "npm:no-deps@1.0.0"`);
            expect(tamperedLockfile).not.toEqual(lockfile);
            await xfs.writeFilePromise(lockfilePath, tamperedLockfile);

            await removeInstallArtifacts(path);
            await run(`install`);

            await expect(xfs.readJsonPromise(ppath.join(path, Filename.manifest))).resolves.toMatchObject({
              dependencies: {[`one-fixed-dep`]: `1.0.0`},
            });

            await expect(xfs.existsPromise(ppath.join(path, `index.js`))).resolves.toEqual(false);
          }),
        );

        test(
          `it should reject lockfile entries for a dependency named ".."`,
          makeTemporaryEnv({
            dependencies: {[`one-fixed-dep`]: `1.0.0`},
          }, {
            nodeLinker,
          }, async ({path, run}) => {
            await run(`install`);

            const lockfilePath = ppath.join(path, Filename.lockfile);
            const lockfile = await xfs.readFilePromise(lockfilePath, `utf8`);

            const tamperedLockfile = lockfile
              .replace(/^ {4}no-deps: "npm:1\.0\.0"$/m, `    "..": "npm:no-deps@1.0.0"`)
              .replace(/^"no-deps@npm:1\.0\.0":$/m, `"..@npm:no-deps@1.0.0":`);

            expect(tamperedLockfile).toContain(`"..@npm:no-deps@1.0.0":`);
            await xfs.writeFilePromise(lockfilePath, tamperedLockfile);

            await removeInstallArtifacts(path);
            await expect(run(`install`)).rejects.toThrow(`Invalid descriptor (..@npm:no-deps@1.0.0)`);

            await expect(xfs.readJsonPromise(ppath.join(path, Filename.manifest))).resolves.toMatchObject({
              dependencies: {[`one-fixed-dep`]: `1.0.0`},
            });

            await expect(xfs.existsPromise(ppath.join(path, `index.js`))).resolves.toEqual(false);
          }),
        );

        test(
          `it shouldn't install a dependency named "."`,
          makeTemporaryEnv({
            dependencies: {[`dot-alias`]: `1.0.0`},
          }, {
            nodeLinker,
          }, async ({path, run}) => {
            await run(`install`);

            await expect(xfs.existsPromise(ppath.join(path, `index.js`))).resolves.toEqual(false);
            await expect(xfs.existsPromise(ppath.join(path, Filename.nodeModules, `index.js`))).resolves.toEqual(false);
          }),
        );

        test(
          `it shouldn't install dependencies whose name contains backslashes`,
          makeTemporaryEnv({
            dependencies: {[`backslash-alias`]: `1.0.0`},
          }, {
            nodeLinker,
          }, async ({path, run}) => {
            await run(`install`);

            // On Windows those names would be written outside of node_modules
            await expect(xfs.existsPromise(ppath.join(ppath.dirname(path), `backslash-alias-pwn`))).resolves.toEqual(false);
            await expect(xfs.existsPromise(ppath.join(ppath.dirname(path), `pwn`))).resolves.toEqual(false);

            // Elsewhere they would be written as-is
            await expect(findEntriesWithBackslashes(path)).resolves.toEqual([]);
          }),
        );

        test(
          `it should only expose the binaries whose names are valid filenames`,
          makeTemporaryEnv({
            dependencies: {[`unsafe-bins`]: `1.0.0`},
          }, {
            nodeLinker,
          }, async ({path, run}) => {
            await run(`install`);

            const {stdout} = await run(`bin`, `--json`);
            const binaries = stdout.trim().split(`\n`).map(line => JSON.parse(line).name);
            expect(binaries).toEqual([`unsafe-bins`]);

            // Running any script requires writing wrappers for all the binaries
            await expect(run(`unsafe-bins`)).resolves.toMatchObject({
              stdout: `unsafe-bins\n`,
            });

            // On Windows this name would be written outside of node_modules
            await expect(xfs.existsPromise(ppath.join(ppath.dirname(path), `unsafe-bins-pwn`))).resolves.toEqual(false);
            await expect(findEntriesWithBackslashes(path)).resolves.toEqual([]);

            if (nodeLinker === `node-modules`) {
              const binEntries = await xfs.readdirPromise(ppath.join(path, Filename.nodeModules, `.bin` as Filename));
              expect(binEntries.filter(entry => !entry.endsWith(`.cmd`))).toEqual([`unsafe-bins`]);
            }
          }),
        );
      });
    }
  });
});
