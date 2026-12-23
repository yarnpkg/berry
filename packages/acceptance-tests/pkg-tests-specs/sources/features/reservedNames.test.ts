import {Filename, PortablePath, ppath, xfs} from '@yarnpkg/fslib';

const LINKERS = [`node-modules`, `pnpm`, `pnp`];

async function findEntriesNamed(dir: PortablePath, name: Filename): Promise<Array<PortablePath>> {
  const results: Array<PortablePath> = [];

  for (const entry of await xfs.readdirPromise(dir, {withFileTypes: true})) {
    const entryPath = ppath.join(dir, entry.name);

    if (entry.name === name)
      results.push(entryPath);

    if (entry.isDirectory() && entry.name !== `.yarn`) {
      results.push(...await findEntriesNamed(entryPath, name));
    }
  }

  return results;
}

describe(`Features`, () => {
  describe(`Reserved package names`, () => {
    for (const nodeLinker of LINKERS) {
      describe(`w/ ${nodeLinker}`, () => {
        test(
          `it shouldn't install a dependency named ".bin" in place of the binaries folder`,
          makeTemporaryEnv({
            dependencies: {
              [`dotbin-alias`]: `1.0.0`,
              [`has-bin-entries`]: `1.0.0`,
            },
          }, {
            nodeLinker,
          }, async ({path, run}) => {
            await run(`install`);

            // The ".bin" dependency would otherwise be extracted into the
            // folder where the linker writes the binaries (which tools add
            // to the PATH), adding its own executables to it
            for (const binFolder of await findEntriesNamed(path, `.bin` as Filename)) {
              await expect(xfs.existsPromise(ppath.join(binFolder, Filename.manifest))).resolves.toEqual(false);
              await expect(xfs.existsPromise(ppath.join(binFolder, `dotbin-payload`))).resolves.toEqual(false);
            }

            if (nodeLinker === `node-modules`) {
              const binEntries = await xfs.readdirPromise(ppath.join(path, Filename.nodeModules, `.bin` as Filename));
              expect(binEntries.filter(entry => !entry.endsWith(`.cmd`)).sort()).toEqual([
                `has-bin-entries`,
                `has-bin-entries-get-pwd`,
                `has-bin-entries-with-exit-code`,
                `has-bin-entries-with-relative-require`,
                `has-bin-entries-with-require`,
              ]);
            }

            await expect(run(`has-bin-entries`, `foo`)).resolves.toMatchObject({
              stdout: `foo\n`,
            });
          }),
        );
      });
    }
  });
});
