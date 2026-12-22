import {miscUtils, semverUtils}                    from '@yarnpkg/core';
import {PortablePath, npath, xfs, ppath, Filename} from '@yarnpkg/fslib';
import {npmAuditTypes}                             from '@yarnpkg/plugin-npm-cli';
import assert                                      from 'assert';
import crypto                                      from 'crypto';
import finalhandler                                from 'finalhandler';
import https                                       from 'https';
import {IncomingMessage, ServerResponse}           from 'http';
import http                                        from 'http';
import invariant                                   from 'invariant';
import {AddressInfo}                               from 'net';
import net                                         from 'net';
import os                                          from 'os';
import pem                                         from 'pem';
import semver                                      from 'semver';
import serveStatic                                 from 'serve-static';
import * as sigstore                               from 'sigstore';
import stream                                      from 'stream';
import * as t                                      from 'typanion';
import {promisify}                                 from 'util';
import {v5 as uuidv5}                              from 'uuid';
import {Gzip}                                      from 'zlib';

import {ExecResult}                                from './exec';
import * as fsUtils                                from './fs';

const deepResolve = require(`super-resolve`);
const staticServer = serveStatic(npath.fromPortablePath(require(`pkg-tests-fixtures`)));

const TEST_MAJOR = process.env.TEST_MAJOR
  ? parseInt(process.env.TEST_MAJOR, 10)
  : 4;

function majorCheck(test: (major: number) => boolean) {
  return TEST_MAJOR === null || test(TEST_MAJOR);
}

export const FEATURE_CHECKS = {
  forEachWorktree: majorCheck(major => major <= 4),
  forEachVerboseDone: majorCheck(major => major >= 5),
  jsonLockfile: majorCheck(major => major >= 5),
  prologConstraints: majorCheck(major => major <= 4),
  mergeConflictTheirs: majorCheck(major => major >= 5),
} as const;

// Testing things inside a big-endian container takes forever
export const TEST_TIMEOUT = os.endianness() === `BE`
  ? 300000
  : 75000;

export type PackageEntry = Map<string, {path: string, packageJson: Record<string, any>, releaseDate: string | undefined}>;
export type PackageRegistry = Map<string, PackageEntry>;

interface RunDriverOptions extends Record<string, any> {
  cwd?: PortablePath;
  projectFolder?: PortablePath;
  registryUrl: string;
  env?: Record<string, string | undefined>;
  stdin?: string;
}

export type PackageRunDriver = (
  path: PortablePath,
  args: Array<string>,
  opts: RunDriverOptions,
) => Promise<ExecResult>;

export enum RequestType {
  Login = `login`,
  WebLoginInit = `webLoginInit`,
  WebLoginCheck = `webLoginCheck`,
  PackageInfo = `packageInfo`,
  PackageTarball = `packageTarball`,
  PackageVersion = `packageVersion`,
  Whoami = `whoami`,
  Repository = `repository`,
  Publish = `publish`,
  BulkAdvisories = `bulkAdvisories`,
  StageList = `stageList`,
  StageApprove = `stageApprove`,
  StageReject = `stageReject`,
  StagePublish = `stagePublish`,
}

export type Request = {
  registry?: string;
  type: RequestType.Login;
  username: string;
} | {
  registry?: string;
  type: RequestType.WebLoginInit;
} | {
  registry?: string;
  type: RequestType.WebLoginCheck;
  session: string;
} | {
  registry?: string;
  type: RequestType.PackageInfo;
  scope?: string;
  localName: string;
} | {
  registry?: string;
  type: RequestType.PackageVersion;
  scope?: string;
  localName: string;
  version: string;
} | {
  registry?: string;
  type: RequestType.PackageTarball;
  scope?: string;
  localName: string;
  version?: string;
} | {
  registry?: string;
  type: RequestType.Whoami;
  login: Login;
} | {
  type: RequestType.Repository;
} | {
  registry?: string;
  type: RequestType.Publish;
  scope?: string;
  localName: string;
} | {
  registry?: string;
  type: RequestType.BulkAdvisories;
} | {
  registry?: string;
  type: RequestType.StageList;
  packageFilter?: string;
  page: number;
  perPage: number;
} | {
  registry?: string;
  type: RequestType.StageApprove;
  stageId: string;
} | {
  registry?: string;
  type: RequestType.StageReject;
  stageId: string;
} | {
  registry?: string;
  type: RequestType.StagePublish;
  scope?: string;
  localName: string;
};

export class Login {
  username: string;
  password: string;

  npmOtpToken: string | null;
  npmOtpNotice: string | null;
  npmAuthToken: string | null;

  npmAuthIdent: {
    decoded: string;
    encoded: string;
  };

  constructor(username: string, {otp, notice}: {otp?: boolean, notice?: boolean} = {}) {
    this.username = username;
    this.password = crypto.createHash(`sha1`).update(username).digest(`hex`);

    this.npmOtpToken = otp ? Buffer.from(this.password, `hex`).slice(0, 4).join(``) : null;
    this.npmAuthToken = uuidv5(this.password, `06030d6c-8c43-412a-ad0a-787f1fb9e31e`);
    this.npmOtpNotice = otp && notice ? `You're looking handsome today` : null;

    const authIdent = `${this.username}:${this.password}`;

    this.npmAuthIdent = {
      decoded: authIdent,
      encoded: Buffer.from(authIdent).toString(`base64`),
    };
  }
}

