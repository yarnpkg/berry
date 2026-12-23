import * as structUtils from '../sources/structUtils';

describe(`structUtils`, () => {
  describe(`parseIdent`, () => {
    it.each([
      [`foo`, null, `foo`],
      [`@scope/foo`, `scope`, `foo`],
      [`.foo`, null, `.foo`],
      [`foo.`, null, `foo.`],
      [`@scope/...`, `scope`, `...`],
    ])(`should parse %j`, (string, scope, name) => {
      expect(structUtils.parseIdent(string)).toMatchObject({scope, name});
    });

    it.each([
      [`.`],
      [`..`],
      [`@./foo`],
      [`@../foo`],
      [`@scope/.`],
      [`@scope/..`],
      [`foo\\bar`],
      [`..\\..\\foo`],
      [`@scope\\..\\../foo`],
      [`@scope/foo\\bar`],
    ])(`should reject %j`, string => {
      expect(structUtils.tryParseIdent(string)).toEqual(null);
      expect(() => structUtils.parseIdent(string)).toThrow(`Invalid ident`);
    });
  });

  describe(`parseDescriptor`, () => {
    it.each([
      [`..@npm:1.0.0`],
      [`.@npm:1.0.0`],
      [`@scope/..@npm:1.0.0`],
      [`foo\\bar@npm:1.0.0`],
    ])(`should reject %j`, string => {
      expect(structUtils.tryParseDescriptor(string, true)).toEqual(null);
      expect(() => structUtils.parseDescriptor(string, true)).toThrow(`Invalid descriptor`);
    });

    it(`should accept dots and backslashes in the range`, () => {
      expect(structUtils.parseDescriptor(`foo@npm:..\\bar@1.0.0`, true)).toMatchObject({name: `foo`, range: `npm:..\\bar@1.0.0`});
    });
  });

  describe(`parseLocator`, () => {
    it.each([
      [`..@npm:1.0.0`],
      [`.@npm:1.0.0`],
      [`@scope/..@npm:1.0.0`],
      [`foo\\bar@npm:1.0.0`],
    ])(`should reject %j`, string => {
      expect(structUtils.tryParseLocator(string, true)).toEqual(null);
      expect(() => structUtils.parseLocator(string, true)).toThrow(`Invalid locator`);
    });
  });
});
