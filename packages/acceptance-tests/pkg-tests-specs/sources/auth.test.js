const {structUtils}                   = require(`@yarnpkg/core`);
const {Filename, ppath, xfs}          = require(`@yarnpkg/fslib`);
const {parseSyml, stringifySyml}      = require(`@yarnpkg/parsers`);
const http                            = require(`http`);
const {
  fs: {writeFile},
  tests: {startPackageServer, validLogins},
} = require(`pkg-tests-core`);

/**
 * Starts a server on another origin than the registry, which records the
 * authorization header of each request and serves the tarball found at
 * `tarballUrl` on the registry.
 */
async function startArchiveServer(tarballUrl) {
  const authorizations = [];

  const server = http.createServer((req, res) => {
    authorizations.push(req.headers.authorization);

    http.get(tarballUrl, upstream => {
      res.writeHead(upstream.statusCode, upstream.headers);
      upstream.pipe(res);
    });
  });

  server.unref();
  await new Promise(resolve => server.listen(0, `127.0.0.1`, resolve));

  return {
    url: `http://127.0.0.1:${server.address().port}`,
    authorizations,
    close: () => server.close(),
  };
}

async function pointLockfileToArchiveUrl(path, key, archiveUrl) {
  const lockfilePath = ppath.join(path, Filename.lockfile);
  const lockfileData = parseSyml(await xfs.readFilePromise(lockfilePath, `utf8`));

  const lockedLocator = structUtils.parseLocator(lockfileData[key].resolution);

  lockfileData[key].resolution = structUtils.stringifyLocator(structUtils.makeLocator(lockedLocator, structUtils.makeRange({
    protocol: `npm:`,
    source: null,
    selector: structUtils.parseRange(lockedLocator.reference).selector,
    params: {__archiveUrl: archiveUrl},
  })));

  await xfs.writeFilePromise(lockfilePath, stringifySyml(lockfileData));
  await xfs.removePromise(ppath.join(path, `.yarn/cache`));
}

const INVALID_AUTH_TOKEN = `a24cb960-e6a5-45fc-b9ab-0f9fe0aaae57`;
const INVALID_AUTH_IDENT = `dXNlcm5hbWU6bm90IHRoZSByaWdodCBwYXNzd29yZA==`; // username:not the right password