export const ADVISORIES = new Map<string, Array<npmAuditTypes.AuditMetadata>>([
  [`vulnerable`, [{
    id: 1,
    url: `https://example.com/advisories/1`,
    title: `Something is wrong`,
    severity: npmAuditTypes.Severity.High,
    vulnerable_versions: `<1.1.0`,
  }]],
  [`vulnerable-peer-deps`, [{
    id: 2,
    url: `https://example.com/advisories/2`,
    title: `Something else is wrong`,
    severity: npmAuditTypes.Severity.High,
    vulnerable_versions: `<1.1.0`,
  }]],
  [`vulnerable-many`, [{
    id: 3,
    url: `https://example.com/advisories/3`,
    title: `Something is wrong`,
    severity: npmAuditTypes.Severity.High,
    vulnerable_versions: `<1.1.0`,
  }, {
    id: 4,
    url: `https://example.com/advisories/4`,
    title: `Something is still wrong`,
    severity: npmAuditTypes.Severity.High,
    vulnerable_versions: `<1.1.0`,
  }, {
    id: 5,
    url: `https://example.com/advisories/5`,
    title: `Something is always wrong`,
    severity: npmAuditTypes.Severity.High,
    vulnerable_versions: `<1.1.0`,
  }]],
]);

// Packages without an explicit publish date pretend to have been released long
// ago, so that the `npmMinimalAgeGate` setting (defaulting to `1d`) doesn't
// quarantine them when running tests.
const OLD_RELEASE_DATE = new Date(0).toISOString();

const RELEASE_DATE_PACKAGES: Record<string, Record<string, number | string>> = {
  "release-date": {
    "1.0.0": new Date(new Date().getTime() - /* 10 days */ 1000 * 60 * 60 * 24 * 10).toISOString(),
    "1.1.0": new Date(new Date().getTime() - /* 5 days */ 1000 * 60 * 60 * 24 * 5).toISOString(),
    "1.1.1-beta": new Date(new Date().getTime() - /* 3 days */ 1000 * 60 * 60 * 24 * 3).toISOString(),
    "1.1.1": new Date().toISOString(),
  },
  "release-date-transitive": {
    "1.0.0": new Date(new Date().getTime() - /* 10 days */ 1000 * 60 * 60 * 24 * 10).toISOString(),
    "1.1.0": new Date(new Date().getTime() - /* 5 days */ 1000 * 60 * 60 * 24 * 5).toISOString(),
    "1.1.1": new Date().toISOString(),
  },
  "@scoped/release-date": {
    "1.0.0": new Date(new Date().getTime() - /* 10 days */ 1000 * 60 * 60 * 24 * 10).toISOString(),
    "1.1.0": new Date(new Date().getTime() - /* 5 days */ 1000 * 60 * 60 * 24 * 5).toISOString(),
    "1.1.1": new Date().toISOString(),
    "1.1.2": new Date(new Date().getTime() - /* 5 days */ 1000 * 60 * 60 * 24 * 5).toISOString(),
  },
  // The `next` and `beta` dist-tags point to versions that were just published
  "release-date-tags": {
    "1.0.0": new Date(new Date().getTime() - /* 10 days */ 1000 * 60 * 60 * 24 * 10).toISOString(),
    "1.1.0": new Date(new Date().getTime() - /* 5 days */ 1000 * 60 * 60 * 24 * 5).toISOString(),
    "1.2.0": new Date().toISOString(),
    "2.0.0-beta.1": new Date(new Date().getTime() - /* 5 days */ 1000 * 60 * 60 * 24 * 5).toISOString(),
    "2.0.0-beta.2": new Date().toISOString(),
  },
  // 1.0.1 was published after 1.1.0 and 1.2.0, and 1.1.1 has no publish date
  "provenance-downgrade": {
    "1.0.0": `2020-01-01T00:00:00.000Z`,
    "1.1.0": `2021-01-01T00:00:00.000Z`,
    "1.1.2": `2021-06-01T00:00:00.000Z`,
    "1.2.0": `2022-01-01T00:00:00.000Z`,
    "1.0.1": `2023-01-01T00:00:00.000Z`,
  },
  "provenance-prerelease": {
    "1.0.0-rc.1": `2020-01-01T00:00:00.000Z`,
    "1.0.0-rc.2": `2021-01-01T00:00:00.000Z`,
    "1.0.0": `2022-01-01T00:00:00.000Z`,
  },
};

const PROVENANCE_ATTESTATIONS = {provenance: {predicateType: `https://slsa.dev/provenance/v1`}};

// The `dist.attestations` that the registry reports for some versions
const ATTESTATIONS: Record<string, Record<string, object>> = {
  "provenance-downgrade": {
    "1.1.0": PROVENANCE_ATTESTATIONS,
    // Attestations without provenance
    "1.1.2": {url: `https://example.com/attestations/provenance-downgrade@1.1.2`},
  },
  "provenance-prerelease": {
    "1.0.0-rc.1": PROVENANCE_ATTESTATIONS,
  },
  "@scoped/release-date": {
    "1.0.0": PROVENANCE_ATTESTATIONS,
  },
};

export const validLogins = {
  fooUser: new Login(`foo-user`),
  barUser: new Login(`bar-user`),
  otpUser: new Login(`otp-user`, {otp: true}),
  otpUserWithNotice: new Login(`otp-user-with-notice`, {otp: true, notice: true}),
} as const;

// Sent with every response of the web login flow, so that tests can check
// that a notice repeated by the registry is only printed once.
export const webLoginNotice = `Check that your browser shows the code 123456 (see https://example.org/web-login)`;

const webLoginChecks = new Map<string, number>();

let whitelist = new Map();
let recording: Array<Request> | null = null;

export function sortJson<T>(data: Iterable<T>): Array<T> {
  return miscUtils.sortMap(data, request => {
    return JSON.stringify(request);
  });
}

export const startRegistryRecording = async (
  fn: () => Promise<void>,
) => {
  const currentRecording: Array<Request> = [];
  recording = currentRecording;

  try {
    await fn();
    return currentRecording;
  } finally {
    recording = null;
  }
};

export const setPackageWhitelist = async (
  packages: Map<string, Set<string>>,
  fn: () => Promise<void>,
) => {
  whitelist = packages;
  try {
    await fn();
  } finally {
    whitelist = new Map();
  }
};

