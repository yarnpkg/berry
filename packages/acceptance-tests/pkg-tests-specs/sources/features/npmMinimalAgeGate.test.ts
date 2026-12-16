import {Filename, ppath, xfs, PortablePath} from '@yarnpkg/fslib';
import {parseSyml}                          from '@yarnpkg/parsers';

const {
  tests: {startPackageServer},
} = require(`pkg-tests-core`);

describe(`Features`, () => {
  describe(`npmMinimalAgeGate and npmPreapprovedPackages`, () => {
    describe(`add`, () => {
      test(
        `add should install the latest version allowed by the minimum release age`,
        makeTemporaryEnv({}, {
          npmMinimalAgeGate: `1d`,
        }, async ({run, source}) => {
          await run(`add`, `release-date`);
          await expect(source(`require('release-date/package.json')`)).resolves.toMatchObject({
            name: `release-date`,
            version: `1.1.0`,
          });
        }),
      );

      test(
        `it should fail when trying to install exact version that is newer than the minimum release age`,
        makeTemporaryEnv({}, {
          npmMinimalAgeGate: `1d`,
        }, async ({run}) => {
          await expect(run(`add`, `release-date@1.1.1`)).rejects.toThrowError(`All versions satisfying "1.1.1" are quarantined`);
        }),
      );

      test(
        `it should install older package versions when the minimum release age disallows the newest suitable version`,
        makeTemporaryEnv({}, {
          npmMinimalAgeGate: `1d`,
        }, async ({run, source}) => {
          await run(`add`, `release-date@^1.0.0`);

          await expect(source(`require('release-date/package.json')`)).resolves.toMatchObject({
            name: `release-date`,
            version: `1.1.0`,
          });
        }),
      );

      test(
        `it should install new version when excluded by a descriptor; while transitive dependencies are not excluded`,
        makeTemporaryEnv({}, {
          npmMinimalAgeGate: `1d`,
          npmPreapprovedPackages: [`release-date@^1.0.0`],
        }, async ({run, source}) => {
          await run(`add`, `release-date@^1.0.0`);

          await expect(source(`require('release-date')`)).resolves.toMatchObject({
            name: `release-date`,
            version: `1.1.1`,
            dependencies: {
              [`release-date-transitive`]: {
                name: `release-date-transitive`,
                version: `1.1.0`,
              },
            },
          });
        }),
      );

      test(
        `it should install new version when excluded by package ident`,
        makeTemporaryEnv({}, {
          npmMinimalAgeGate: `1d`,
          npmPreapprovedPackages: [`release-date`],
        }, async ({run, source}) => {
          await run(`add`, `release-date@^1.0.0`);

          await expect(source(`require('release-date/package.json')`)).resolves.toMatchObject({
            name: `release-date`,
            version: `1.1.1`,
          });
        }),
      );

      test(
        `it should not impact semver prioritization of newer versions when multiple versions meet the age requirement`,
        makeTemporaryEnv({}, {
          npmMinimalAgeGate: 0,
        }, async ({run, source}) => {
          await run(`add`, `release-date@^1.0.0`);

          await expect(source(`require('release-date/package.json')`)).resolves.toMatchObject({
            name: `release-date`,
            version: `1.1.1`,
          });
        }),
      );

      test(
        `it should work with scoped packages`,
        makeTemporaryEnv({}, {
          npmMinimalAgeGate: `1d`,
        }, async ({run}) => {
          await expect(run(`add`, `@scoped/release-date@1.1.1`)).rejects.toThrowError(`All versions satisfying "1.1.1" are quarantined`);
        }),
      );

      test(
        `it should install scoped package when excluded`,
        makeTemporaryEnv({}, {
          npmMinimalAgeGate: `1d`,
          npmPreapprovedPackages: [`@scoped/release-date`],
        }, async ({run, source}) => {
          await run(`add`, `@scoped/release-date@^1.0.0`);

          await expect(source(`require('@scoped/release-date/package.json')`)).resolves.toMatchObject({
            name: `@scoped/release-date`,
            version: `1.1.2`,
          });
        }),
      );

      test(
        `it should install scoped package when excluded by scoped glob pattern`,
        makeTemporaryEnv({}, {
          npmMinimalAgeGate: `1d`,
          npmPreapprovedPackages: [`@scoped/*`],
        }, async ({run, source}) => {
          await run(`add`, `@scoped/release-date@^1.0.0`);

          await expect(source(`require('@scoped/release-date/package.json')`)).resolves.toMatchObject({
            name: `@scoped/release-date`,
            version: `1.1.2`,
          });
        }),
      );

      test(
        `it should not install a version via add that is higher than the latest tag`,
        makeTemporaryEnv({
        }, {
          npmMinimalAgeGate: `1d`,
        }, async ({run, source}) => {
          await run(`add`, `@scoped/release-date`);

          await expect(source(`require('@scoped/release-date/package.json')`)).resolves.toMatchObject({
            name: `@scoped/release-date`,
            version: `1.1.0`,
          });
        }),
      );
    });
    describe(`install`, () => {
      test(
        `it should fail when trying to install exact version that is too new`,
        makeTemporaryEnv({
          dependencies: {[`release-date`]: `1.1.1`},
        }, {
          npmMinimalAgeGate: `1d`,
        }, async ({run}) => {
          await expect(run(`install`)).rejects.toThrowError(`All versions satisfying "1.1.1" are quarantined`);
        }),
      );

      test(
        `it should install older package versions when the minimum release age disallows the newest suitable version`,
        makeTemporaryEnv({
          dependencies: {[`release-date`]: `^1.0.0`},
        }, {
          npmMinimalAgeGate: `1d`,
        }, async ({run, source}) => {
          await run(`install`);

          await expect(source(`require('release-date/package.json')`)).resolves.toMatchObject({
            name: `release-date`,
            version: `1.1.0`,
          });
        }),
      );

      test(
        `it should install new version when excluded by a descriptor`,
        makeTemporaryEnv({
          dependencies: {[`release-date`]: `^1.0.0`},
        }, {
          npmMinimalAgeGate: `1d`,
          npmPreapprovedPackages: [`release-date@^1.0.0`],
        }, async ({run, source}) => {
          await run(`install`);

          await expect(source(`require('release-date/package.json')`)).resolves.toMatchObject({
            name: `release-date`,
            version: `1.1.1`,
          });
        }),
      );

      test(
        `it should install new version when excluded by package name glob pattern`,
        makeTemporaryEnv({
          dependencies: {[`release-date`]: `^1.0.0`},
        }, {
          npmMinimalAgeGate: `1d`,
          npmPreapprovedPackages: [`release-*`],
        }, async ({run, source}) => {
          await run(`install`);

          await expect(source(`require('release-date/package.json')`)).resolves.toMatchObject({
            name: `release-date`,
            version: `1.1.1`,
          });
        }),
      );

      test(
        `it should install new version when excluded by package ident`,
        makeTemporaryEnv({
          dependencies: {[`release-date`]: `^1.0.0`},
        }, {
          npmMinimalAgeGate: `1d`,
          npmPreapprovedPackages: [`release-date`],
        }, async ({run, source}) => {
          await run(`install`);

          await expect(source(`require('release-date/package.json')`)).resolves.toMatchObject({
            name: `release-date`,
            version: `1.1.1`,
          });
        }),
      );

      test(
        `it should not impact semver prioritization of newer versions when multiple versions meet the age requirement`,
        makeTemporaryEnv({
          dependencies: {[`release-date`]: `^1.0.0`},
        }, {
          npmMinimalAgeGate: 0,
        }, async ({run, source}) => {
          await run(`install`);

          await expect(source(`require('release-date/package.json')`)).resolves.toMatchObject({
            name: `release-date`,
            version: `1.1.1`,
          });
        }),
      );

      test(
        `it should work with scoped packages`,
        makeTemporaryEnv({
          dependencies: {[`@scoped/release-date`]: `1.1.1`},
        }, {
          npmMinimalAgeGate: `1d`,
        }, async ({run}) => {
          await expect(run(`install`)).rejects.toThrowError(`All versions satisfying "1.1.1" are quarantined`);
        }),
      );

      test(
        `it should install scoped package when excluded`,
        makeTemporaryEnv({
          dependencies: {[`@scoped/release-date`]: `^1.0.0`},
        }, {
          npmMinimalAgeGate: `1d`,
          npmPreapprovedPackages: [`@scoped/release-date`],
        }, async ({run, source}) => {
          await run(`install`);

          await expect(source(`require('@scoped/release-date/package.json')`)).resolves.toMatchObject({
            name: `@scoped/release-date`,
            version: `1.1.2`,
          });
        }),
      );

      test(
        `it should install scoped package when excluded by scoped glob pattern`,
        makeTemporaryEnv({
          dependencies: {[`@scoped/release-date`]: `^1.0.0`},
        }, {
          npmMinimalAgeGate: `1d`,
          npmPreapprovedPackages: [`@scoped/*`],
        }, async ({run, source}) => {
          await run(`install`);

          await expect(source(`require('@scoped/release-date/package.json')`)).resolves.toMatchObject({
            name: `@scoped/release-date`,
            version: `1.1.2`,
          });
        }),
      );

      test(
        `it should not install a version that is higher than the latest tag`,
        makeTemporaryEnv({
          dependencies: {[`@scoped/release-date`]: `latest`},
        }, {
          npmMinimalAgeGate: `1d`,
        }, async ({run, source}) => {
          await run(`install`);

          await expect(source(`require('@scoped/release-date/package.json')`)).resolves.toMatchObject({
            name: `@scoped/release-date`,
            version: `1.1.0`,
          });
        }),
      );
    });
    describe(`up`, () => {
      test(
        `it should update to the latest version allowed by the minimum release age`,
        makeTemporaryEnv({
          dependencies: {[`release-date`]: `^1.0.0`},
        }, {
          npmMinimalAgeGate: `1d`,
        }, async ({run, source}) => {
          await run(`install`);
          await run(`set`, `resolution`, `release-date@npm:^1.0.0`, `npm:1.0.0`);

          const preUpVersion = (await source(`require('release-date/package.json')`)).version;
          if (preUpVersion !== `1.0.0`)
            throw new Error(`Pre-up version is not 1.0.0`);

          await run(`up`, `release-date`);
          await expect(source(`require('release-date/package.json')`)).resolves.toMatchObject({
            name: `release-date`,
            version: `1.1.0`,
          });
        }),
      );
      test(
        `recursive should update to the latest version allowed by the minimum release age`,
        makeTemporaryEnv({
          dependencies: {[`release-date`]: `^1.0.0`},
        }, {
          // we are checking a transitive dependencies version, which the pnp will throw an error for
          // disabling these checks for the purpose of this test
          pnpFallbackMode: `all`,
          pnpMode: `loose`,
          npmMinimalAgeGate: `1d`,
        }, async ({run, source}) => {
          await run(`install`);
          await run(`set`, `resolution`, `release-date@npm:^1.0.0`, `npm:1.0.0`);
          await run(`set`, `resolution`, `release-date-transitive@npm:^1.0.0`, `npm:1.0.0`);

          const preUpVersion = (await source(`require('release-date/package.json')`)).version;
          const preUpVersionTransitive = (await source(`require('release-date/package.json')`)).version;
          if (preUpVersion !== `1.0.0` || preUpVersionTransitive !== `1.0.0`)
            throw new Error(`Pre-up version is not 1.0.0`);

          await run(`up`, `-R`, `*`);
          await expect(source(`require('release-date/package.json')`)).resolves.toMatchObject({
            name: `release-date`,
            version: `1.1.0`,
          });
          await expect(source(`require('release-date-transitive/package.json')`)).resolves.toMatchObject({
            name: `release-date-transitive`,
            version: `1.1.0`,
          });
        }),
      );

      test(
        `it should not update to a version that is higher than the latest tag`,
        makeTemporaryEnv({
          dependencies: {[`@scoped/release-date`]: `^1.0.0`},
        }, {
          npmMinimalAgeGate: `1d`,
        }, async ({run, source}) => {
          await run(`set`, `resolution`, `@scoped/release-date@npm:^1.0.0`, `npm:1.0.0`);

          await run(`up`, `@scoped/release-date`);

          await expect(source(`require('@scoped/release-date/package.json')`)).resolves.toMatchObject({
            name: `@scoped/release-date`,
            version: `1.1.0`,
          });
        }),
      );
    });
    describe(`dist-tags`, () => {
      test(
        `it should not install a version that is newer than the minimum release age through a dist-tag other than latest`,
        makeTemporaryEnv({
          dependencies: {[`release-date-tags`]: `next`},
        }, {
          npmMinimalAgeGate: `1d`,
        }, async ({run, source}) => {
          await run(`install`);

          await expect(source(`require('release-date-tags/package.json')`)).resolves.toMatchObject({
            name: `release-date-tags`,
            version: `1.1.0`,
          });
        }),
      );

      test(
        `it should fall back to an older prerelease when a prerelease dist-tag is newer than the minimum release age`,
        makeTemporaryEnv({
          dependencies: {[`release-date-tags`]: `beta`},
        }, {
          npmMinimalAgeGate: `1d`,
        }, async ({run, source}) => {
          await run(`install`);

          await expect(source(`require('release-date-tags/package.json')`)).resolves.toMatchObject({
            name: `release-date-tags`,
            version: `2.0.0-beta.1`,
          });
        }),
      );

      test(
        `it should install the version a dist-tag points to when it is older than the minimum release age`,
        makeTemporaryEnv({
          dependencies: {[`release-date-tags`]: `stable`},
        }, {
          npmMinimalAgeGate: `1d`,
        }, async ({run, source}) => {
          await run(`install`);

          await expect(source(`require('release-date-tags/package.json')`)).resolves.toMatchObject({
            name: `release-date-tags`,
            version: `1.0.0`,
          });
        }),
      );

      test(
        `it should fail when a dist-tag and all the lower versions are newer than the minimum release age`,
        makeTemporaryEnv({
          dependencies: {[`release-date-tags`]: `next`},
        }, {
          npmMinimalAgeGate: `30d`,
        }, async ({run}) => {
          await expect(run(`install`)).rejects.toThrowError(`The version for tag "next" is quarantined, and no lower version is available`);
        }),
      );

      test(
        `it should install the version a dist-tag points to when the package is preapproved`,
        makeTemporaryEnv({
          dependencies: {[`release-date-tags`]: `next`},
        }, {
          npmMinimalAgeGate: `1d`,
          npmPreapprovedPackages: [`release-date-tags`],
        }, async ({run, source}) => {
          await run(`install`);

          await expect(source(`require('release-date-tags/package.json')`)).resolves.toMatchObject({
            name: `release-date-tags`,
            version: `1.2.0`,
          });
        }),
      );

      test(
        `it should apply the minimum release age to dist-tags used by transitive dependencies`,
        makeTemporaryEnv({
          dependencies: {[`release-date-tags-dependent`]: `1.0.0`},
        }, {
          npmMinimalAgeGate: `1d`,
        }, async ({path, run}) => {
          await run(`install`);

          const lockfile = parseSyml(await xfs.readFilePromise(ppath.join(path, Filename.lockfile), `utf8`));
          expect(lockfile[`release-date-tags@npm:next`]).toMatchObject({
            resolution: `release-date-tags@npm:1.1.0`,
          });
        }),
      );

      test(
        `it should apply the minimum release age to aliased dist-tags`,
        makeTemporaryEnv({
          dependencies: {[`foo`]: `npm:release-date-tags@next`},
        }, {
          npmMinimalAgeGate: `1d`,
        }, async ({run, source}) => {
          await run(`install`);

          await expect(source(`require('foo/package.json')`)).resolves.toMatchObject({
            name: `release-date-tags`,
            version: `1.1.0`,
          });
        }),
      );

      test(
        `yarn add --fixed should not install a version that is newer than the minimum release age through a dist-tag`,
        makeTemporaryEnv({}, {
          npmMinimalAgeGate: `1d`,
        }, async ({path, run, source}) => {
          await run(`add`, `--fixed`, `release-date-tags@next`);

          await expect(xfs.readJsonPromise(ppath.join(path, Filename.manifest))).resolves.toMatchObject({
            dependencies: {[`release-date-tags`]: `next`},
          });

          await expect(source(`require('release-date-tags/package.json')`)).resolves.toMatchObject({
            name: `release-date-tags`,
            version: `1.1.0`,
          });
        }),
      );

      test(
        `yarn add --fixed --no-time-gate should install the version a dist-tag points to`,
        makeTemporaryEnv({}, {
          npmMinimalAgeGate: `1d`,
        }, async ({run, source}) => {
          await run(`add`, `--fixed`, `--no-time-gate`, `release-date-tags@next`);

          await expect(source(`require('release-date-tags/package.json')`)).resolves.toMatchObject({
            name: `release-date-tags`,
            version: `1.2.0`,
          });
        }),
      );

      test(
        `yarn dlx should not run a version that is newer than the minimum release age through a dist-tag`,
        makeTemporaryEnv({}, {
          npmMinimalAgeGate: `1d`,
        }, async ({run}) => {
          await expect(run(`dlx`, `-q`, `release-date-tags@next`)).resolves.toMatchObject({
            stdout: `1.1.0\n`,
          });
        }),
      );
    });
    describe(`npmScopes override`, () => {
      test(
        `scope override tightens the gate beyond the global value`,
        makeTemporaryEnv({}, async ({path, run}) => {
          const registryUrl = await startPackageServer();
          await xfs.writeJsonPromise(`${path}/.yarnrc.yml` as PortablePath, {
            npmMinimalAgeGate: `1m`,
            npmScopes: {
              scoped: {
                npmRegistryServer: registryUrl,
                npmMinimalAgeGate: `1d`,
              },
            },
          });

          await expect(run(`add`, `@scoped/release-date@1.1.1`)).rejects.toThrowError(`All versions satisfying "1.1.1" are quarantined`);
        }),
      );

      test(
        `scope override loosens the gate below the global value`,
        makeTemporaryEnv({}, async ({path, run, source}) => {
          const registryUrl = await startPackageServer();
          await xfs.writeJsonPromise(`${path}/.yarnrc.yml` as PortablePath, {
            npmMinimalAgeGate: `1d`,
            npmScopes: {
              scoped: {
                npmRegistryServer: registryUrl,
                npmMinimalAgeGate: 0,
              },
            },
          });

          await run(`add`, `@scoped/release-date@^1.0.0`);

          await expect(source(`require('@scoped/release-date/package.json')`)).resolves.toMatchObject({
            name: `@scoped/release-date`,
            version: `1.1.2`,
          });
        }),
      );

      test(
        `scope override does not affect unscoped packages`,
        makeTemporaryEnv({}, async ({path, run, source}) => {
          await xfs.writeJsonPromise(`${path}/.yarnrc.yml` as PortablePath, {
            npmMinimalAgeGate: `1d`,
            npmScopes: {
              scoped: {
                npmMinimalAgeGate: 0,
              },
            },
          });

          await run(`add`, `release-date@^1.0.0`);

          await expect(source(`require('release-date/package.json')`)).resolves.toMatchObject({
            name: `release-date`,
            version: `1.1.0`,
          });
        }),
      );

      test(
        `override on a different scope does not leak`,
        makeTemporaryEnv({}, async ({path, run}) => {
          await xfs.writeJsonPromise(`${path}/.yarnrc.yml` as PortablePath, {
            npmMinimalAgeGate: `1d`,
            npmScopes: {
              other: {
                npmMinimalAgeGate: 0,
              },
            },
          });

          await expect(run(`add`, `@scoped/release-date@1.1.1`)).rejects.toThrowError(`All versions satisfying "1.1.1" are quarantined`);
        }),
      );

      test(
        `scope override tightens the gate even when the global is disabled`,
        makeTemporaryEnv({}, async ({path, run}) => {
          const registryUrl = await startPackageServer();
          await xfs.writeJsonPromise(`${path}/.yarnrc.yml` as PortablePath, {
            npmMinimalAgeGate: 0,
            npmScopes: {
              scoped: {
                npmRegistryServer: registryUrl,
                npmMinimalAgeGate: `1d`,
              },
            },
          });

          await expect(run(`add`, `@scoped/release-date@1.1.1`)).rejects.toThrowError(`All versions satisfying "1.1.1" are quarantined`);
        }),
      );

      test(
        `scope inherits disabled global gate when unset`,
        makeTemporaryEnv({}, async ({path, run, source}) => {
          const registryUrl = await startPackageServer();
          await xfs.writeJsonPromise(`${path}/.yarnrc.yml` as PortablePath, {
            npmMinimalAgeGate: 0,
            npmScopes: {
              scoped: {
                npmRegistryServer: registryUrl,
              },
            },
          });

          const {stdout} = await run(`config`, `get`, `npmScopes`, `--json`);
          expect(JSON.parse(stdout).scoped.npmMinimalAgeGate).toBeNull();

          await run(`add`, `@scoped/release-date@^1.0.0`);

          await expect(source(`require('@scoped/release-date/package.json')`)).resolves.toMatchObject({
            name: `@scoped/release-date`,
            version: `1.1.2`,
          });
        }),
      );

      test(
        `--no-time-gate bypasses scope override`,
        makeTemporaryEnv({}, async ({path, run, source}) => {
          const registryUrl = await startPackageServer();
          await xfs.writeJsonPromise(`${path}/.yarnrc.yml` as PortablePath, {
            npmMinimalAgeGate: `1d`,
            npmScopes: {
              scoped: {
                npmRegistryServer: registryUrl,
                npmMinimalAgeGate: `7d`,
              },
            },
          });

          await run(`add`, `--no-time-gate`, `@scoped/release-date@1.1.2`);

          await expect(source(`require('@scoped/release-date/package.json')`)).resolves.toMatchObject({
            name: `@scoped/release-date`,
            version: `1.1.2`,
          });
        }),
      );
    });
    describe(`--no-time-gate`, () => {
      test(
        `yarn add should ignore the minimum release age when --no-time-gate is set`,
        makeTemporaryEnv({}, {
          npmMinimalAgeGate: `1d`,
        }, async ({run, source}) => {
          await run(`add`, `--no-time-gate`, `release-date@^1.0.0`);

          await expect(source(`require('release-date/package.json')`)).resolves.toMatchObject({
            name: `release-date`,
            version: `1.1.1`,
          });
        }),
      );

      test(
        `yarn add should ignore the minimum release age for exact versions when --no-time-gate is set`,
        makeTemporaryEnv({}, {
          npmMinimalAgeGate: `1d`,
        }, async ({run, source}) => {
          await run(`add`, `--no-time-gate`, `release-date@1.1.1`);

          await expect(source(`require('release-date/package.json')`)).resolves.toMatchObject({
            name: `release-date`,
            version: `1.1.1`,
          });
        }),
      );

      test(
        `yarn up should ignore the minimum release age when --no-time-gate is set`,
        makeTemporaryEnv({
          dependencies: {[`release-date`]: `^1.0.0`},
        }, {
          npmMinimalAgeGate: `1d`,
        }, async ({run, source}) => {
          await run(`install`);
          await run(`set`, `resolution`, `release-date@npm:^1.0.0`, `npm:1.0.0`);

          const preUpVersion = (await source(`require('release-date/package.json')`)).version;
          if (preUpVersion !== `1.0.0`)
            throw new Error(`Pre-up version is not 1.0.0`);

          await run(`up`, `--no-time-gate`, `release-date`);

          await expect(source(`require('release-date/package.json')`)).resolves.toMatchObject({
            name: `release-date`,
            version: `1.1.1`,
          });
        }),
      );

      test(
        `yarn up -R should ignore the minimum release age when --no-time-gate is set`,
        makeTemporaryEnv({
          dependencies: {[`release-date`]: `^1.0.0`},
        }, {
          npmMinimalAgeGate: `1d`,
          pnpFallbackMode: `all`,
          pnpMode: `loose`,
        }, async ({run, source}) => {
          await run(`install`);
          await run(`set`, `resolution`, `release-date@npm:^1.0.0`, `npm:1.0.0`);
          await run(`set`, `resolution`, `release-date-transitive@npm:^1.0.0`, `npm:1.0.0`);

          await run(`up`, `--no-time-gate`, `-R`, `*`);

          await expect(source(`require('release-date/package.json')`)).resolves.toMatchObject({
            name: `release-date`,
            version: `1.1.1`,
          });
          await expect(source(`require('release-date-transitive/package.json')`)).resolves.toMatchObject({
            name: `release-date-transitive`,
            version: `1.1.1`,
          });
        }),
      );
    });
  });
});
