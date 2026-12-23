import {Filename, ppath, xfs} from '@yarnpkg/fslib';

const LINKERS = [`node-modules`, `pnpm`, `pnp`];

// Creating symlinks on Windows requires specific privileges
const ifNotWin32It = process.platform !== `win32`
  ? test
  : test.skip;

describe(`Features`, () => {
  describe(`Package symlinks`, () => {
    for (const nodeLinker of LINKERS) {
      describe(`w/ ${nodeLinker}`, () => {
        ifNotWin32It(
          `it shouldn't change the permissions of the files the symlinks of a package point to`,
          makeTemporaryEnv({
            dependencies: {[`symlink-pkg`]: `file:./symlink-pkg`},
            // PnP only copies the packages it unplugs out of their archives
            dependenciesMeta: {[`symlink-pkg`]: {unplugged: true}},
          }, {
            nodeLinker,
          }, async ({path, run}) => {
            // Any file the user can access, outside of the project
            const targetPath = ppath.join(ppath.dirname(path), `secret.txt`);
            await xfs.writeFilePromise(targetPath, `secret\n`, {mode: 0o600});

            const packagePath = ppath.join(path, `symlink-pkg`);
            await xfs.mkdirPromise(packagePath);
            await xfs.writeJsonPromise(ppath.join(packagePath, Filename.manifest), {
              name: `symlink-pkg`,
              version: `1.0.0`,
            });

            await xfs.symlinkPromise(targetPath, ppath.join(packagePath, `secret.txt`));

            await run(`install`);

            expect((await xfs.statPromise(targetPath)).mode & 0o777).toEqual(0o600);
          }),
        );
      });
    }
  });
});
