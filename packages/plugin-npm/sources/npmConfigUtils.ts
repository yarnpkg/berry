import {Configuration, Manifest, Ident, structUtils, semverUtils} from '@yarnpkg/core';
import micromatch                                                 from 'micromatch';
import semver                                                     from 'semver';

import type {PackageMetadata}                                     from './npmHttpUtils';

export enum RegistryType {
  AUDIT_REGISTRY = `npmAuditRegistry`,
  FETCH_REGISTRY = `npmRegistryServer`,
  PUBLISH_REGISTRY = `npmPublishRegistry`,
}

// A union rather than an enum: TypeScript loads this package through its real path and virtual ones, and two copies of an enum are different types
export type TrustPolicyGate = `off` | `no-remove`;

export interface MapLike {
  get(key: string): any;
}

export function normalizeRegistry(registry: string) {
  return registry.replace(/\/$/, ``);
}

export function getAuditRegistry({configuration}: {configuration: Configuration}) {
  return getDefaultRegistry({configuration, type: RegistryType.AUDIT_REGISTRY});
}

export function getPublishRegistry(manifest: Manifest, {configuration}: {configuration: Configuration}) {
  if (manifest.publishConfig?.registry)
    return normalizeRegistry(manifest.publishConfig.registry);

  if (manifest.name)
    return getScopeRegistry(manifest.name.scope, {configuration, type: RegistryType.PUBLISH_REGISTRY});

  return getDefaultRegistry({configuration, type: RegistryType.PUBLISH_REGISTRY});
}

export function getScopeRegistry(scope: string | null, {configuration, type = RegistryType.FETCH_REGISTRY}: {configuration: Configuration, type?: RegistryType}): string {
  const scopeConfiguration = getScopeConfiguration(scope, {configuration});
  if (scopeConfiguration === null)
    return getDefaultRegistry({configuration, type});

  const scopeRegistry = scopeConfiguration.get(type);
  if (scopeRegistry === null)
    return getDefaultRegistry({configuration, type});

  return normalizeRegistry(scopeRegistry);
}

export function getDefaultRegistry({configuration, type = RegistryType.FETCH_REGISTRY}: {configuration: Configuration, type?: RegistryType}): string {
  const defaultRegistry = configuration.get(type);
  if (defaultRegistry !== null)
    return normalizeRegistry(defaultRegistry);

  return normalizeRegistry(configuration.get(RegistryType.FETCH_REGISTRY));
}

export function getRegistryConfiguration(registry: string, {configuration}: {configuration: Configuration}): MapLike | null {
  const registryConfigurations = configuration.get(`npmRegistries`);
  const normalizedRegistry = normalizeRegistry(registry);

  const exactEntry = registryConfigurations.get(normalizedRegistry);
  if (typeof exactEntry !== `undefined`)
    return exactEntry;

  const noProtocolEntry = registryConfigurations.get(normalizedRegistry.replace(/^[a-z]+:/, ``));
  if (typeof noProtocolEntry !== `undefined`)
    return noProtocolEntry;

  return null;
}

const JSR_DEFAULT_SCOPE_CONFIGURATION = new Map([
  [`npmRegistryServer`, `https://npm.jsr.io/`],
]);

export function getScopeConfiguration(scope: string | null, {configuration}: {configuration: Configuration}): MapLike | null {
  if (scope === null)
    return null;

  const scopeConfigurations = configuration.get(`npmScopes`);

  const scopeConfiguration = scopeConfigurations.get(scope);
  if (scopeConfiguration)
    return scopeConfiguration;

  if (scope === `jsr`)
    return JSR_DEFAULT_SCOPE_CONFIGURATION;

  return null;
}

