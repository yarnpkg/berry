import {Project, semverUtils, structUtils}         from '@yarnpkg/core';
import {npath, xfs}                                from '@yarnpkg/fslib';
import http                                        from 'http';
import {AddressInfo}                               from 'net';

import {NpmSemverResolver, selectMatchingVersions} from '../sources/NpmSemverResolver';

import {makeConfiguration}                         from './_makeConfiguration';

const select = (rangeString: string, versions: Array<string>) => {
  const range = semverUtils.validRange(rangeString);
  if (range === null)
    throw new Error(`Invalid range: ${rangeString}`);

  return selectMatchingVersions(range, versions).map(version => version.raw);
};

describe(`NpmSemverResolver`, () => {
  describe(`getSatisfying`, () => {
    let server: http.Server;
    let registry: string;

    beforeAll(async () => {
      server = http.createServer((request, response) => {
        response.writeHead(200, {[`Content-Type`]: `application/json`});
        response.end(JSON.stringify({
          [`dist-tags`]: {latest: `1.0.0`},
          versions: {
            // Unconventional archive url, so the locator is bound to it
            [`1.0.0`]: {dist: {tarball: `${registry}/foo/-/archive.tgz`}},
          },
        }));
      });

      await new Promise<void>(resolve => server.listen(0, `127.0.0.1`, resolve));
      registry = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    afterAll(async () => {
      await new Promise<void>((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
      });
    });

    async function makeResolveOptions() {
      const directory = await xfs.mktempPromise();
      const configuration = await makeConfiguration();
      configuration.use(`test`, {
        globalFolder: npath.fromPortablePath(directory),
        npmRegistryServer: registry,
        unsafeHttpWhitelist: [`127.0.0.1`],
      }, directory, {overwrite: true});

      return {project: new Project(directory, {configuration})} as any;
    }

    const ident = structUtils.makeIdent(null, `foo`);
    const descriptor = structUtils.makeDescriptor(ident, `npm:*`);

    const makeLocator = (version: string, archiveUrl: string) => {
      return structUtils.makeLocator(ident, structUtils.makeRange({protocol: `npm:`, source: null, selector: version, params: {__archiveUrl: archiveUrl}}));
    };

    it(`should match when the reference contains the __archiveUrl served by the registry`, async () => {
      const resolver = new NpmSemverResolver();
      const locator = makeLocator(`1.0.0`, `${registry}/foo/-/archive.tgz`);

      const results = await resolver.getSatisfying(descriptor, {}, [locator], await makeResolveOptions());

      expect(results.locators.length).toEqual(1);
      expect(results.locators[0].locatorHash).toEqual(locator.locatorHash);
    });

    it(`shouldn't match when the reference contains an __archiveUrl not served by the registry`, async () => {
      const resolver = new NpmSemverResolver();
      const locator = makeLocator(`1.0.0`, `https://example.org/foo.tgz`);

      const results = await resolver.getSatisfying(descriptor, {}, [locator], await makeResolveOptions());

      expect(results.locators).toEqual([]);
    });

    it(`shouldn't match when the reference contains an __archiveUrl for a version unknown to the registry`, async () => {
      const resolver = new NpmSemverResolver();
      const locator = makeLocator(`1.0.1`, `${registry}/foo/-/archive.tgz`);

      const results = await resolver.getSatisfying(descriptor, {}, [locator], await makeResolveOptions());

      expect(results.locators).toEqual([]);
    });
  });

  describe(`resolve`, () => {
    // The scripts each package of the fake registry publishes, keyed by name
    const scriptsByName = new Map<string, Record<string, string>>();

    let server: http.Server;
    let registry: string;

    beforeAll(async () => {
      server = http.createServer((request, response) => {
        const name = decodeURIComponent(request.url!.slice(1));

        const scripts = scriptsByName.get(name);
        if (typeof scripts === `undefined`) {
          response.writeHead(404);
          response.end();
          return;
        }

        response.writeHead(200, {[`Content-Type`]: `application/json`});
        response.end(JSON.stringify({
          name,
          [`dist-tags`]: {latest: `1.0.0`},
          versions: {
            [`1.0.0`]: {name, version: `1.0.0`, scripts, dist: {tarball: `${registry}/${name}/-/${name}-1.0.0.tgz`}},
          },
        }));
      });

      await new Promise<void>(resolve => server.listen(0, `127.0.0.1`, resolve));
      registry = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    afterAll(async () => {
      await new Promise<void>((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
      });
    });

    async function makeResolveOptions() {
      const directory = await xfs.mktempPromise();
      const configuration = await makeConfiguration();
      configuration.use(`test`, {
        globalFolder: npath.fromPortablePath(directory),
        npmRegistryServer: registry,
        unsafeHttpWhitelist: [`127.0.0.1`],
      }, directory, {overwrite: true});

      return {project: new Project(directory, {configuration})} as any;
    }

    const nodeGypIdent = structUtils.makeIdent(null, `node-gyp`);

    async function resolveWithScripts(name: string, scripts: Record<string, string>) {
      scriptsByName.set(name, scripts);

      const resolver = new NpmSemverResolver();
      const locator = structUtils.makeLocator(structUtils.makeIdent(null, name), `npm:1.0.0`);

      return await resolver.resolve(locator, await makeResolveOptions());
    }

    it(`shouldn't inject node-gyp when only a non-build script uses it`, async () => {
      const pkg = await resolveWithScripts(`non-build-script`, {
        test: `node-gyp rebuild`,
      });

      expect(pkg.dependencies.has(nodeGypIdent.identHash)).toEqual(false);
    });

    it(`should inject node-gyp when an install script uses it`, async () => {
      const pkg = await resolveWithScripts(`install-script`, {
        install: `node-gyp rebuild`,
      });

      expect(pkg.dependencies.has(nodeGypIdent.identHash)).toEqual(true);
    });

    it(`should inject node-gyp when an install script delegates to another script using it`, async () => {
      const pkg = await resolveWithScripts(`delegating-install-script`, {
        build: `node-gyp rebuild`,
        install: `yarn build`,
      });

      expect(pkg.dependencies.has(nodeGypIdent.identHash)).toEqual(true);
    });
  });

  describe(`selectMatchingVersions`, () => {
    it(`should match stable versions for "*" as usual`, () => {
      expect(select(`*`, [`1.0.0`, `1.1.0`, `2.0.0-rc.1`])).toEqual([`1.0.0`, `1.1.0`]);
    });

    it(`should fall back to prereleases for "*" when every version is a prerelease`, () => {
      expect(select(`*`, [`1.0.0-rc.1`, `1.0.0-rc.2`])).toEqual([`1.0.0-rc.1`, `1.0.0-rc.2`]);
    });

    it(`should not tolerate prereleases for ranges other than "*"`, () => {
      expect(select(`^1.0.0`, [`1.0.0-rc.1`, `1.0.0-rc.2`])).toEqual([]);
    });

    it(`should return nothing when there are no versions to match`, () => {
      expect(select(`*`, [])).toEqual([]);
    });
  });
});
