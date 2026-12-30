import {Filename, PortablePath, ppath, xfs}                             from '@yarnpkg/fslib';

import {createWindowsCmdShim, getCmdExtension, rewriteCmdShimToVerbose} from '../sources/cmdShimUtils';

const VERBOSE_HEADER = [
  `@ECHO off`,
  `GOTO start`,
  `:find_dp0`,
  `SET "dp0=%~dp0"`,
  `EXIT /b`,
  `:start`,
  `SETLOCAL`,
  `CALL :find_dp0`,
].join(`\r\n`);

describe(`cmdShimUtils`, () => {
  describe(`getCmdExtension`, () => {
    it(`respects PATHEXT casing for .cmd`, () => {
      expect(getCmdExtension(`.COM;.EXE;.BAT;.CMD`)).toBe(`.CMD`);
      expect(getCmdExtension(`.EXE;.Cmd;.BAT`)).toBe(`.Cmd`);
      expect(getCmdExtension(`.EXE;.cmd;.BAT`)).toBe(`.cmd`);
    });

    it(`defaults to .cmd when unset or missing`, () => {
      const originalPathext = process.env.PATHEXT;
      delete process.env.PATHEXT;
      try {
        expect(getCmdExtension()).toBe(`.cmd`);
        expect(getCmdExtension(undefined)).toBe(`.cmd`);
      } finally {
        if (originalPathext !== undefined) {
          process.env.PATHEXT = originalPathext;
        }
      }

      expect(getCmdExtension(``)).toBe(`.cmd`);
      expect(getCmdExtension(`.COM;.EXE;.BAT`)).toBe(`.cmd`);
    });
  });

  describe(`rewriteCmdShimToVerbose`, () => {
    it(`rewrites compact node shims into verbose :find_dp0 format preserving CRLF`, () => {
      const compact = [
        `@SETLOCAL`,
        `@IF EXIST "%~dp0\\node.exe" (`,
        `  "%~dp0\\node.exe"  "%~dp0\\..\\typescript\\bin\\tsc" %*`,
        `) ELSE (`,
        `  @SET PATHEXT=%PATHEXT:;.JS;=;%`,
        `  node  "%~dp0\\..\\typescript\\bin\\tsc" %*`,
        `)`,
        ``,
      ].join(`\r\n`);

      const expected = [
        VERBOSE_HEADER,
        `@IF EXIST "%dp0%\\node.exe" (`,
        `  "%dp0%\\node.exe"  "%dp0%\\..\\typescript\\bin\\tsc" %*`,
        `) ELSE (`,
        `  @SET PATHEXT=%PATHEXT:;.JS;=;%`,
        `  node  "%dp0%\\..\\typescript\\bin\\tsc" %*`,
        `)`,
        ``,
      ].join(`\r\n`);

      expect(rewriteCmdShimToVerbose(compact)).toBe(expected);
    });

    it(`rewrites non-node shebang, env -S, and direct binary relative shims`, () => {
      const pythonShim = [
        `@SETLOCAL`,
        `@IF EXIST "%~dp0\\python3.exe" (`,
        `  "%~dp0\\python3.exe"  "%~dp0\\..\\tool\\cli.py" %*`,
        `) ELSE (`,
        `  @SET PATHEXT=%PATHEXT:;.JS;=;%`,
        `  python3  "%~dp0\\..\\tool\\cli.py" %*`,
        `)`,
        ``,
      ].join(`\r\n`);

      expect(rewriteCmdShimToVerbose(pythonShim)).toBe([
        VERBOSE_HEADER,
        `@IF EXIST "%dp0%\\python3.exe" (`,
        `  "%dp0%\\python3.exe"  "%dp0%\\..\\tool\\cli.py" %*`,
        `) ELSE (`,
        `  @SET PATHEXT=%PATHEXT:;.JS;=;%`,
        `  python3  "%dp0%\\..\\tool\\cli.py" %*`,
        `)`,
        ``,
      ].join(`\r\n`));

      const envSShim = [
        `@SETLOCAL`,
        `@IF EXIST "%~dp0\\node.exe" (`,
        `  "%~dp0\\node.exe" --enable-source-maps "%~dp0\\..\\pkg\\bin.js" %*`,
        `) ELSE (`,
        `  @SET PATHEXT=%PATHEXT:;.JS;=;%`,
        `  node --enable-source-maps "%~dp0\\..\\pkg\\bin.js" %*`,
        `)`,
        ``,
      ].join(`\r\n`);

      const rewrittenEnvSShim = rewriteCmdShimToVerbose(envSShim);
      expect(rewrittenEnvSShim).toContain(`"%dp0%\\node.exe" --enable-source-maps "%dp0%\\..\\pkg\\bin.js" %*`);
      expect(rewrittenEnvSShim.slice(rewrittenEnvSShim.indexOf(`EXIT /b`))).not.toMatch(/%~dp0/i);

      const directBinary = `@SETLOCAL\r\n@"%~dp0\\..\\pkg\\tool.exe"   %*\r\n`;
      expect(rewriteCmdShimToVerbose(directBinary)).toBe(`${VERBOSE_HEADER}\r\n@"%dp0%\\..\\pkg\\tool.exe"   %*\r\n`);
    });

    it(`preserves env-var prefixes after CALL :find_dp0 and rewrites %~dp0 inside them`, () => {
      const compact = [
        `@SETLOCAL`,
        `@SET "PATH=%~dp0\\extra:%PATH%"`,
        `@IF NOT DEFINED NODE_PATH (`,
        `  @SET "NODE_PATH=%~dp0\\..\\deps"`,
        `) ELSE (`,
        `  @SET "NODE_PATH=%~dp0\\..\\deps;%NODE_PATH%"`,
        `)`,
        `@"%~dp0\\..\\pkg\\cli.exe"   %*`,
        ``,
      ].join(`\r\n`);

      expect(rewriteCmdShimToVerbose(compact)).toBe([
        VERBOSE_HEADER,
        `@SET "PATH=%dp0%\\extra:%PATH%"`,
        `@IF NOT DEFINED NODE_PATH (`,
        `  @SET "NODE_PATH=%dp0%\\..\\deps"`,
        `) ELSE (`,
        `  @SET "NODE_PATH=%dp0%\\..\\deps;%NODE_PATH%"`,
        `)`,
        `@"%dp0%\\..\\pkg\\cli.exe"   %*`,
        ``,
      ].join(`\r\n`));
    });

    it(`leaves already-absolute targets without %~dp0 unchanged`, () => {
      const absolute = `@SETLOCAL\r\n@"C:\\abs\\tool.exe"   %*\r\n`;
      expect(rewriteCmdShimToVerbose(absolute)).toBe(absolute);
    });

    it(`preserves LF line endings when input uses LF`, () => {
      const compact = `@SETLOCAL\n@"%~dp0\\..\\pkg\\tool.exe"   %*\n`;
      const expected = `${VERBOSE_HEADER.replace(/\r\n/g, `\n`)}\n@"%dp0%\\..\\pkg\\tool.exe"   %*\n`;
      expect(rewriteCmdShimToVerbose(compact)).toBe(expected);
    });

    it(`leaves already-verbose :find_dp0 shims unchanged and is idempotent`, () => {
      const npmVerbose = [
        `@ECHO off`,
        `GOTO start`,
        `:find_dp0`,
        `SET dp0=%~dp0`,
        `EXIT /b`,
        `:start`,
        `SETLOCAL`,
        `CALL :find_dp0`,
        `"%dp0%\\node.exe" "%dp0%\\..\\pkg\\cli.js" %*`,
        ``,
      ].join(`\r\n`);

      expect(rewriteCmdShimToVerbose(npmVerbose)).toBe(npmVerbose);

      const compact = `@SETLOCAL\r\n@"%~dp0\\..\\pkg\\tool.exe"   %*\r\n`;
      const once = rewriteCmdShimToVerbose(compact);
      expect(rewriteCmdShimToVerbose(once)).toBe(once);
    });

    it(`does not rewrite escaped %%~dp0`, () => {
      const escaped = `@SETLOCAL\r\nECHO %%~dp0\r\n@"%~dp0\\..\\pkg\\tool.exe" %*\r\n`;
      expect(rewriteCmdShimToVerbose(escaped)).toBe(`${VERBOSE_HEADER}\r\nECHO %%~dp0\r\n@"%dp0%\\..\\pkg\\tool.exe" %*\r\n`);
    });
  });

  describe(`createWindowsCmdShim`, () => {
    it(`post-processes the .cmd shim written by @zkochan/cmd-shim while leaving the sh shim intact`, async () => {
      await xfs.mktempPromise(async dir => {
        const target = ppath.join(dir, `pkg/bin/cli.js` as PortablePath);
        const symlinkPath = ppath.join(dir, `node_modules/.bin/cli` as PortablePath);
        await xfs.mkdirPromise(ppath.dirname(target), {recursive: true});
        await xfs.writeFilePromise(target, `#!/usr/bin/env node\nconsole.log(\`ok\`);\n`);

        await createWindowsCmdShim(target, symlinkPath, {createCmdFile: true});

        const cmdPath = `${symlinkPath}.cmd` as PortablePath;
        const cmdContent = await xfs.readFilePromise(cmdPath, `utf8`);
        expect(cmdContent.startsWith(`${VERBOSE_HEADER}\r\n`)).toBe(true);
        expect(cmdContent).toContain(`%dp0%`);
        const afterFindDp0 = cmdContent.slice(cmdContent.indexOf(`EXIT /b`));
        expect(afterFindDp0).not.toMatch(/%~dp0/i);
        expect(cmdContent).toContain(`\r\n`);

        const shContent = await xfs.readFilePromise(symlinkPath, `utf8`);
        expect(shContent.startsWith(`#!/bin/sh\n`)).toBe(true);

        const ps1Exists = await xfs.existsPromise(`${symlinkPath}.ps1` as PortablePath);
        expect(ps1Exists).toBe(false);
        expect(ppath.basename(cmdPath)).toBe(`cli.cmd` as Filename);
      });
    });
  });
});