let packageRegistryPromise: Promise<PackageRegistry> | null = null;

export const getPackageRegistry = (): Promise<PackageRegistry> => {
  if (packageRegistryPromise)
    return packageRegistryPromise;

  return (packageRegistryPromise = (async () => {
    const packageRegistry = new Map();
    const packagesDir = npath.toPortablePath(`${require(`pkg-tests-fixtures`)}/packages`);

    for (const packageName of (await xfs.readdirPromise(packagesDir))) {
      const packageFile = ppath.join(packagesDir, packageName, Filename.manifest);
      const packageJson = await xfs.readJsonPromise(packageFile);

      const {name, version}: {name: string, version: string} = packageJson;
      if (name.startsWith(`git-`))
        continue;

      let packageEntry = packageRegistry.get(name);
      if (!packageEntry)
        packageRegistry.set(name, (packageEntry = new Map()));

      packageEntry.set(version, {
        path: ppath.dirname(packageFile),
        packageJson,
      });
    }

    return packageRegistry;
  })());
};

export const getPackageEntry = async (name: string): Promise<PackageEntry | undefined> => {
  const packageRegistry = await getPackageRegistry();

  return packageRegistry.get(name);
};

export const getPackageArchiveStream = async (name: string, version: string): Promise<Gzip> => {
  const packageEntry = await getPackageEntry(name);
  if (!packageEntry)
    throw new Error(`Unknown package "${name}"`);

  const packageVersionEntry = packageEntry.get(version);
  if (!packageVersionEntry)
    throw new Error(`Unknown version "${version}" for package "${name}"`);

  return fsUtils.packToStream(npath.toPortablePath(packageVersionEntry.path), {
    virtualPath: npath.toPortablePath(`/package`),
  });
};

export const getPackageArchivePath = async (name: string, version: string): Promise<PortablePath> => {
  const packageEntry = await getPackageEntry(name);
  if (!packageEntry)
    throw new Error(`Unknown package "${name}"`);

  const packageVersionEntry = packageEntry.get(version);
  if (!packageVersionEntry)
    throw new Error(`Unknown version "${version}" for package "${name}"`);

  const tmpDir = await xfs.mktempPromise();
  const archivePath = ppath.join(tmpDir, `${name}-${version}.tar.gz`);

  await fsUtils.packToFile(archivePath, npath.toPortablePath(packageVersionEntry.path), {
    virtualPath: npath.toPortablePath(`/package`),
  });

  return archivePath;
};

export const getPackageArchiveHash = async (
  name: string,
  version: string,
): Promise<string | Buffer> => {
  const archiveStream = await getPackageArchiveStream(name, version);
  const hash = crypto.createHash(`sha1`);

  await stream.promises.pipeline(archiveStream, hash);

  return hash.digest(`hex`);
};