export function getAuthConfiguration(registry: string, {configuration, ident}: {configuration: Configuration, ident?: Ident}): MapLike {
  const scopeConfiguration = ident && getScopeConfiguration(ident.scope, {configuration});

  if (scopeConfiguration?.get(`npmAuthIdent`) || scopeConfiguration?.get(`npmAuthToken`))
    return scopeConfiguration;

  const registryConfiguration = getRegistryConfiguration(registry, {configuration});

  return registryConfiguration || configuration;
}

export function getMinimalAgeGate(ident: Ident | null, {configuration}: {configuration: Configuration}): number {
  if (ident?.scope) {
    const scopeConfiguration = getScopeConfiguration(ident.scope, {configuration});
    const scopeGate = scopeConfiguration?.get(`npmMinimalAgeGate`);
    if (typeof scopeGate === `number`) {
      return scopeGate;
    }
  }

  return configuration.get(`npmMinimalAgeGate`);
}

export function getTrustPolicyGate(ident: Ident, {configuration}: {configuration: Configuration}): TrustPolicyGate {
  return getScopeConfiguration(ident.scope, {configuration})?.get(`npmTrustPolicyGate`) ?? configuration.get(`npmTrustPolicyGate`);
}

/**
 * Whether a version has no provenance attestation while a version published
 * before it had one, which is what a publish from a stolen token looks like
 * on a package that normally publishes from CI.
 */
function isProvenanceRemoved({version, publishTimes, versions}: Pick<IsPackageApprovedOptions, `version` | `publishTimes` | `versions`>) {
  if (!versions || versions[version]?.dist?.attestations?.provenance)
    return false;

  const isStable = semver.prerelease(version) === null;
  const versionTime = publishTimes?.[version];

  return Object.entries(versions).some(([otherVersion, other]) => {
    // Like pnpm and Yarn 6, prereleases don't count when a stable version is checked
    if (!other.dist?.attestations?.provenance || (isStable && semver.prerelease(otherVersion) !== null))
      return false;

    // Like the age gate, a version without a publish date can't be checked, so it gets quarantined
    if (typeof versionTime === `undefined`)
      return true;

    const otherTime = publishTimes?.[otherVersion];
    return typeof otherTime !== `undefined` && new Date(otherTime) < new Date(versionTime);
  });
}

function shouldBeQuarantined({configuration, ident, version, publishTimes, versions}: IsPackageApprovedOptions) {
  if (getTrustPolicyGate(ident, {configuration}) === `no-remove` && isProvenanceRemoved({version, publishTimes, versions}))
    return true;

  const minimalAgeGate = getMinimalAgeGate(ident, {configuration});

  if (minimalAgeGate) {
    const versionTime = publishTimes?.[version];
    if (typeof versionTime === `undefined`)
      return true;

    const ageMinutes = (new Date().getTime() - new Date(versionTime).getTime()) / 60 / 1000;
    if (ageMinutes < minimalAgeGate) {
      return true;
    }
  }

  return false;
}

function checkIdent(ident: Ident, version: string, entry: string) {
  const validator = structUtils.tryParseDescriptor(entry);
  if (!validator)
    return false;

  if (validator.identHash !== ident.identHash && !micromatch.isMatch(structUtils.stringifyIdent(ident), structUtils.stringifyIdent(validator)))
    return false;

  if (validator.range === `unknown`)
    return true;

  const validatorRange = semverUtils.validRange(validator.range);
  if (!validatorRange)
    return false;

  if (!validatorRange.test(version))
    return false;

  return true;
}

export type IsPackageApprovedOptions = {
  configuration: Configuration;
  ident: Ident;
  version: string;
  publishTimes?: Record<string, string>;
  versions?: PackageMetadata[`versions`];
};

function isPreapproved({configuration, ident, version}: IsPackageApprovedOptions) {
  return configuration.get(`npmPreapprovedPackages`).some(entry => {
    return checkIdent(ident, version, entry);
  });
}

export function isPackageApproved(params: IsPackageApprovedOptions) {
  return !shouldBeQuarantined(params) || isPreapproved(params);
}