describe(`Auth tests`, () => {
  test(
    `it should fail to install unscoped packages which require authentication if no authentication is configured`,
    makeTemporaryEnv(
      {
        dependencies: {[`private-package`]: `1.0.0`},
      },
      async ({path, run, source}) => {
        // Rejected by 401 error from registry so no validation on the error message
        await expect(run(`install`)).rejects.toThrow();
      },
    ),
  );

  test(
    `it should fail to install scoped packages which require authentication if no authentication is configured`,
    makeTemporaryEnv(
      {
        dependencies: {[`@private/package`]: `1.0.0`},
      },
      async ({path, run, source}) => {
        // Rejected by 401 error from registry so no validation on the error message
        await expect(run(`install`)).rejects.toThrow();
      },
    ),
  );

  test(
    `it should fail to install packages which if npmAlwaysAuth is set to true without auth present`,
    makeTemporaryEnv(
      {
        dependencies: {[`no-deps`]: `1.0.0`},
      },
      async ({path, run, source}) => {
        await writeFile(`${path}/.yarnrc.yml`, `npmAlwaysAuth: true\n`);

        await expect(run(`install`)).rejects.toThrowError(/No authentication configured for request/);
      },
    ),
  );

  test(
    `it should fail to install unscoped packages which require authentication if an authentication token is configured but always-auth is false`,
    makeTemporaryEnv(
      {
        dependencies: {[`private-package`]: `1.0.0`},
      },
      async ({path, run, source}) => {
        await writeFile(`${path}/.yarnrc.yml`, `npmAuthToken: "${validLogins.fooUser.npmAuthToken}"\n`);

        // Rejected by 401 error from registry so no validation on the error message
        await expect(run(`install`)).rejects.toThrow();
      },
    ),
  );

  test(
    `it should install scoped packages which require authentication if an authentication token is configured`,
    makeTemporaryEnv(
      {
        dependencies: {[`@private/package`]: `1.0.0`},
      },
      async ({path, run, source}) => {
        await writeFile(`${path}/.yarnrc.yml`, `npmAuthToken: "${validLogins.fooUser.npmAuthToken}"\n`);

        await run(`install`);

        await expect(source(`require('@private/package')`)).resolves.toMatchObject({
          name: `@private/package`,
          version: `1.0.0`,
        });
      },
    ),
  );

  test(
    `it should install scoped packages which require authentication if an authentication token is configured at the scope level`,
    makeTemporaryEnv(
      {
        dependencies: {[`@private/package`]: `1.0.0`},
      },
      async ({path, run, source}) => {
        const url = await startPackageServer();

        await writeFile(`${path}/.yarnrc.yml`, [
          `npmScopes:`,
          `  private:`,
          `    npmRegistryServer: "${url}"`,
          `    npmAuthToken: "${validLogins.fooUser.npmAuthToken}"`,
        ].join(`\n`));

        await run(`install`);

        await expect(source(`require('@private/package')`)).resolves.toMatchObject({
          name: `@private/package`,
          version: `1.0.0`,
        });
      },
    ),
  );

  test(
    `it should install unscoped packages which require authentication if npmAlwaysAuth is set to true and an authentication token is present`,
    makeTemporaryEnv(
      {
        dependencies: {[`private-package`]: `1.0.0`},
      },
      async ({path, run, source}) => {
        await writeFile(`${path}/.yarnrc.yml`, `npmAuthToken: "${validLogins.fooUser.npmAuthToken}"\nnpmAlwaysAuth: true\n`);

        await run(`install`);

        await expect(source(`require('private-package')`)).resolves.toMatchObject({
          name: `private-package`,
          version: `1.0.0`,
        });
      },
    ),
  );

  test(
    `it should fail to install unscoped packages which require authentication if an authentication ident is configured but always-auth is false`,
    makeTemporaryEnv(
      {
        dependencies: {[`private-package`]: `1.0.0`},
      },
      async ({path, run, source}) => {
        await writeFile(`${path}/.yarnrc.yml`, `npmAuthIdent: "${validLogins.fooUser.npmAuthIdent.encoded}"\n`);

        // Rejected by 401 error from registry so no validation on the error message
        await expect(run(`install`)).rejects.toThrow();
      },
    ),
  );

  test(
    `it should install scoped packages which require authentication if an authentication ident is configured`,
    makeTemporaryEnv(
      {
        dependencies: {[`@private/package`]: `1.0.0`},
      },
      async ({path, run, source}) => {
        await writeFile(`${path}/.yarnrc.yml`, `npmAuthIdent: "${validLogins.fooUser.npmAuthIdent.encoded}"\n`);

        await run(`install`);

        await expect(source(`require('@private/package')`)).resolves.toMatchObject({
          name: `@private/package`,
          version: `1.0.0`,
        });
      },
    ),
  );

  test(
    `it should support non-base64 encoded authentication ident`,
    makeTemporaryEnv(
      {
        dependencies: {[`@private/package`]: `1.0.0`},
      },
      async ({path, run, source}) => {
        await writeFile(`${path}/.yarnrc.yml`, `npmAuthIdent: "${validLogins.fooUser.npmAuthIdent.decoded}"\n`);

        await run(`install`);

        await expect(source(`require('@private/package')`)).resolves.toMatchObject({
          name: `@private/package`,
          version: `1.0.0`,
        });
      },
    ),
  );

  test(
    `it should install scoped packages which require authentication if an authentication ident is configured at the scope level`,
    makeTemporaryEnv(
      {
        dependencies: {[`@private/package`]: `1.0.0`},
      },
      async ({path, run, source}) => {
        const url = await startPackageServer();

        await writeFile(`${path}/.yarnrc.yml`, [
          `npmScopes:`,
          `  private:`,
          `    npmRegistryServer: "${url}"`,
          `    npmAuthToken: ${validLogins.fooUser.npmAuthToken}`,
        ].join(`\n`));

        await run(`install`);

        await expect(source(`require('@private/package')`)).resolves.toMatchObject({
          name: `@private/package`,
          version: `1.0.0`,
        });
      },
    ),
  );

  test(
    `it should normalize registries url keys`,
    makeTemporaryEnv(
      {
        dependencies: {[`@private/package`]: `1.0.0`},
      },
      async ({path, run, source}) => {
        const url = await startPackageServer();

        await writeFile(`${path}/.yarnrc.yml`, [
          `npmScopes:`,
          `  private:`,
          `    npmRegistryServer: "${url}"`,
          `npmRegistries:`,
          `  "${url}/":`,  // Testing the trailing `/`
          `    npmAuthToken: ${validLogins.fooUser.npmAuthToken}`,
        ].join(`\n`));

        await run(`install`);

        await expect(source(`require('@private/package')`)).resolves.toMatchObject({
          name: `@private/package`,
          version: `1.0.0`,
        });
      },
    ),
  );

  test(
    `it should install unscoped packages which require authentication if npmAlwaysAuth is set to true and an authentication ident is present`,
    makeTemporaryEnv(
      {
        dependencies: {[`private-package`]: `1.0.0`},
      },
      async ({path, run, source}) => {
        await writeFile(`${path}/.yarnrc.yml`, `npmAuthToken: "${validLogins.fooUser.npmAuthToken}"\nnpmAlwaysAuth: true\n`);

        await run(`install`);

        await expect(source(`require('private-package')`)).resolves.toMatchObject({
          name: `private-package`,
          version: `1.0.0`,
        });
      },
    ),
  );

  test(
    `it should install unconventional scoped packages which require authentication if an authentication token is configured`,
    makeTemporaryEnv(
      {
        dependencies: {[`@private/unconventional-tarball`]: `1.0.0`},
      },
      async ({path, run, source}) => {
        await writeFile(`${path}/.yarnrc.yml`, `npmAuthToken: "${validLogins.fooUser.npmAuthToken}"\n`);

        await run(`install`);

        await expect(source(`require('@private/unconventional-tarball')`)).resolves.toMatchObject({
          name: `@private/unconventional-tarball`,
          version: `1.0.0`,
        });
      },
    ),
  );

  test(
    `it should install unconventional scoped packages which require authentication if npmAlwaysAuth is set to true and an authentication ident is present`,
    makeTemporaryEnv(
      {
        dependencies: {[`@private/unconventional-tarball`]: `1.0.0`},
      },
      async ({path, run, source}) => {
        await writeFile(`${path}/.yarnrc.yml`, `npmAuthToken: "${validLogins.fooUser.npmAuthToken}"\nnpmAlwaysAuth: true\n`);

        await run(`install`);

        await expect(source(`require('@private/unconventional-tarball')`)).resolves.toMatchObject({
          name: `@private/unconventional-tarball`,
          version: `1.0.0`,
        });
      },
    ),
  );

  test(
    `it should install unconventional unscoped packages which require authentication if npmAlwaysAuth is set to true and an authentication ident is present`,
    makeTemporaryEnv(
      {
        dependencies: {[`private-unconventional-tarball`]: `1.0.0`},
      },
      async ({path, run, source}) => {
        await writeFile(`${path}/.yarnrc.yml`, `npmAuthToken: "${validLogins.fooUser.npmAuthToken}"\nnpmAlwaysAuth: true\n`);

        await run(`install`);

        await expect(source(`require('private-unconventional-tarball')`)).resolves.toMatchObject({
          name: `private-unconventional-tarball`,
          version: `1.0.0`,
        });
      },
    ),
  );

  test(
    `it should fail when an invalid authenticaation token is used`,
    makeTemporaryEnv(
      {
        dependencies: {[`private-package`]: `1.0.0`},
      },
      async ({path, run, source}) => {
        await writeFile(`${path}/.yarnrc.yml`, `npmAuthToken: "${INVALID_AUTH_TOKEN}"\nnpmAlwaysAuth: true\n`);

        await expect(run(`install`)).rejects.toThrow();
      },
    ),
  );

  test(
    `it should fail when an invalid authentication ident is used`,
    makeTemporaryEnv(
      {
        dependencies: {[`private-package`]: `1.0.0`},
      },
      async ({path, run, source}) => {
        await writeFile(`${path}/.yarnrc.yml`, `npmAuthIdent: "${INVALID_AUTH_IDENT}"\nnpmAlwaysAuth: true\n`);

        await expect(run(`install`)).rejects.toThrow();
      },
    ),
  );

  test(
    `it shouldn't send the scope credentials to an archive url on another origin than the registry`,
    makeTemporaryEnv(
      {
        dependencies: {[`@types/no-deps`]: `1.0.0`},
      },
      {
        unsafeHttpWhitelist: [`localhost`, `127.0.0.1`],
      },
      async ({path, run, source}) => {
        const registryUrl = await startPackageServer();
        await writeFile(`${path}/.yarnrc.yml`, `npmScopes:\n  types:\n    npmRegistryServer: "${registryUrl}"\n    npmAuthToken: "${validLogins.fooUser.npmAuthToken}"\n`);

        await run(`install`);

        const archiveServer = await startArchiveServer(`${registryUrl}/@types/no-deps/-/no-deps-1.0.0.tgz`);

        try {
          await pointLockfileToArchiveUrl(path, `@types/no-deps@npm:1.0.0`, `${archiveServer.url}/no-deps-1.0.0.tgz`);
          await run(`install`);

          expect(archiveServer.authorizations).toHaveLength(1);
          expect(archiveServer.authorizations[0]).toBeUndefined();
        } finally {
          archiveServer.close();
        }

        await expect(source(`require('@types/no-deps/package.json')`)).resolves.toMatchObject({
          name: `@types/no-deps`,
          version: `1.0.0`,
        });
      },
    ),
  );

  test(
    `it shouldn't send the npmAlwaysAuth credentials to an archive url on another origin than the registry`,
    makeTemporaryEnv(
      {
        dependencies: {[`no-deps`]: `1.0.0`},
      },
      {
        unsafeHttpWhitelist: [`localhost`, `127.0.0.1`],
      },
      async ({path, run, source}) => {
        const registryUrl = await startPackageServer();
        await writeFile(`${path}/.yarnrc.yml`, `npmAuthToken: "${validLogins.fooUser.npmAuthToken}"\nnpmAlwaysAuth: true\n`);

        await run(`install`);

        const archiveServer = await startArchiveServer(`${registryUrl}/no-deps/-/no-deps-1.0.0.tgz`);

        try {
          await pointLockfileToArchiveUrl(path, `no-deps@npm:1.0.0`, `${archiveServer.url}/no-deps-1.0.0.tgz`);
          await run(`install`);

          expect(archiveServer.authorizations).toHaveLength(1);
          expect(archiveServer.authorizations[0]).toBeUndefined();
        } finally {
          archiveServer.close();
        }
      },
    ),
  );

  test(
    `it should send the credentials configured for the origin of an archive url through npmRegistries`,
    makeTemporaryEnv(
      {
        dependencies: {[`@types/no-deps`]: `1.0.0`},
      },
      {
        unsafeHttpWhitelist: [`localhost`, `127.0.0.1`],
      },
      async ({path, run, source}) => {
        const registryUrl = await startPackageServer();
        const archiveServer = await startArchiveServer(`${registryUrl}/@types/no-deps/-/no-deps-1.0.0.tgz`);

        try {
          await writeFile(`${path}/.yarnrc.yml`, [
            `npmScopes:`,
            `  types:`,
            `    npmRegistryServer: "${registryUrl}"`,
            `    npmAuthToken: "${validLogins.fooUser.npmAuthToken}"`,
            `npmRegistries:`,
            `  "${archiveServer.url}":`,
            `    npmAuthToken: "${validLogins.barUser.npmAuthToken}"`,
            ``,
          ].join(`\n`));

          await run(`install`);

          await pointLockfileToArchiveUrl(path, `@types/no-deps@npm:1.0.0`, `${archiveServer.url}/no-deps-1.0.0.tgz`);
          await run(`install`);

          expect(archiveServer.authorizations).toEqual([`Bearer ${validLogins.barUser.npmAuthToken}`]);
        } finally {
          archiveServer.close();
        }
      },
    ),
  );
});
