import {PortablePath, npath, xfs} from '@yarnpkg/fslib';

export function getCmdExtension(pathext: string | undefined = process.env.PATHEXT): string {
  if (pathext) {
    const cmdExtension = pathext
      .split(`;`)
      .find(ext => ext.toLowerCase() === `.cmd`);

    if (cmdExtension) {
      return cmdExtension;
    }
  }

  return `.cmd`;
}

export function rewriteCmdShimToVerbose(content: string): string {
  // Leave absolute targets (no unescaped %~dp0) and already-verbose shims untouched
  if (!/(?<!%)%~dp0/i.test(content) || /^:find_dp0\b/im.test(content))
    return content;

  const eol = content.includes(`\r\n`) ? `\r\n` : `\n`;
  // Drop one redundant leading SETLOCAL since the verbose header runs SETLOCAL before CALL :find_dp0
  const body = content.replace(/^@?SETLOCAL\r?\n/i, ``);
  const rewrittenBody = body.replace(/(?<!%)%~dp0/gi, `%dp0%`);

  const header = [
    `@ECHO off`,
    `GOTO start`,
    `:find_dp0`,
    `SET "dp0=%~dp0"`,
    `EXIT /b`,
    `:start`,
    `SETLOCAL`,
    `CALL :find_dp0`,
  ].join(eol);

  return `${header}${eol}${rewrittenBody}`;
}

export async function createWindowsCmdShim(
  target: PortablePath,
  symlinkPath: PortablePath,
  {createCmdFile}: {createCmdFile?: boolean} = {},
): Promise<void> {
  // Loaded on demand: cmd-shim loads graceful-fs, which patches `process.cwd` and `fs.close` on import
  const {default: cmdShim} = await import(`@zkochan/cmd-shim`);
  await cmdShim(
    npath.fromPortablePath(target),
    npath.fromPortablePath(symlinkPath),
    {
      createPwshFile: false,
      ...(createCmdFile !== undefined ? {createCmdFile} : {}),
    },
  );

  const cmdExtension = getCmdExtension();
  let cmdShimPath = `${symlinkPath}${cmdExtension}` as PortablePath;
  if (!await xfs.existsPromise(cmdShimPath) && cmdExtension !== `.cmd`)
    cmdShimPath = `${symlinkPath}.cmd` as PortablePath;

  if (!await xfs.existsPromise(cmdShimPath))
    return;

  const original = await xfs.readFilePromise(cmdShimPath, `utf8`);
  const updated = rewriteCmdShimToVerbose(original);
  if (updated !== original) {
    await xfs.writeFilePromise(cmdShimPath, updated);
  }
}
