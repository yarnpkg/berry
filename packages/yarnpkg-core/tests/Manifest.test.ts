import {Manifest}       from '../sources/Manifest';
import * as structUtils from '../sources/structUtils';

describe(`Manifest`, () => {
  it(`should handle byte order mark character`, async () => {
    const manifest = Manifest.fromText(`\uFEFF{"name":"foo"}`);
    expect(manifest.name!.name).toEqual(`foo`);
  });

  it(`should handle 'workspaces' set to null`, () => {
    expect(() => Manifest.fromText(`{"workspaces":null}`)).not.toThrow();
  });

  describe(`exportTo`, () => {
    it(`should add a scripts field if a script was newly added`, () => {
      const manifest = Manifest.fromText(`{}`);
      manifest.scripts.set(`foo`, `bar`);
      expect(manifest.exportTo({}).scripts).toEqual({foo: `bar`});
    });

    it(`should remove the scripts field if the last script was deleted`, () => {
      const manifest = Manifest.fromText(`{ "scripts": { "foo": "bar" } }`);
      manifest.scripts.delete(`foo`);
      expect(manifest.exportTo({}).scripts).toBeUndefined();
    });

    it(`should respect changes to scripts, preserving existing order`, () => {
      const manifest = Manifest.fromText(`{ "scripts": { "zzz-first": "first", "aaa-last": "last" } }`);
      manifest.scripts.set(`zzz-first`, `changed first`);
      manifest.scripts.delete(`aaa-last`);
      manifest.scripts.set(`start`, `node index.js`);

      expect(Object.entries(manifest.exportTo({}).scripts)).toEqual([
        [`zzz-first`, `changed first`],
        [`start`, `node index.js`],
      ]);
    });

    it(`should preserve bin if a string was specified`, () => {
      const manifest = Manifest.fromText(`{ "name": "name", "bin": "./bin.js" }`);
      expect(manifest.exportTo({}).bin).toEqual(`./bin.js`);
    });

    it(`should preserve bin map if a hash was specified`, () => {
      const manifest = Manifest.fromText(`{ "name": "name", "bin": { "bin1": "./bin1.js", "bin2": "./bin2.js" } }`);
      expect(manifest.exportTo({}).bin).toEqual({bin1: `./bin1.js`, bin2: `./bin2.js`});
    });

    it(`should remove bin if an empty path was specified`, () => {
      const manifest = Manifest.fromText(`{ "name": "name", "bin": "" }`);
      expect(manifest.exportTo({}).bin).toEqual(undefined);
    });

    it(`should remove entries from bin map if an empty path was specified`, () => {
      const manifest = Manifest.fromText(`{ "name": "name", "bin": { "bin1": " ", "bin2": "./bin2.js" } }`);
      expect(manifest.exportTo({}).bin).toEqual({bin2: `./bin2.js`});
    });
  });

  describe(`publishConfig`, () => {
    it(`should parse provenance field when set to true`, () => {
      const manifest = Manifest.fromText(`{ "publishConfig": { "provenance": true } }`);
      expect(manifest.publishConfig?.provenance).toBe(true);
    });

    it(`should parse provenance field when set to false`, () => {
      const manifest = Manifest.fromText(`{ "publishConfig": { "provenance": false } }`);
      expect(manifest.publishConfig?.provenance).toBe(false);
    });

    it(`should ignore non-boolean provenance values`, () => {
      const manifest = Manifest.fromText(`{ "publishConfig": { "provenance": "true" } }`);
      expect(manifest.publishConfig?.provenance).toBeUndefined();
    });
  });

  describe(`dependency names`, () => {
    it.each([
      [`dependencies`],
      [`devDependencies`],
      [`peerDependencies`],
      [`optionalDependencies`],
    ])(`should ignore the %s whose name starts with a dot`, field => {
      const manifest = Manifest.fromText(JSON.stringify({[field]: {[`.bin`]: `1.0.0`, [`.store`]: `1.0.0`, valid: `1.0.0`}}));

      const dependencies = field === `peerDependencies`
        ? manifest.peerDependencies
        : field === `devDependencies`
          ? manifest.devDependencies
          : manifest.dependencies;

      expect([...dependencies.values()].map(descriptor => descriptor.name)).toEqual([`valid`]);
      expect(manifest.errors.map(error => error.message)).toEqual([
        `Parsing failed for the dependency name '.bin'`,
        `Parsing failed for the dependency name '.store'`,
      ]);
    });

    it(`should accept scoped dependencies whose name starts with a dot`, () => {
      const manifest = Manifest.fromText(JSON.stringify({dependencies: {[`@scope/.foo`]: `1.0.0`, [`foo.`]: `1.0.0`}}));
      expect([...manifest.dependencies.values()].map(descriptor => structUtils.stringifyIdent(descriptor))).toEqual([`@scope/.foo`, `foo.`]);
      expect(manifest.errors).toEqual([]);
    });
  });
});
