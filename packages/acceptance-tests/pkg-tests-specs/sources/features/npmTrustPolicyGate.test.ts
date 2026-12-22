import {PortablePath, xfs} from '@yarnpkg/fslib';

const {
  tests: {startPackageServer},
} = require(`pkg-tests-core`);

describe(`Features`, () => {
  // provenance-downgrade@1.1.0 has a provenance attestation and 1.0.0 was published before it. The versions published
  // after it don't have one: 1.1.2 (which has other attestations), 1.2.0, and 1.0.1 (published last). 1.1.1 has no publish date.
  describe(`npmTrustPolicyGate`, () => {
    test(
      `it should install the newest version when the gate is disabled`,
      makeTemporaryEnv({}, async ({run, source}) => {
        await run(`add`, `provenance-downgrade`);

        await expect(source(`require('provenance-downgrade/package.json')`)).resolves.toMatchObject({
          version: `1.2.0`,
        });
      }),
    );

    test(
      `it should skip a version that lost its provenance when resolving a tag`,
      makeTemporaryEnv({}, {
        npmTrustPolicyGate: `no-remove`,
      }, async ({run, source}) => {
        await run(`add`, `provenance-downgrade`);

        await expect(source(`require('provenance-downgrade/package.json')`)).resolves.toMatchObject({
          version: `1.1.0`,
        });
      }),
    );

    test(
      `it should skip a version that lost its provenance when resolving a range`,
      makeTemporaryEnv({}, {
        npmTrustPolicyGate: `no-remove`,
      }, async ({run, source}) => {
        await run(`add`, `provenance-downgrade@^1.0.0`);

        await expect(source(`require('provenance-downgrade/package.json')`)).resolves.toMatchObject({
          version: `1.1.0`,
        });
      }),
    );

    test(
      `it should refuse an exact version that lost its provenance`,
      makeTemporaryEnv({}, {
        npmTrustPolicyGate: `no-remove`,
      }, async ({run}) => {
        await expect(run(`add`, `provenance-downgrade@1.2.0`)).rejects.toThrowError(`All versions satisfying "1.2.0" are quarantined`);
      }),
    );

    test(
      `it should allow a version published before any provenance existed`,
      makeTemporaryEnv({}, {
        npmTrustPolicyGate: `no-remove`,
      }, async ({run, source}) => {
        await run(`add`, `provenance-downgrade@1.0.0`);

        await expect(source(`require('provenance-downgrade/package.json')`)).resolves.toMatchObject({
          version: `1.0.0`,
        });
      }),
    );

    test(
      `it should allow a downgraded version listed in npmPreapprovedPackages`,
      makeTemporaryEnv({}, {
        npmTrustPolicyGate: `no-remove`,
        npmPreapprovedPackages: [`provenance-downgrade@1.2.0`],
      }, async ({run, source}) => {
        await run(`add`, `provenance-downgrade@^1.0.0`);

        await expect(source(`require('provenance-downgrade/package.json')`)).resolves.toMatchObject({
          version: `1.2.0`,
        });
      }),
    );

    test(
      `it should skip a release of an older line published after a version with provenance`,
      makeTemporaryEnv({}, {
        npmTrustPolicyGate: `no-remove`,
      }, async ({run, source}) => {
        await run(`add`, `provenance-downgrade@~1.0.0`);

        await expect(source(`require('provenance-downgrade/package.json')`)).resolves.toMatchObject({
          version: `1.0.0`,
        });
      }),
    );

    test(
      `it should refuse a version without a publish date when another version has provenance`,
      makeTemporaryEnv({}, {
        npmTrustPolicyGate: `no-remove`,
        npmMinimalAgeGate: 0,
      }, async ({run}) => {
        await expect(run(`add`, `provenance-downgrade@1.1.1`)).rejects.toThrowError(`All versions satisfying "1.1.1" are quarantined`);
      }),
    );

    test(
      `it should only count provenance attestations`,
      makeTemporaryEnv({}, {
        npmTrustPolicyGate: `no-remove`,
      }, async ({run}) => {
        await expect(run(`add`, `provenance-downgrade@1.1.2`)).rejects.toThrowError(`All versions satisfying "1.1.2" are quarantined`);
      }),
    );

    // provenance-prerelease@1.0.0-rc.1 has a provenance attestation; 1.0.0-rc.2 and 1.0.0, published after it, don't
    describe(`prereleases`, () => {
      test(
        `it should ignore prereleases when checking a stable version`,
        makeTemporaryEnv({}, {
          npmTrustPolicyGate: `no-remove`,
        }, async ({run, source}) => {
          await run(`add`, `provenance-prerelease@1.0.0`);

          await expect(source(`require('provenance-prerelease/package.json')`)).resolves.toMatchObject({
            version: `1.0.0`,
          });
        }),
      );

      test(
        `it should compare a prerelease with the prereleases published before it`,
        makeTemporaryEnv({}, {
          npmTrustPolicyGate: `no-remove`,
        }, async ({run}) => {
          await expect(run(`add`, `provenance-prerelease@1.0.0-rc.2`)).rejects.toThrowError(`All versions satisfying "1.0.0-rc.2" are quarantined`);
        }),
      );
    });

    // @scoped/release-date@1.0.0 has a provenance attestation; the versions published after it don't
    describe(`npmScopes override`, () => {
      test(
        `it should use the global value for a scope that doesn't set the gate`,
        makeTemporaryEnv({}, async ({path, run}) => {
          await xfs.writeJsonPromise(`${path}/.yarnrc.yml` as PortablePath, {
            npmTrustPolicyGate: `no-remove`,
            npmScopes: {
              scoped: {
                npmRegistryServer: await startPackageServer(),
              },
            },
          });

          await expect(run(`add`, `@scoped/release-date@1.1.0`)).rejects.toThrowError(`All versions satisfying "1.1.0" are quarantined`);
        }),
      );

      test(
        `it should let a scope enable the gate when it's globally disabled`,
        makeTemporaryEnv({}, async ({path, run, source}) => {
          await xfs.writeJsonPromise(`${path}/.yarnrc.yml` as PortablePath, {
            npmScopes: {
              scoped: {
                npmRegistryServer: await startPackageServer(),
                npmTrustPolicyGate: `no-remove`,
              },
            },
          });

          await run(`add`, `@scoped/release-date@^1.0.0`, `provenance-downgrade@^1.0.0`);

          await expect(source(`require('@scoped/release-date/package.json')`)).resolves.toMatchObject({
            version: `1.0.0`,
          });
          await expect(source(`require('provenance-downgrade/package.json')`)).resolves.toMatchObject({
            version: `1.2.0`,
          });
        }),
      );

      test(
        `it should let a scope disable the gate when it's globally enabled`,
        makeTemporaryEnv({}, async ({path, run, source}) => {
          await xfs.writeJsonPromise(`${path}/.yarnrc.yml` as PortablePath, {
            npmTrustPolicyGate: `no-remove`,
            npmScopes: {
              scoped: {
                npmRegistryServer: await startPackageServer(),
                npmTrustPolicyGate: `off`,
              },
            },
          });

          await run(`add`, `@scoped/release-date@^1.0.0`, `provenance-downgrade@^1.0.0`);

          await expect(source(`require('@scoped/release-date/package.json')`)).resolves.toMatchObject({
            version: `1.1.2`,
          });
          await expect(source(`require('provenance-downgrade/package.json')`)).resolves.toMatchObject({
            version: `1.1.0`,
          });
        }),
      );
    });
  });
});