export const getPackageHttpArchivePath = async (
  name: string,
  version: string,
  {type = `http`}: {type?: `http` | `https`} = {},
): Promise<string> => {
  const packageEntry = await getPackageEntry(name);
  if (!packageEntry)
    throw new Error(`Unknown package "${name}"`);

  const packageVersionEntry = packageEntry.get(version);
  if (!packageVersionEntry)
    throw new Error(`Unknown version "${version}" for package "${name}"`);

  const localName = name.replace(/^@[^/]+\//, ``);

  // Like real registries, each server serves the archives from its own origin
  const serverUrl = await startPackageServer({type});
  const archiveUrl = `${serverUrl}/${name}/-/${localName}-${version}.tgz`;

  return archiveUrl;
};

export const getPackageDirectoryPath = async (
  name: string,
  version: string,
): Promise<string> => {
  const packageEntry = await getPackageEntry(name);
  if (!packageEntry)
    throw new Error(`Unknown package "${name}"`);

  const packageVersionEntry = packageEntry.get(version);
  if (!packageVersionEntry)
    throw new Error(`Unknown version "${version}" for package "${name}"`);

  return packageVersionEntry.path;
};

interface StagedPackageEntry {
  id: string;
  packageName: string;
  version: string;
  tag: string;
  createdAt: string;
  actor: string;
  actorType: string;
  access: string;
  shasum: string;
}

const stagedPackages = new Map<string, StagedPackageEntry>();

const packageServerUrls: {
  http: Promise<string> | null;
  https: Promise<string> | null;
} = {http: null, https: null};

export const startPackageServer = ({type}: {type: keyof typeof packageServerUrls} = {type: `http`}): Promise<string> => {
  const serverUrl = packageServerUrls[type];
  if (serverUrl !== null)
    return serverUrl;

  const applyOtpValidation = (req: IncomingMessage, res: ServerResponse, user: Login) => {
    const otp = req.headers[`npm-otp`];
    if (user.npmOtpToken === null || otp === user.npmOtpToken)
      return true;

    res.writeHead(401, {
      [`Content-Type`]: `application/json`,
      [`www-authenticate`]: `OTP`,
      ...user.npmOtpNotice && {
        [`npm-notice`]: user.npmOtpNotice,
      },
    });

    res.end();
    return false;
  };

  const processors: {[requestType in RequestType]: (parsedRequest: Request, request: IncomingMessage, response: ServerResponse) => Promise<void>} = {
    async [RequestType.PackageInfo](parsedRequest, _, response) {
      if (parsedRequest.type !== RequestType.PackageInfo)
        throw new Error(`Assertion failed: Invalid request type`);

      const {scope, localName} = parsedRequest;
      const name = scope ? `${scope}/${localName}` : localName;

      const packageEntry = await getPackageEntry(name);
      if (!packageEntry) {
        processError(response, 404, `Package not found: ${name}`);
        return;
      }

      let versions = Array.from(packageEntry.keys());

      const whitelistedVersions = whitelist.get(name);
      if (whitelistedVersions)
        versions = versions.filter(version => whitelistedVersions.has(version));

      const allDistTags = versions.map(version => {
        const packageVersionEntry = packageEntry.get(version);
        invariant(packageVersionEntry, `This can only exist`);

        return packageVersionEntry!.packageJson[`dist-tags`];
      });

      const distTags = allDistTags[0];

      // If a package defines dist-tags, all of its versions must define the same dist-tags
      for (const versionDistTags of allDistTags.slice(1))
        assert.deepStrictEqual(versionDistTags, distTags);

      if (typeof distTags === `object` && distTags !== null && !Object.hasOwn(distTags, `latest`))
        throw new Error(`Assertion failed: The package "${name}" must define a "latest" dist-tag too if it defines any dist-tags`);

      const data = JSON.stringify({
        name,
        versions: Object.assign(
          {},
          ...(await Promise.all(
            versions.map(async version => {
              const packageVersionEntry = packageEntry.get(version);
              invariant(packageVersionEntry, `This can only exist`);

              return {
                [version as string]: Object.assign({}, packageVersionEntry!.packageJson, {
                  dist: {
                    shasum: await getPackageArchiveHash(name, version),
                    tarball: (localName === `unconventional-tarball` || localName === `private-unconventional-tarball`)
                      ? (await getPackageHttpArchivePath(name, version, {type})).replace(`/-/`, `/tralala/`)
                      : await getPackageHttpArchivePath(name, version, {type}),
                    ...ATTESTATIONS[name]?.[version] && {
                      attestations: ATTESTATIONS[name][version],
                    },
                  },
                }),
              };
            }),
          )),
        ),
        time: name in RELEASE_DATE_PACKAGES
          ? RELEASE_DATE_PACKAGES[name]
          : Object.fromEntries(versions.map(version => [version, OLD_RELEASE_DATE])),
        [`dist-tags`]: {
          latest: semver.maxSatisfying(versions, `*`),
          ...distTags,
        },
      });

      response.writeHead(200, {[`Content-Type`]: `application/json`});
      response.end(data);
    },

    async [RequestType.PackageVersion](parsedRequest, request, response) {
      if (parsedRequest.type !== RequestType.PackageVersion)
        throw new Error(`Assertion failed: Invalid request type`);

      const {scope, localName, version} = parsedRequest;
      const name = scope ? `${scope}/${localName}` : localName;

      if (parsedRequest.registry === `jsr` && scope !== `jsr`) {
        processError(response, 404, `Package not found: ${name}`);
        return;
      }

      if (parsedRequest.registry !== `jsr` && scope === `jsr`) {
        processError(response, 404, `Package not found: ${name}`);
        return;
      }

      const packageEntry = await getPackageEntry(name);
      if (!packageEntry) {
        processError(response, 404, `Package not found: ${name}`);
        return;
      }

      const packageVersionEntry = packageEntry.get(version);
      invariant(packageVersionEntry, `This can only exist`);

      const data = JSON.stringify(Object.assign({}, packageVersionEntry!.packageJson, {
        dist: {
          shasum: await getPackageArchiveHash(name, version),
          tarball: (localName === `unconventional-tarball` || localName === `private-unconventional-tarball`)
            ? (await getPackageHttpArchivePath(name, version, {type})).replace(`/-/`, `/tralala/`)
            : await getPackageHttpArchivePath(name, version, {type}),
        },
      }));

      response.writeHead(200, {[`Content-Type`]: `application/json`});
      response.end(data);
    },

    async [RequestType.PackageTarball](parsedRequest, request, response) {
      if (parsedRequest.type !== RequestType.PackageTarball)
        throw new Error(`Assertion failed: Invalid request type`);

      const {scope, localName, version} = parsedRequest;
      const name = scope ? `${scope}/${localName}` : localName;

      const packageEntry = await getPackageEntry(name);
      if (!packageEntry) {
        processError(response, 404, `Package not found: ${name}`);
        return;
      }

      const packageVersionEntry = packageEntry.get(version!);
      if (!packageVersionEntry) {
        processError(response, 404, `Package not found: ${name}@${version}`);
        return;
      }

      response.writeHead(200, {
        [`Content-Type`]: `application/octet-stream`,
        [`Transfer-Encoding`]: `chunked`,
      });

      await stream.promises.pipeline(
        fsUtils.packToStream(npath.toPortablePath(packageVersionEntry.path), {virtualPath: npath.toPortablePath(`/package`)}),
        response,
      );
    },

    async [RequestType.Whoami](parsedRequest, request, response) {
      if (parsedRequest.type !== RequestType.Whoami)
        throw new Error(`Assertion failed: Invalid request type`);

      const data = JSON.stringify({
        username: parsedRequest.login.username,
      });

      response.writeHead(200, {[`Content-Type`]: `application/json`});
      response.end(data);
    },

    async [RequestType.Login](parsedRequest, request, response) {
      if (parsedRequest.type !== RequestType.Login)
        throw new Error(`Assertion failed: Invalid request type`);

      const user = [...Object.values(validLogins)].find(user => {
        return user.username === parsedRequest.username;
      });

      if (typeof user === `undefined`) {
        processError(response, 401, `Unauthorized`);
        return;
      }

      if (!applyOtpValidation(request, response, user))
        return;

      let rawData = ``;

      request.on(`data`, chunk => rawData += chunk);
      request.on(`end`, () => {
        let body;
        try {
          body = JSON.parse(rawData);
        } catch {
          return processError(response, 401, `Unauthorized`);
        }

        if (body.name !== user.username || body.password !== user.password)
          return processError(response, 401, `Unauthorized`);

        const data = JSON.stringify({token: user.npmAuthToken});

        response.writeHead(200, {[`Content-Type`]: `application/json`});

        return response.end(data);
      });
    },

    async [RequestType.WebLoginInit](parsedRequest, request, response) {
      if (parsedRequest.type !== RequestType.WebLoginInit)
        throw new Error(`Assertion failed: Invalid request type`);

      const session = `${webLoginChecks.size + 1}`;
      webLoginChecks.set(session, 0);

      const serverUrl = `${type}://${request.headers.host}`;

      const data = JSON.stringify({
        loginUrl: `${serverUrl}/-/v1/login/browser/${session}`,
        doneUrl: `${serverUrl}/-/v1/login/done/${session}`,
      });

      response.writeHead(200, {
        [`Content-Type`]: `application/json`,
        [`npm-notice`]: webLoginNotice,
      });

      response.end(data);
    },

    async [RequestType.WebLoginCheck](parsedRequest, request, response) {
      if (parsedRequest.type !== RequestType.WebLoginCheck)
        throw new Error(`Assertion failed: Invalid request type`);

      const checks = webLoginChecks.get(parsedRequest.session);
      if (typeof checks === `undefined`) {
        processError(response, 404, `Unknown web login session`);
        return;
      }

      webLoginChecks.set(parsedRequest.session, checks + 1);

      // The first check always pretends that the user is still in their browser
      if (checks === 0) {
        response.writeHead(202, {
          [`Content-Type`]: `application/json`,
          [`npm-notice`]: webLoginNotice,
          [`retry-after`]: `0`,
        });

        response.end(JSON.stringify({}));
        return;
      }

      response.writeHead(200, {
        [`Content-Type`]: `application/json`,
        [`npm-notice`]: webLoginNotice,
      });

      response.end(JSON.stringify({token: validLogins.fooUser.npmAuthToken}));
    },

    async [RequestType.Repository](parsedRequest, request, response) {
      staticServer(request as any, response as any, finalhandler(request, response));
    },

    async [RequestType.Publish](parsedRequest, request, response) {
      if (parsedRequest.type !== RequestType.Publish)
        throw new Error(`Assertion failed: Invalid request type`);

      const {scope, localName} = parsedRequest;
      const name = scope ? `${scope}/${localName}` : localName;

      let rawData = ``;

      request.on(`data`, chunk => rawData += chunk);
      request.on(`end`, () => {
        let body;
        try {
          body = JSON.parse(rawData);
        } catch {
          return processError(response, 401, `Invalid`);
        }

        if (typeof body.readme !== `string` && name === `readme-required`)
          return processError(response, 400, `Missing readme`);

        const [version] = Object.keys(body.versions);
        if (!body.versions[version].gitHead && name === `githead-required`)
          return processError(response, 400, `Missing gitHead`);

        if (typeof body.versions[version].gitHead !== `undefined` && name === `githead-forbidden`)
          return processError(response, 400, `Unexpected gitHead`);

        if (name === `provenance-required`) {
          try {
            const bundle = JSON.parse(body._attachments[`${name}-${version}.sigstore`].data);
            sigstore.verify(bundle);
          } catch (error) {
            return processError(response, 400, (error as Error).message);
          }
        }

        response.writeHead(200, {[`Content-Type`]: `application/json`});
        return response.end(rawData);
      });
    },

    async [RequestType.BulkAdvisories](parsedRequest, request, response) {
      if (parsedRequest.type !== RequestType.BulkAdvisories)
        throw new Error(`Assertion failed: Invalid request type`);

      let rawData = ``;

      request.on(`data`, chunk => rawData += chunk);
      request.on(`end`, () => {
        let body;
        try {
          body = JSON.parse(rawData);
        } catch {
          return processError(response, 401, `Invalid`);
        }

        t.assertWithErrors(body, t.isRecord(t.isArray(t.isString())));

        const result = Object.create(null);
        for (const [packageName, versions] of Object.entries(body)) {
          const advisories = [];

          for (const advisory of ADVISORIES.get(packageName) ?? [])
            if (versions.some(version => semverUtils.satisfiesWithPrereleases(version, advisory.vulnerable_versions)))
              advisories.push(advisory);

          if (advisories.length > 0) {
            result[packageName] = advisories;
          }
        }

        response.writeHead(200, {[`Content-Type`]: `application/json`});
        return response.end(JSON.stringify(result));
      });
    },

    async [RequestType.StageList](parsedRequest, _, response) {
      if (parsedRequest.type !== RequestType.StageList)
        throw new Error(`Assertion failed: Invalid request type`);

      const {packageFilter, page, perPage} = parsedRequest;

      let items = [...stagedPackages.values()];
      if (packageFilter)
        items = items.filter(item => item.packageName === packageFilter);

      const total = items.length;
      const paginatedItems = items.slice(page * perPage, (page + 1) * perPage);

      const data = JSON.stringify({items: paginatedItems, page, perPage, total});
      response.writeHead(200, {[`Content-Type`]: `application/json`});
      response.end(data);
    },

    async [RequestType.StageApprove](parsedRequest, _, response) {
      if (parsedRequest.type !== RequestType.StageApprove)
        throw new Error(`Assertion failed: Invalid request type`);

      const {stageId} = parsedRequest;

      if (!stagedPackages.has(stageId)) {
        processError(response, 404, `Stage ID not found: ${stageId}`);
        return;
      }

      stagedPackages.delete(stageId);

      const data = JSON.stringify({message: `Package version approved and published successfully.`});
      response.writeHead(201, {[`Content-Type`]: `application/json`});
      response.end(data);
    },

    async [RequestType.StageReject](parsedRequest, _, response) {
      if (parsedRequest.type !== RequestType.StageReject)
        throw new Error(`Assertion failed: Invalid request type`);

      const {stageId} = parsedRequest;

      if (!stagedPackages.has(stageId)) {
        processError(response, 404, `Stage ID not found: ${stageId}`);
        return;
      }

      stagedPackages.delete(stageId);

      response.writeHead(204);
      response.end();
    },

    async [RequestType.StagePublish](parsedRequest, request, response) {
      if (parsedRequest.type !== RequestType.StagePublish)
        throw new Error(`Assertion failed: Invalid request type`);

      const {scope, localName} = parsedRequest;
      const name = scope ? `${scope}/${localName}` : localName;

      let rawData = ``;

      request.on(`data`, chunk => rawData += chunk);
      request.on(`end`, () => {
        let body;
        try {
          body = JSON.parse(rawData);
        } catch {
          return processError(response, 400, `Invalid JSON`);
        }

        const [version] = Object.keys(body.versions);
        const tag = Object.keys(body[`dist-tags`])[0] || `latest`;
        const shasum = body.versions[version]?.dist?.shasum || ``;

        const stageId = uuidv5(`${name}-${version}-${Date.now()}`, `06030d6c-8c43-412a-ad0a-787f1fb9e31e`);

        stagedPackages.set(stageId, {
          id: stageId,
          packageName: name,
          version,
          tag,
          createdAt: new Date().toISOString(),
          actor: `test-user`,
          actorType: `user`,
          access: body.access || `public`,
          shasum,
        });

        const data = JSON.stringify({message: `Package version staged successfully.`, stageId});
        response.writeHead(201, {[`Content-Type`]: `application/json`});
        return response.end(data);
      });
    },
  };

  const sendError = (res: ServerResponse, statusCode: number, errorMessage: string): void => {
    res.writeHead(statusCode);
    res.end(errorMessage);
  };

  const processError = (res: ServerResponse, statusCode: number, errorMessage: string): void => {
    if (statusCode !== 404 && statusCode !== 401)
      console.error(errorMessage);

    sendError(res, statusCode, errorMessage);
  };

  const parseRequest = (url: string, method: string): Request | null => {
    let match: RegExpMatchArray | null;

    url = url.replace(/%2f/g, `/`);

    if ((match = url.match(/^\/repositories\//))) {
      return {
        type: RequestType.Repository,
      };
    } else {
      let registry: {registry: string} | undefined;
      if ((match = url.match(/^\/registry\/([a-z]+)\//))) {
        url = url.slice(match[0].length - 1);
        registry = {registry: match[1]};
      }

      if ((match = url.match(/^\/-\/user\/org\.couchdb\.user:(.+)/))) {
        const [, username] = match;

        return {
          ...registry,
          type: RequestType.Login,
          username,
        };
      } else if (url === `/-/v1/login` && method === `POST`) {
        return {
          ...registry,
          type: RequestType.WebLoginInit,
        };
      } else if ((match = url.match(/^\/-\/v1\/login\/done\/([^/]+)$/)) && method === `GET`) {
        return {
          ...registry,
          type: RequestType.WebLoginCheck,
          session: match[1],
        };
      } else if (url === `/-/whoami`) {
        return {
          ...registry,
          type: RequestType.Whoami,
          // Set later when login is parsed
          login: null as any,
        };
      } else if (url === `/-/npm/v1/security/advisories/bulk`) {
        return {
          ...registry,
          type: RequestType.BulkAdvisories,
        };
      } else if (url.match(/^\/-\/stage(\?|$)/) && method === `GET`) {
        const urlObj = new URL(url, `http://localhost`);
        return {
          ...registry,
          type: RequestType.StageList,
          packageFilter: urlObj.searchParams.get(`package`) ?? undefined,
          page: parseInt(urlObj.searchParams.get(`page`) ?? `0`, 10),
          perPage: parseInt(urlObj.searchParams.get(`perPage`) ?? `100`, 10),
        };
      } else if ((match = url.match(/^\/-\/stage\/([0-9a-f-]+)\/approve$/)) && method === `POST`) {
        return {
          ...registry,
          type: RequestType.StageApprove,
          stageId: match[1],
        };
      } else if ((match = url.match(/^\/-\/stage\/([0-9a-f-]+)$/)) && method === `DELETE`) {
        return {
          ...registry,
          type: RequestType.StageReject,
          stageId: match[1],
        };
      } else if ((match = url.match(/^\/-\/stage\/package\/(?:(@[^/]+)\/)?([^@/][^/]*)$/)) && method === `POST`) {
        const [, scope, localName] = match;
        return {
          ...registry,
          type: RequestType.StagePublish,
          scope,
          localName,
        };
      } else if ((match = url.match(/^\/(?:(@[^/]+)\/)?([^@/][^/]*)$/)) && method == `PUT`) {
        const [, scope, localName] = match;

        return {
          ...registry,
          type: RequestType.Publish,
          scope,
          localName,
        };
      } else if ((match = url.match(/^\/(?:(@[^/]+)\/)?([^@/][^/]*)$/))) {
        const [, scope, localName] = match;

        return {
          ...registry,
          type: RequestType.PackageInfo,
          scope,
          localName,
        };
      } else if ((match = url.match(/^\/(?:(@[^/]+)\/)?([^@/][^/]*)\/([0-9]+\.[0-9]+\.[0-9]+(?:-[^/]+)?)$/))) {
        const [, scope, localName, version] = match;

        return {
          ...registry,
          type: RequestType.PackageVersion,
          scope,
          localName,
          version,
        };
      } else if ((match = url.match(/^\/(?:(@[^/]+)\/)?([^@/][^/]*)\/(-|tralala)\/\2-(.*)\.tgz(\?.*)?$/))) {
        const [, scope, localName, split, version] = match;

        if ((localName === `unconventional-tarball` || localName === `private-unconventional-tarball`) && split === `-`)
          return null;

        return {
          ...registry,
          type: RequestType.PackageTarball,
          scope,
          localName,
          version,
        };
      }
    }

    return null;
  };

  const needsAuth = (parsedRequest: Request): boolean => {
    switch (parsedRequest.type) {
      case RequestType.Publish:
      case RequestType.Whoami:
      case RequestType.StageList:
      case RequestType.StageApprove:
      case RequestType.StageReject:
      case RequestType.StagePublish:
        return true;

      case RequestType.PackageInfo:
      case RequestType.PackageTarball: {
        if (parsedRequest.scope && parsedRequest.scope.startsWith(`@private`)) {
          return true;
        } else {
          return parsedRequest.localName.startsWith(`private`);
        }
      }

      default: {
        return false;
      }
    }
  };

  const validAuthorizations = new Map<string, Login>();

  for (const user of Object.values(validLogins)) {
    validAuthorizations.set(`Bearer ${user.npmAuthToken}`, user);
    validAuthorizations.set(`Basic ${user.npmAuthIdent.encoded}`, user);
  }

  return packageServerUrls[type] = new Promise((resolve, reject) => {
    const listener: http.RequestListener = (req, res) =>
      void (async () => {
        try {
          const parsedRequest = parseRequest(req.url!, req.method!);
          if (parsedRequest == null) {
            processError(res, 404, `Invalid route: ${req.url}`);
            return;
          }

          if (recording !== null)
            recording.push(parsedRequest);

          const {authorization} = req.headers;
          if (authorization != null) {
            const user = validAuthorizations.get(authorization);
            if (!user) {
              sendError(res, 401, `Invalid token`);
              return;
            }

            const skipOtp = parsedRequest.type === RequestType.StageList
              || parsedRequest.type === RequestType.StagePublish;

            if (!skipOtp && !applyOtpValidation(req, res, user))
              return;

            if (parsedRequest.type === RequestType.Whoami) {
              parsedRequest.login = user;
            }
          } else if (needsAuth(parsedRequest)) {
            sendError(res, 401, `Authentication required`);
            return;
          }

          await processors[parsedRequest.type](parsedRequest, req, res);
        } catch (error) {
          processError(res, 500, error.stack);
        }
      })();

    (async () => {
      let server: https.Server | http.Server;

      if (type === `https`) {
        const certs = await getHttpsCertificates();

        server = https.createServer({
          cert: certs.server.certificate,
          key: certs.server.clientKey,
          ca: certs.ca.certificate,
        }, listener);
      } else if (type === `http`) {
        server = http.createServer(listener);
      } else {
        throw new Error(`Invalid server type: ${type}`);
      }

      // We don't want the server to prevent the process from exiting
      server.unref();
      server.listen(() => {
        const {port} = server.address() as AddressInfo;
        resolve(`${type}://localhost:${port}`);
      });
    })();
  });
};

const proxyServerUrls: {
  http: Promise<string> | null;
  https: Promise<string> | null;
} = {http: null, https: null};

export const startProxyServer = ({type = `http`}: {type?: keyof typeof proxyServerUrls} = {}): Promise<string> => {
  const serverUrl = proxyServerUrls[type];
  if (serverUrl !== null)
    return serverUrl;

  const sendError = (res: ServerResponse, statusCode: number, errorMessage: string): void => {
    res.writeHead(statusCode);
    res.end(errorMessage);
  };

  return proxyServerUrls[type] = new Promise((resolve, reject) => {
    const listener: http.RequestListener = (req, res) => {
      void (async () => {
        try {
          if (!req.url) {
            sendError(res, 400, `Missing URL in request`);
            return;
          }

          const url = new URL(req.url);
          const options = {
            hostname: url.hostname,
            port: url.port || (url.protocol === `https:` ? 443 : 80),
            path: `${url.pathname}${url.search}`,
            method: req.method,
            headers: {...req.headers},
          };

          delete options.headers[`proxy-authorization`];
          delete options.headers[`proxy-connection`];
          options.headers.connection = `close`;

          const proxyReq = (url.protocol === `https:` ? https : http).request(options, proxyRes => {
            res.writeHead(proxyRes.statusCode || 500, proxyRes.headers);
            proxyRes.pipe(res);
          });

          req.pipe(proxyReq);

          proxyReq.on(`error`, err => {
            sendError(res, 502, `Proxy error: ${err.message}`);
          });
        } catch (error) {
          sendError(res, 500, `Proxy server error: ${error.message}`);
        }
      })();
    };

    (async () => {
      let server: https.Server | http.Server;

      if (type === `https`) {
        const certs = await getHttpsCertificates();

        server = https.createServer({
          cert: certs.server.certificate,
          key: certs.server.clientKey,
          ca: certs.ca.certificate,
        }, listener);
      } else {
        server = http.createServer(listener);
      }

      // Handle the CONNECT method using the 'connect' event
      server.on(`connect`, (req, clientSocket, head) => {
        // Parse the target and establish the connection
        const [targetHost, targetPort] = (req.url || ``).split(`:`);
        const port = parseInt(targetPort) || 443;

        const serverSocket = net.connect(port, targetHost, () => {
          clientSocket.write(
            `HTTP/1.1 200 Connection Established\r\n` +
            `\r\n`,
          );

          serverSocket.write(head);

          serverSocket.pipe(clientSocket);
          clientSocket.pipe(serverSocket);
        });

        serverSocket.on(`error`, () => {
          clientSocket.end();
        });
        clientSocket.on(`error`, () => {
          serverSocket.end();
        });
      });

      // We don't want the server to prevent the process from exiting
      server.unref();
      server.listen(() => {
        const {port} = server.address() as AddressInfo;
        resolve(`${type}://localhost:${port}`);
      });
    })();
  });
};

export interface PackageDriver {
  (packageJson: Record<string, any>, subDefinition: Record<string, any> | RunFunction, fn?: RunFunction): any;
  getPackageManagerName: () => string;
  withConfig: (definition: Record<string, any>) => PackageDriver;
}

export type Run = (...args: Array<string> | [...Array<string>, Partial<RunDriverOptions>]) => Promise<ExecResult>;
export type Source = (script: string, callDefinition?: Record<string, any>) => Promise<Record<string, any>>;

export type RunFunction = (
  {path, run, source}:
  {
    path: PortablePath;
    run: Run;
    source: Source;
  }
) => Promise<void>;

export const generatePkgDriver = ({
  getName,
  runDriver,
}: {
  getName: () => string;
  runDriver: PackageRunDriver;
}): PackageDriver => {
  const withConfig = (definition: Record<string, any>): PackageDriver => {
    const makeTemporaryEnv: PackageDriver = (packageJson, subDefinition, fn) => {
      if (typeof subDefinition === `function`) {
        fn = subDefinition as RunFunction;
        subDefinition = {};
      }

      if (typeof fn !== `function`) {
        throw new Error(
          `Invalid test function (got ${typeof fn}) - you probably put the closing parenthesis of the "makeTemporaryEnv" utility at the wrong place`,
        );
      }

      return Object.assign(async (): Promise<void> => {
        const homePath = await xfs.mktempPromise();

        const path = ppath.join(homePath, `test`);
        await xfs.mkdirPromise(path);

        const registryUrl = await startPackageServer();

        function cleanup(content: string) {
          return content.replace(/(https?):\/\/localhost:\d+/g, `$1://registry.example.org`);
        }

        function cleanupPackageJson(packageJson: Record<string, any>) {
          for (const key in packageJson) {
            if (typeof packageJson[key] === `object`) {
              packageJson[key] = cleanupPackageJson(packageJson[key]);
            } else if (typeof packageJson[key] === `string`) {
              packageJson[key] = packageJson[key].replace(/https?:\/\/registry.example.org/, registryUrl);
            }
          }
          return packageJson;
        }

        // Writes a new package.json file into our temporary directory
        await xfs.writeJsonPromise(npath.toPortablePath(`${path}/package.json`), await deepResolve(cleanupPackageJson(packageJson)));

        const run = async (...args: Array<any>) => {
          let callDefinition = {};

          if (args.length > 0 && typeof args[args.length - 1] === `object`)
            callDefinition = args.pop();

          const {stdout, stderr, ...rest} = await runDriver(path, args, {
            registryUrl,
            ...definition,
            ...subDefinition,
            ...callDefinition,
          });

          return {
            stdout: cleanup(stdout),
            stderr: cleanup(stderr),
            ...rest,
          };
        };

        const source = async (script: string, callDefinition: Record<string, any> = {}): Promise<Record<string, any>> => {
          const scriptWrapper = `
            Promise.resolve().then(async () => ${script}).then(result => {
              return {type: 'success', result};
            }, err => {
              if (!(err instanceof Error))
                return err;

              const copy = {message: err.message};
              if (err.code)
                copy.code = err.code;
              if (err.pnpCode)
                copy.pnpCode = err.pnpCode;

              return {type: 'failure', result: copy};
            }).then(payload => {
              console.log(JSON.stringify(payload));
            })
          `.replace(/\n/g, ``);

          const result = await run(`node`, `-e`, scriptWrapper, callDefinition);
          const content = result.stdout.toString();

          let data;
          try {
            data = JSON.parse(content);
          } catch {
            throw new Error(`Error when parsing JSON payload (${content})`);
          }

          if (data.type === `failure`) {
            throw {externalException: data.result};
          } else {
            return data.result;
          }
        };

        try {
          // To pass [citgm](https://github.com/nodejs/citgm), we need to suppress timeout failures
          // So add env variable TEST_IGNORE_TIMEOUT_FAILURES to turn on this suppression
          // TODO: investigate whether this is still needed.
          if (process.env.TEST_IGNORE_TIMEOUT_FAILURES) {
            let timer: NodeJS.Timeout | undefined;
            await Promise.race([
              new Promise(resolve => {
                // Resolve 1s ahead of the jest timeout
                timer = setTimeout(resolve, TEST_TIMEOUT - 1000);
              }),
              fn!({path, run, source}),
            ]).finally(() => {
              if (timer) {
                clearTimeout(timer);
              }
            });
            return;
          }
          await fn!({path, run, source});
        } catch (error) {
          error.message = `Temporary fixture folder: ${npath.fromPortablePath(path)}\n\n${error.message}`;
          throw error;
        }
      });
    };

    makeTemporaryEnv.getPackageManagerName = () => {
      return getName();
    };

    makeTemporaryEnv.withConfig = (subDefinition: Record<string, any>) => {
      return withConfig({...definition, ...subDefinition});
    };

    return makeTemporaryEnv;
  };

  return withConfig({});
};

export const testIf = (condition: (() => boolean) | keyof typeof FEATURE_CHECKS | boolean, name: string, execute?: jest.ProvidesCallback | undefined, timeout?: number | undefined) => {
  const isConditionMet = typeof condition === `function`
    ? condition()
    : typeof condition === `boolean`
      ? condition
      : FEATURE_CHECKS[condition];

  const testFn = isConditionMet
    ? test
    : test.skip;

  testFn(name, execute, timeout);
};

let httpsCertificates: {
  server: pem.CertificateCreationResult;
  ca: pem.CertificateCreationResult;
};

export const getHttpsCertificates = async () => {
  if (httpsCertificates)
    return httpsCertificates;

  const createCSR = promisify<pem.CSRCreationOptions, {csr: string, clientKey: string}>(pem.createCSR);
  const createCertificate = promisify<pem.CertificateCreationOptions, pem.CertificateCreationResult>(pem.createCertificate);

  const {csr, clientKey} = await createCSR({commonName: `yarn`});
  const caCertificate = await createCertificate({
    csr,
    clientKey,
    selfSigned: true,
    config: [`[v3_req]`, `basicConstraints = critical,CA:TRUE\``].join(`\n`),
  });

  const serverCSRResult = await createCSR({commonName: `localhost`});

  const serverCertificate = await createCertificate({
    csr: serverCSRResult.csr,
    clientKey: serverCSRResult.clientKey,
    serviceKey: caCertificate.clientKey,
    serviceCertificate: caCertificate.certificate,
    days: 365,
  });

  return (httpsCertificates = {server: serverCertificate, ca: caCertificate});
};
