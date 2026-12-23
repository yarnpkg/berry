import {structUtils}              from '@yarnpkg/core';
import {Filename, ppath, xfs}     from '@yarnpkg/fslib';
import {parseSyml, stringifySyml} from '@yarnpkg/parsers';

const tests: Array<[initial: string, replacement: string, valid: boolean]> = [
  [`no-deps@npm:^1.0.0`, `no-deps@npm:2.0.0`, false],
  [`no-deps@npm:^1.0.0`, `no-deps@npm:1.0.0`, true],

  [`no-deps@npm:^1.0.0`, `no-deps-bins@npm:1.0.0`, false],
  [`no-deps@npm:no-deps-bins@^1.0.0`, `no-deps-bins@npm:1.0.0`, true],

  [`util-deprecate@https://github.com/yarnpkg/util-deprecate.git#commit=4bcc600d20e3a53ea27fa52c4d1fc49cc2d0eabb`, `util-deprecate@https://github.com/yarnpkg/util-deprecate.git`, false],
  [`util-deprecate@https://github.com/yarnpkg/util-deprecate.git#commit=4bcc600d20e3a53ea27fa52c4d1fc49cc2d0eabb`, `util-deprecate@https://github.com/yarnpkg/util-deprecate.git#commit=475fb6857cd23fafff20c1be846c1350abf8e6d4`, false],
  [`util-deprecate@https://github.com/yarnpkg/util-deprecate.git#commit=4bcc600d20e3a53ea27fa52c4d1fc49cc2d0eabb`, `util-deprecate@https://github.com/yarnpkg/util-deprecate.git#commit=4bcc600d20e3a53ea27fa52c4d1fc49cc2d0eabb`, true],
];

describe(`Features`, () => {
  for (const [initial, replacement, valid] of tests) {
    it(
      `should ${valid ? `allow` : `prevent`} resolving "${initial}" with "${replacement}"`,
      makeTemporaryEnv({}, {
        // We don't care about this flag; in an actual attack,
        // the hash would be correct
        checksumBehavior: `ignore`,
        approvedGitRepositories: [
          `https://github.com/yarnpkg/util-deprecate.git`,
        ],
      }, async ({path, run, source}) => {
        await run(`add`, replacement);

        const lockfilePath = ppath.join(path, Filename.lockfile);
        const lockfileContent = await xfs.readFilePromise(lockfilePath, `utf8`);
        const lockfileData = parseSyml(lockfileContent);

        lockfileData[initial] = {
          version: lockfileData[replacement].version,
          resolution: replacement,
          languageName: lockfileData[replacement].languageName,
          linkType: lockfileData[replacement].linkType,
        };

        await xfs.writeFilePromise(lockfilePath, stringifySyml(lockfileData));

        const manifestPath = ppath.join(path, Filename.manifest);
        const manifestData = await xfs.readJsonPromise(manifestPath);

        const descriptor = structUtils.parseDescriptor(initial);
        manifestData.dependencies = {
          [structUtils.stringifyIdent(descriptor)]: descriptor.range,
        };

        await xfs.writeJsonPromise(manifestPath, manifestData);

        const check = run(`install`, `--check-resolutions`);
        if (valid) {
          await check;
        } else {
          await expect(check).rejects.toThrow(/YN0078/);
        }
      }),
    );
  }
});

const {
  tests: {startPackageServer},
} = require(`pkg-tests-core`);

const archiveUrlTests: Array<[name: string, dependency: [string, string], lockfileKey: string, getArchiveUrl: (registryUrl: string) => string, valid: boolean]> = [
  [`an archive url that the registry doesn't serve for this version`, [`no-deps`, `^1.0.0`], `no-deps@npm:^1.0.0`, registryUrl => `${registryUrl}/no-deps/-/no-deps-2.0.0.tgz`, false],
  [`an archive url on another host`, [`no-deps`, `^1.0.0`], `no-deps@npm:^1.0.0`, registryUrl => `http://127.0.0.1:${new URL(registryUrl).port}/no-deps/-/no-deps-2.0.0.tgz`, false],
  [`an archive url that the registry doesn't serve for this version (alias)`, [`no-deps`, `npm:no-deps-bins@^1.0.0`], `no-deps@npm:no-deps-bins@^1.0.0`, registryUrl => `${registryUrl}/no-deps-bins/-/no-deps-bins-2.0.0.tgz`, false],
  [`the archive url that the registry serves for this version`, [`unconventional-tarball`, `^1.0.0`], `unconventional-tarball@npm:^1.0.0`, registryUrl => `${registryUrl}/unconventional-tarball/tralala/unconventional-tarball-1.0.0.tgz`, true],
];

describe(`Features`, () => {
  describe(`checkResolutions with archive urls`, () => {
    for (const [name, [dependencyName, dependencyRange], lockfileKey, getArchiveUrl, valid] of archiveUrlTests) {
      for (const flags of [[`--check-resolutions`], []]) {
        it(
          `should ${valid ? `allow` : `prevent`} resolving "${lockfileKey}" with ${name}${flags.length === 0 ? ` (hardened mode)` : ``}`,
          makeTemporaryEnv({
            dependencies: {[dependencyName]: dependencyRange},
          }, {
            // We don't care about this flag; in an actual attack,
            // the hash would be correct
            checksumBehavior: `ignore`,
            unsafeHttpWhitelist: [`localhost`, `127.0.0.1`],
          }, async ({path, run, source}) => {
            await run(`install`);

            const registryUrl = await startPackageServer();
            const archiveUrl = getArchiveUrl(registryUrl);

            const lockfilePath = ppath.join(path, Filename.lockfile);
            const lockfileData = parseSyml(await xfs.readFilePromise(lockfilePath, `utf8`));

            const lockedLocator = structUtils.parseLocator(lockfileData[lockfileKey].resolution);
            const {selector} = structUtils.parseRange(lockedLocator.reference);

            lockfileData[lockfileKey].resolution = structUtils.stringifyLocator(structUtils.makeLocator(lockedLocator, structUtils.makeRange({
              protocol: `npm:`,
              source: null,
              selector,
              params: {__archiveUrl: archiveUrl},
            })));

            await xfs.writeFilePromise(lockfilePath, stringifySyml(lockfileData));
            await xfs.removePromise(ppath.join(path, `.yarn/cache`));

            const check = flags.length > 0
              ? run(`install`, ...flags)
              : run(`install`, {env: {YARN_ENABLE_HARDENED_MODE: `1`}});

            if (valid) {
              await check;
            } else {
              await expect(check).rejects.toThrow(/YN0078/);
            }
          }),
        );
      }
    }
  });
});
