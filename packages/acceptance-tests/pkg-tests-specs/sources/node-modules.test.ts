import {WindowsLinkType}                           from '@yarnpkg/core';
import {xfs, npath, PortablePath, ppath, Filename} from '@yarnpkg/fslib';
import {parseSyml}                                 from '@yarnpkg/parsers';


const {
  exec: {execFile, execPromise},
  fs: {writeFile, writeJson, FsLinkType, determineLinkType},
  tests: {testIf},
} = require(`pkg-tests-core`);

const IDENTICAL_FILE_CONTENT = `export {};\n`;

const writeIdenticalFilesPackage = async (packagePath: PortablePath, name: string, fileCount: number) => {
  await writeJson(ppath.join(packagePath, Filename.manifest), {
    name,
    version: `1.0.0`,
  });

  for (let i = 0; i < fileCount; i++) {
    await xfs.writeFilePromise(ppath.join(packagePath, `file${i}.d.ts` as Filename), IDENTICAL_FILE_CONTENT);
  }
};

const expectIdenticalFiles = async (packagePath: PortablePath, fileCount: number) => {
  for (let i = 0; i < fileCount; i++) {
    expect(await xfs.readFilePromise(ppath.join(packagePath, `file${i}.d.ts` as Filename), `utf8`)).toEqual(IDENTICAL_FILE_CONTENT);
  }
};

describe(`Node_Modules`, () => {
  it(`should install one dependency`,
    makeTemporaryEnv(
      {
        dependencies: {
          [`resolve`]: `1.9.0`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await run(`install`);

        await expect(source(`require('resolve').sync('resolve')`)).resolves.toEqual(
          await source(`require.resolve('resolve')`),
        );
      },
    ),
  );

  testIf(
    () => process.platform !== `win32`,
    `should setup the right symlinks`,
    makeTemporaryEnv(
      {
        dependencies: {
          [`has-symlinks`]: `1.0.0`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await run(`install`);

        await expect(source(`require('has-symlinks/symlink')`)).resolves.toMatchObject({
          name: `has-symlinks`,
          version: `1.0.0`,
        });
      },
    ),
  );

  test(
    `workspace packages shouldn't be hoisted if they conflict with root dependencies`,
    makeTemporaryEnv(
      {
        private: true,
        workspaces: [`packages/*`],
        dependencies: {
          [`no-deps`]: `*`,
        },
      },
      {
        enableTransparentWorkspaces: false,
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await writeFile(
          npath.toPortablePath(`${path}/index.js`),
          `
            module.exports = require('no-deps/package.json');
          `,
        );

        await writeJson(npath.toPortablePath(`${path}/packages/workspace/package.json`), {
          name: `workspace`,
          version: `1.0.0`,
          dependencies: {
            [`no-deps`]: `workspace:*`,
          },
        });

        await writeJson(npath.toPortablePath(`${path}/packages/no-deps/package.json`), {
          name: `no-deps`,
          version: `1.0.0-local`,
        });

        await run(`install`);

        await expect(source(`require('.')`)).resolves.toMatchObject({
          name: `no-deps`,
          version: `2.0.0`,
        });
      },
    ),
  );

  test(
    `should support 'yarn run' from within build scripts`,
    makeTemporaryEnv(
      {
        dependencies: {
          pkg: `file:./pkg`,
        },
      },
      {
        enableScripts: true,
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await writeJson(npath.toPortablePath(`${path}/pkg/package.json`), {
          name: `pkg`,
          scripts: {
            postinstall: `yarn run foo`,
            foo: `pwd`,
          },
        });

        await expect(run(`install`)).resolves.toBeTruthy();
      },
    ),
  );

  test(`should not fail if target bin link does not exist`,
    makeTemporaryEnv(
      {
        name: `pkg`,
        bin: `dist/bin/index.js`,
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await expect(run(`install`)).resolves.toBeTruthy();
        await expect(xfs.lstatPromise(npath.toPortablePath(`${path}/node_modules/.bin/pkg`))).rejects.toThrow();

        await writeFile(npath.toPortablePath(`${path}/dist/bin/index.js`), ``);

        await expect(run(`install`)).resolves.toBeTruthy();
        const stats = await xfs.lstatPromise(npath.toPortablePath(`${path}/node_modules/.bin/pkg`));

        expect(stats).toBeDefined();

        if (process.platform !== `win32`) {
          // Check that destination has 0o700 - execute for all permissions set
          expect(stats.mode & 0o700).toEqual(0o700);
        }
      },
    ),
  );

  test(`should prefer direct dependency bins over transitive dependency bins`,
    makeTemporaryEnv(
      {
        dependencies: {
          [`@fixture/native`]: `npm:has-bin-entries@2.0.0`,
          [`has-bin-entries`]: `npm:one-dep-alias-bins@1.0.0`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run}) => {
        await run(`install`);

        const installState = parseSyml(await xfs.readFilePromise(ppath.join(path, `node_modules/.yarn-state.yml` as PortablePath), `utf8`));
        const rootState = Object.values<any>(installState).find(({locations}) => locations?.includes(``));

        expect(rootState?.bin?.[`.`]?.[`has-bin-entries-with-relative-require`]).toEqual(`@fixture/native/bin-with-relative-require.js`);

        if (process.platform !== `win32`) {
          await expect(run(`node`, `${path}/node_modules/.bin/has-bin-entries-with-relative-require`)).resolves.toMatchObject({
            stdout: `2.0.0\n`,
          });
        }
      },
    ),
  );

  test(`should prefer a declared binary even when a hoisted scope is visited first`,
    makeTemporaryEnv(
      {
        dependencies: {
          [`@fixture/anchor`]: `npm:no-deps@1.0.0`,
          [`has-bin-entries`]: `2.0.0`,
          [`one-dep-alias-bins`]: `1.0.0`,
        },
      },
      {nodeLinker: `node-modules`},
      async ({path, run}) => {
        await run(`install`);

        const state = parseSyml(await xfs.readFilePromise(ppath.join(path, `node_modules/.yarn-state.yml` as PortablePath), `utf8`));
        const root = Object.values<any>(state).find(({locations}) => locations?.includes(``));
        expect(root?.bin?.[`.`]?.[`has-bin-entries-with-relative-require`]).toBe(`has-bin-entries/bin-with-relative-require.js`);
      },
    ),
  );

  test(`should prefer a declared binary in child workspaces and nested dependencies`,
    makeTemporaryEnv(
      {
        private: true,
        workspaces: [`packages/*`],
        dependencies: {
          [`@fixture/anchor`]: `npm:no-deps@2.0.0`,
          [`@fixture/old`]: `npm:no-deps@1.0.0`,
          [`has-bin-entries`]: `1.0.0`,
          [`one-dep-alias-bins`]: `npm:no-deps@1.0.0`,
          [`nested-pkg`]: `file:./nested-pkg`,
        },
      },
      {
        nodeLinker: `node-modules`,
        nmHoistingLimits: `workspaces`,
      },
      async ({path, run}) => {
        await writeJson(`${path}/packages/child/package.json`, {
          dependencies: {
            [`@fixture/anchor`]: `npm:no-deps@1.0.0`,
            [`has-bin-entries`]: `2.0.0`,
            [`one-dep-alias-bins`]: `1.0.0`,
          },
        });
        await writeJson(`${path}/packages/named/package.json`, {
          name: `named-child`,
          dependencies: {
            [`@fixture/anchor`]: `npm:no-deps@1.0.0`,
            [`has-bin-entries`]: `2.0.0`,
            [`one-dep-alias-bins`]: `1.0.0`,
          },
        });
        await writeJson(`${path}/nested-pkg/package.json`, {
          name: `nested-pkg`,
          version: `1.0.0`,
          dependencies: {
            [`@fixture/anchor`]: `npm:no-deps@1.0.0`,
            [`has-bin-entries`]: `2.0.0`,
            [`one-dep-alias-bins`]: `1.0.0`,
          },
        });

        await run(`install`);

        const state = parseSyml(await xfs.readFilePromise(ppath.join(path, `node_modules/.yarn-state.yml` as PortablePath), `utf8`));
        const root = Object.values<any>(state).find(({locations}) => locations?.includes(``));
        for (const owner of [`packages/child`, `packages/named`, `node_modules/nested-pkg`]) {
          expect(xfs.existsSync(ppath.join(path, `${owner}/node_modules/@fixture/old` as PortablePath))).toBe(true);
          expect(root?.bin?.[owner]?.[`has-bin-entries-with-relative-require`]).toBe(`has-bin-entries/bin-with-relative-require.js`);
        }
      },
    ),
  );

  testIf(() => process.platform === `win32` && typeof process.env.MSYSTEM !== `undefined`,
    `should generate .bin shims that run from MSYS2 shells without argument path conversion`,
    makeTemporaryEnv(
      {
        dependencies: {
          [`has-bin-entries`]: `1.0.0`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run}) => {
        await run(`install`);

        // A bin reached through an absolute path (or the PATH) gets an MSYS path as `$0`
        await expect(execFile(`sh`, [`-c`, `"$PWD/node_modules/.bin/has-bin-entries" foo`], {
          cwd: path,
          env: {
            ...process.env,
            MSYS_NO_PATHCONV: `1`,
            MSYS2_ARG_CONV_EXCL: `*`,
          },
        })).resolves.toMatchObject({
          stdout: `foo\n`,
        });
      },
    ),
  );

  testIf(() => process.platform === `win32`,
    `should generate .bin shims for bins using an env -S shebang`,
    makeTemporaryEnv(
      {
        name: `pkg`,
        bin: `bin.js`,
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run}) => {
        await writeFile(`${path}/bin.js`, `#!/usr/bin/env -S node --enable-source-maps\nconsole.log(process.execArgv.join(\` \`));\n`);
        await run(`install`);

        await expect(execFile(`cmd.exe`, [`/d`, `/s`, `/c`, `node_modules\\.bin\\pkg`], {
          cwd: path,
        })).resolves.toMatchObject({
          stdout: `--enable-source-maps\n`,
        });
      },
    ),
  );

  testIf(() => process.platform === `win32`,
    `should generate .bin .cmd shims that survive quoted PATH invocation (npx on npm >= 11.21.3)`,
    makeTemporaryEnv(
      {
        dependencies: {
          [`has-bin-entries`]: `1.0.0`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run}) => {
        await run(`install`);

        await xfs.mktempPromise(async otherDir => {
          const pathKey = Object.keys(process.env).find(key => key.toLowerCase() === `path`) ?? `PATH`;
          const env: NodeJS.ProcessEnv = {
            ...process.env,
            [pathKey]: `${npath.fromPortablePath(ppath.join(path, `node_modules/.bin` as PortablePath))};${process.env[pathKey] ?? ``}`,
          };

          const {stdout} = await execPromise(`^"has-bin-entries^" foo`, {
            cwd: npath.fromPortablePath(otherDir),
            env,
          });
          expect(stdout.trim()).toBe(`foo`);
        });
      },
    ),
  );

  test(`should support dependency via link: protocol to a missing folder`,
    makeTemporaryEnv(
      {
        dependencies: {
          abc: `link:../abc`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await writeFile(npath.toPortablePath(`${path}/../one-fixed-dep.local/abc.js`), ``);

        await expect(run(`install`)).resolves.toBeTruthy();

        await expect(xfs.lstatPromise(npath.toPortablePath(`${path}/node_modules/abc`))).resolves.toBeDefined();
      },
    ),
  );

  test(`should not treat link: dependencies as an inner workspaces`,
    makeTemporaryEnv(
      {
        private: true,
        dependencies: {
          [`one-fixed-dep`]: `2.0.0`,
          [`app`]: `link:./app`,
        },
        workspaces: [
          `app/plugins/*`,
        ],
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await writeJson(npath.toPortablePath(`${path}/app/plugins/foo-plugin/package.json`), {
          name: `foo-plugin`,
          version: `1.0.0`,
          dependencies: {
            [`one-fixed-dep`]: `1.0.0`,
          },
        });

        await run(`install`);

        expect(await xfs.existsPromise(npath.toPortablePath(`${path}/app/node_modules`))).toBe(false);
      },
    ),
  );

  test(`should support replacement of regular dependency with portal: protocol dependency`,
    makeTemporaryEnv(
      {
        private: true,
        dependencies: {
          [`one-fixed-dep`]: `*`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await writeJson(npath.toPortablePath(`${path}/../one-fixed-dep.local/package.json`), {
          name: `one-fixed-dep`,
          bin: `abc.js`,
          dependencies: {
            [`no-deps`]: `*`,
          },
        });
        await writeFile(npath.toPortablePath(`${path}/../one-fixed-dep.local/abc.js`), ``);

        await expect(run(`install`)).resolves.toBeTruthy();

        await writeJson(npath.toPortablePath(`${path}/package.json`), {
          private: true,
          dependencies: {
            [`one-fixed-dep`]: `portal:../one-fixed-dep.local`,
          },
        });

        await expect(run(`install`)).resolves.toBeTruthy();
        await expect(xfs.lstatPromise(npath.toPortablePath(`${path}/../one-fixed-dep.local/node_modules`))).rejects.toThrow();
        await expect(xfs.lstatPromise(npath.toPortablePath(`${path}/node_modules/.bin/one-fixed-dep`))).resolves.toBeDefined();
      },
    ),
  );

  test(`should return real cwd for scripts inside workspaces`,
    makeTemporaryEnv(
      {
        private: true,
        workspaces: [`packages/*`],
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await writeJson(npath.toPortablePath(`${path}/packages/workspace/package.json`), {
          name: `workspace`,
          version: `1.0.0`,
          scripts: {
            [`ws:cwd`]: `node -p 'process.cwd()'`,
          },
        });

        await run(`install`);

        expect((await run(`run`, `ws:cwd`)).stdout.trim()).toEqual(npath.fromPortablePath(`${path}/packages/workspace`));
      },
    ),
  );

  test(`should not recreate folders when package is updated`,
    makeTemporaryEnv(
      {
        private: true,
        dependencies: {
          [`no-deps`]: `1.0.0`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run}) => {
        await expect(run(`install`)).resolves.toBeTruthy();

        const nmFolderInode = xfs.statSync(npath.toPortablePath(`${path}/node_modules`)).ino;
        const depFolderInode = xfs.statSync(npath.toPortablePath(`${path}/node_modules/no-deps`)).ino;

        await writeJson(npath.toPortablePath(`${path}/package.json`), {
          private: true,
          dependencies: {
            [`no-deps`]: `2.0.0`,
          },
        });

        await expect(run(`install`)).resolves.toBeTruthy();

        expect(xfs.statSync(npath.toPortablePath(`${path}/node_modules`)).ino).toEqual(nmFolderInode);
        expect(xfs.statSync(npath.toPortablePath(`${path}/node_modules/no-deps`)).ino).toEqual(depFolderInode);
      },
    ),
  );

  test(`should skip linking incompatible package`,
    makeTemporaryEnv(
      {
        private: true,
        dependencies: {
          dep: `file:./dep`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await writeJson(npath.toPortablePath(`${path}/dep/package.json`), {
          name: `dep`,
          version: `1.0.0`,
          os: [`!${process.platform}`],
          scripts: {
            postinstall: `echo 'Shall not be run'`,
          },
        });

        const stdout = (await run(`install`)).stdout;

        expect(stdout).not.toContain(`Shall not be run`);

        // We shouldn't show logs when a package is skipped because they get really spammy when a package has a lot of conditional deps
        expect(stdout).not.toMatch(new RegExp(`dep@file:./dep.*The ${process.platform}-${process.arch} architecture is incompatible with this module, link skipped.`));

        await expect(source(`require('dep')`)).rejects.toMatchObject({
          externalException: {
            code: `MODULE_NOT_FOUND`,
          },
        });
      },
    ),
  );

  test(`should support aliases`,
    makeTemporaryEnv(
      {
        private: true,
        workspaces: [`packages/*`],
        dependencies: {
          [`no-deps`]: `1.0.0`,
          [`no-deps2`]: `npm:no-deps@2.0.0`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await writeJson(npath.toPortablePath(`${path}/packages/workspace/package.json`), {
          name: `workspace`,
          version: `1.0.0`,
          dependencies: {
            [`no-deps`]: `npm:no-deps-bins@1.0.0`, // Should NOT be hoisted to the top
            [`no-deps2`]: `npm:no-deps@2.0.0`,     // Should be hoisted to the top
          },
        });
        await writeFile(`${path}/packages/workspace/index.js`,
          `module.exports = require('./package.json');\n` +
          `for (const key of ['dependencies', 'devDependencies', 'peerDependencies']) {\n` +
          `    for (const dep of Object.keys(module.exports[key] || {})) {\n` +
          `        module.exports[key][dep] = require(dep);\n` +
          `    }}\n`);

        await run(`install`);

        await expect(source(`require('no-deps')`)).resolves.toEqual({
          name: `no-deps`,
          version: `1.0.0`,
        });
        await expect(source(`require('no-deps2')`)).resolves.toEqual({
          name: `no-deps`,
          version: `2.0.0`,
        });
        await expect(source(`require('workspace').dependencies['no-deps2'] === require('no-deps2')`)).resolves.toEqual(true);
        await expect(source(`require('workspace').dependencies['no-deps']`)).resolves.toEqual({
          bin: `./bin`,
          name: `no-deps-bins`,
          version: `1.0.0`,
        });
      },
    ),
  );

  test(`should not create duplicate copies of aliased packages`,
    makeTemporaryEnv(
      {
        private: true,
        dependencies: {
          [`no-deps2`]: `npm:no-deps@2.0.0`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await run(`install`);

        expect(await xfs.existsPromise(`${path}/node_modules/no-deps2/node_modules/no-deps` as PortablePath)).toBe(false);
      },
    ),
  );

  test(`should not hoist package peer dependent on parent if conflict exists`,
    // . -> dep -> conflict@2 -> unhoistable --> conflict
    //   -> conflict@1
    // `unhoistable` cannot be hoisted to the top, otherwise it will use wrong `conflict` version
    makeTemporaryEnv(
      {
        private: true,
        dependencies: {
          dep: `file:./dep`,
          conflict: `file:./conflict1`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await writeJson(npath.toPortablePath(`${path}/conflict1/package.json`), {
          name: `conflict`,
          version: `1.0.0`,
        });

        await writeJson(npath.toPortablePath(`${path}/conflict2/package.json`), {
          name: `conflict`,
          version: `2.0.0`,
          dependencies: {
            unhoistable: `file:../unhoistable`,
          },
        });

        await writeJson(npath.toPortablePath(`${path}/dep/package.json`), {
          name: `dep`,
          version: `1.0.0`,
          dependencies: {
            conflict: `file:../conflict2`,
          },
        });

        await writeJson(npath.toPortablePath(`${path}/unhoistable/package.json`), {
          name: `unhoistable`,
          version: `1.0.0`,
          peerDependencies: {
            conflict: `2.0.0`,
          },
        });
        await writeFile(`${path}/packages/unhoistable/index.js`,
          `module.exports = require('conflict/package.json').version`);

        await run(`install`);

        expect(await xfs.existsPromise(`${path}/node_modules/unhoistable` as PortablePath)).toBe(false);
      },
    ),
  );

  test(`should not produce orphaned symlinks on dependency removal having bin entries`,
    makeTemporaryEnv(
      {
        private: true,
        dependencies: {
          dep1: `file:./dep1`,
          dep2: `file:./dep2`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await writeJson(npath.toPortablePath(`${path}/dep1/package.json`), {
          name: `dep1`,
          version: `1.0.0`,
          bin: `bin1.js`,
        });
        await writeFile(`${path}/dep1/bin1.js`, ``);
        await writeJson(npath.toPortablePath(`${path}/dep2/package.json`), {
          name: `dep2`,
          version: `1.0.0`,
          bin: `bin2.js`,
        });
        await writeFile(`${path}/dep2/bin2.js`, ``);

        await run(`install`);

        const binPaths = [`${path}/node_modules/.bin/dep1` as PortablePath];
        if (process.platform === `win32`)
          binPaths.push(`${path}/node_modules/.bin/dep1.cmd` as PortablePath);

        for (const binPath of binPaths)
          await expect(xfs.lstatPromise(binPath)).resolves.toBeDefined();

        await run(`remove`, `dep1`);

        for (const binPath of binPaths) {
          await expect(xfs.lstatPromise(binPath)).rejects.toBeDefined();
        }
      },
    ),
  );

  test(`should respect transitive peer dependencies`,
    // . -> no-deps@1
    //   -> workspace -> peer-deps-lvl1 -> peer-deps-lvl2 --> no-deps
    //                                  --> no-deps
    //                -> no-deps@2
    // peer-deps-lvl2 inside workspace must not be hoisted to the top, otherwise it will use no-deps@1 instead of no-deps@2
    makeTemporaryEnv(
      {
        private: true,
        workspaces: [`workspace`],
        dependencies: {
          'no-deps': `1.0.0`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await writeJson(npath.toPortablePath(`${path}/workspace/package.json`), {
          name: `workspace`,
          version: `1.0.0`,
          dependencies: {
            'peer-deps-lvl1': `1.0.0`,
            'no-deps': `2.0.0`,
          },
        });

        await run(`install`);

        expect(await xfs.existsPromise(`${path}/workspace/node_modules/peer-deps-lvl1` as PortablePath)).toEqual(true);
        expect(await xfs.existsPromise(`${path}/workspace/node_modules/peer-deps-lvl2` as PortablePath)).toEqual(true);
      },
    ),
  );


  test(`should not hoist a single package past workspace hoist border`,
    // . -> workspace -> dep
    // should be hoisted to:
    // . -> workspace -> dep
    makeTemporaryEnv(
      {
        private: true,
        workspaces: [`workspace`],
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await writeJson(npath.toPortablePath(`${path}/workspace/package.json`), {
          name: `workspace`,
          version: `1.0.0`,
          dependencies: {
            dep: `file:./dep`,
          },
          installConfig: {
            hoistingLimits: `workspaces`,
          },
        });
        await writeJson(npath.toPortablePath(`${path}/workspace/dep/package.json`), {
          name: `dep`,
          version: `1.0.0`,
        });

        await run(`install`);

        expect(await xfs.existsPromise(`${path}/node_modules/dep` as PortablePath)).toEqual(false);
        expect(await xfs.existsPromise(`${path}/workspace/node_modules/dep` as PortablePath)).toEqual(true);
        // workspace symlink should NOT be hoisted to the top
        expect(await xfs.existsPromise(`${path}/node_modules/workspace` as PortablePath)).toEqual(false);
      },
    ),
  );

  test(`should respect self references settings`,
    makeTemporaryEnv(
      {
        workspaces: [`ws1`, `ws2`],
      },
      {
        nodeLinker: `node-modules`,
        nmSelfReferences: false,
      },
      async ({path, run}) => {
        await writeJson(npath.toPortablePath(`${path}/ws1/package.json`), {
          name: `ws1`,
          installConfig: {
            selfReferences: true,
          },
        });
        await writeJson(npath.toPortablePath(`${path}/ws2/package.json`), {
          name: `ws2`,
        });

        await run(`install`);

        expect(await xfs.existsPromise(`${path}/node_modules/ws1` as PortablePath)).toEqual(true);
        expect(await xfs.existsPromise(`${path}/node_modules/ws2` as PortablePath)).toEqual(false);
      },
    ),
  );

  test(`should not create self-reference symlinks for workspaces excluded from focus`,
    makeTemporaryEnv(
      {
        workspaces: [`ws1`, `ws2`],
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run}) => {
        await writeJson(npath.toPortablePath(`${path}/ws1/package.json`), {
          name: `ws1`,
        });
        await writeJson(npath.toPortablePath(`${path}/ws2/package.json`), {
          name: `ws2`,
        });

        await run(`workspaces`, `focus`, `ws2`);

        expect(await xfs.existsPromise(`${path}/node_modules/ws1` as PortablePath)).toEqual(false);
        expect(await xfs.existsPromise(`${path}/node_modules/ws2` as PortablePath)).toEqual(true);
      },
    ),
  );

  test(`should not create circular self-reference symlinks`,
    makeTemporaryEnv(
      {
        workspaces: [`ws`],
      },
      {
        nodeLinker: `node-modules`,
        nmHoistingLimits: `workspaces`,
      },
      async ({path, run}) => {
        await writeJson(npath.toPortablePath(`${path}/ws/package.json`), {
          name: `ws`,
        });

        await run(`install`);

        expect(await xfs.existsPromise(`${path}/ws/node_modules/ws` as PortablePath)).toEqual(false);
      },
    ),
  );

  test(`should create circular symlinks when inner workspace depends on outer workspace`,
    makeTemporaryEnv(
      {
        name: `foo`,
        workspaces: [`ws`],
      },
      {
        nodeLinker: `node-modules`,
        nmHoistingLimits: `workspaces`,
      },
      async ({path, run}) => {
        await writeJson(npath.toPortablePath(`${path}/ws/package.json`), {
          name: `ws`,
          dependencies: {
            foo: `workspace:*`,
          },
        });

        await run(`install`);

        expect(await xfs.existsPromise(`${path}/ws/node_modules/foo` as PortablePath)).toEqual(true);
      },
    ),
  );

  test(`should not hoist multiple packages past workspace hoist border`,
    // . -> workspace -> dep1 -> dep2
    // should be hoisted to:
    // . -> workspace -> dep1
    //                -> dep2
    makeTemporaryEnv(
      {
        private: true,
        workspaces: {
          packages: [`workspace`],
        },
      },
      {
        nodeLinker: `node-modules`,
        nmHoistingLimits: `workspaces`,
      },
      async ({path, run, source}) => {
        await writeJson(npath.toPortablePath(`${path}/workspace/package.json`), {
          name: `workspace`,
          version: `1.0.0`,
          dependencies: {
            dep1: `file:./dep1`,
            dep2: `file:./dep2`,
          },
        });
        await writeJson(npath.toPortablePath(`${path}/workspace/dep1/package.json`), {
          name: `dep1`,
          version: `1.0.0`,
        });
        await writeJson(npath.toPortablePath(`${path}/workspace/dep2/package.json`), {
          name: `dep2`,
          version: `1.0.0`,
        });

        await run(`install`);

        expect(await xfs.existsPromise(`${path}/node_modules/dep1` as PortablePath)).toEqual(false);
        expect(await xfs.existsPromise(`${path}/node_modules/dep2` as PortablePath)).toEqual(false);
        expect(await xfs.existsPromise(`${path}/workspace/node_modules/dep1` as PortablePath)).toEqual(true);
        expect(await xfs.existsPromise(`${path}/workspace/node_modules/dep2` as PortablePath)).toEqual(true);
        expect(await xfs.existsPromise(`${path}/node_modules/workspace` as PortablePath)).toEqual(false);
      },
    ),
  );

  test(`should support dependencies hoist border`,
    // . -> workspace -> dep1 -> dep2 -> dep3
    // should be hoised to:
    // . -> workspace -> dep1 -> dep2
    //                        -> dep3
    makeTemporaryEnv(
      {
        private: true,
        workspaces: {
          packages: [`workspace`],
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await writeJson(npath.toPortablePath(`${path}/workspace/package.json`), {
          name: `workspace`,
          version: `1.0.0`,
          dependencies: {
            dep1: `file:./dep1`,
          },
          installConfig: {
            hoistingLimits: `dependencies`,
          },
        });
        await writeJson(npath.toPortablePath(`${path}/workspace/dep1/package.json`), {
          name: `dep1`,
          version: `1.0.0`,
          dependencies: {
            dep2: `file:../dep2`,
          },
        });
        await writeJson(npath.toPortablePath(`${path}/workspace/dep2/package.json`), {
          name: `dep2`,
          version: `1.0.0`,
          dependencies: {
            dep3: `file:../dep3`,
          },
        });
        await writeJson(npath.toPortablePath(`${path}/workspace/dep3/package.json`), {
          name: `dep3`,
          version: `1.0.0`,
        });

        await run(`install`);

        expect(await xfs.existsPromise(`${path}/node_modules/dep1` as PortablePath)).toEqual(false);
        expect(await xfs.existsPromise(`${path}/node_modules/dep2` as PortablePath)).toEqual(false);
        expect(await xfs.existsPromise(`${path}/node_modules/dep3` as PortablePath)).toEqual(false);
        expect(await xfs.existsPromise(`${path}/workspace/node_modules/dep1` as PortablePath)).toEqual(true);
        expect(await xfs.existsPromise(`${path}/workspace/node_modules/dep1/node_modules/dep2` as PortablePath)).toEqual(true);
        expect(await xfs.existsPromise(`${path}/workspace/node_modules/dep1/node_modules/dep3` as PortablePath)).toEqual(true);
        expect(await xfs.existsPromise(`${path}/node_modules/workspace` as PortablePath)).toEqual(false);
      },
    ),
  );

  test(`should create symlink if workspace is a dependency AND it has hoist borders at the same time`,
    makeTemporaryEnv(
      {
        private: true,
        workspaces: [`workspace`],
        dependencies: {
          workspace: `workspace:*`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await writeJson(npath.toPortablePath(`${path}/workspace/package.json`), {
          name: `workspace`,
          version: `1.0.0`,
          dependencies: {
            dep: `file:./dep`,
          },
          installConfig: {
            hoistingLimits: `workspaces`,
          },
        });
        await writeJson(npath.toPortablePath(`${path}/workspace/dep/package.json`), {
          name: `dep`,
          version: `1.0.0`,
        });

        await run(`install`);

        expect(await xfs.existsPromise(`${path}/node_modules/dep` as PortablePath)).toEqual(false);
        expect(await xfs.existsPromise(`${path}/workspace/node_modules/dep` as PortablePath)).toEqual(true);
        // workspace symlink should be present at the top
        expect(await xfs.existsPromise(`${path}/node_modules/workspace` as PortablePath)).toEqual(true);
      },
    ),
  );

  test(`should warn about 'nohoist' usage and retain nohoist field in the manifest`,
    makeTemporaryEnv(
      {
        private: true,
        workspaces: {
          nohoist: [`foo/**`],
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        const stdout = (await run(`install`)).stdout;

        expect(stdout).toMatch(new RegExp(`'nohoist' is deprecated.*`));
        expect(await xfs.readJsonPromise(`${path}/package.json` as PortablePath)).toHaveProperty(`workspaces.nohoist`);
      },
    ),
  );

  test(`should inherit workspace peer dependencies from upper-level workspaces`,
    // . -> foo(workspace) -> bar(workspace) --> no-deps@1
    //                     -> no-deps@1
    //   -> no-deps@2
    // bar must not be hoisted to the top, otherwise it will use no-deps@2 instead of no-deps@1
    // please note that bar directory must be nested inside foo directory,
    // otherwise with hoisting turned off bar will pick up no-deps@2
    makeTemporaryEnv(
      {
        private: true,
        workspaces: [`foo`],
        dependencies: {
          'no-deps': `2.0.0`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run}) => {
        await writeJson(npath.toPortablePath(`${path}/foo/package.json`), {
          name: `foo`,
          workspaces: [`bar`],
          dependencies: {
            bar: `workspace:*`,
            'no-deps': `1.0.0`,
          },
        });
        await writeJson(npath.toPortablePath(`${path}/foo/bar/package.json`), {
          name: `bar`,
          peerDependencies: {
            'no-deps': `*`,
          },
        });

        await run(`install`);

        expect(await xfs.existsPromise(`${path}/node_modules/bar` as PortablePath)).toEqual(false);
        expect(await xfs.existsPromise(`${path}/foo/node_modules/bar` as PortablePath)).toEqual(true);
      },
    ),
  );

  test(`should install dependencies in scoped workspaces`,
    makeTemporaryEnv(
      {
        private: true,
        workspaces: [`foo`],
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await writeJson(npath.toPortablePath(`${path}/foo/package.json`), {
          name: `@scope/foo`,
          version: `1.0.0`,
          dependencies: {
            'no-deps': `1.0.0`,
          },
        });

        await run(`install`);

        expect(await xfs.existsPromise(`${path}/node_modules/@scope/foo` as PortablePath)).toEqual(true);
        expect(await xfs.existsPromise(`${path}/node_modules/no-deps` as PortablePath)).toEqual(true);
      },
    ),
  );

  test(`should survive interrupted install`,
    makeTemporaryEnv(
      {
        private: true,
        workspaces: [`foo`],
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await writeJson(npath.toPortablePath(`${path}/foo/package.json`), {
          name: `foo`,
          dependencies: {
            'has-bin-entries': `1.0.0`,
          },
        });

        await run(`install`);

        // Simulate interrupted install
        await xfs.removePromise(`${path}/node_modules/has-bin-entries` as PortablePath);

        await run(`add`, `has-bin-entries@2.0.0`);

        expect(await xfs.existsPromise(`${path}/node_modules/has-bin-entries/package.json` as PortablePath)).toEqual(true);
        expect(await xfs.existsPromise(`${path}/node_modules/has-bin-entries/index.js` as PortablePath)).toEqual(true);
        expect(await xfs.existsPromise(`${path}/foo/node_modules/has-bin-entries/package.json` as PortablePath)).toEqual(true);
      },
    ),
  );

  test(`should respect peerDependencies with defaults in workspaces`,
    makeTemporaryEnv(
      {
        private: true,
        workspaces: [`foo`],
        dependencies: {
          'has-bin-entries': `2.0.0`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await writeJson(npath.toPortablePath(`${path}/foo/package.json`), {
          name: `foo`,
          peerDependencies: {
            'has-bin-entries': `*`,
          },
          devDependencies: {
            'has-bin-entries': `1.0.0`,
          },
        });

        await run(`install`);

        await expect(source(`require('foo/node_modules/has-bin-entries')`)).resolves.toMatchObject({
          version: `1.0.0`,
        });
      },
    ),
  );

  test(`should find binaries for virtual aliases merged across workspace locations`,
    makeTemporaryEnv(
      {
        private: true,
        workspaces: [`packages/*`],
      },
      {
        nodeLinker: `node-modules`,
        nmHoistingLimits: `workspaces`,
      },
      async ({path, run}) => {
        await writeJson(ppath.join(path, `wrapper/package.json`), {
          name: `wrapper`,
          version: `1.0.0`,
          dependencies: {[`has-bin-peer-deps`]: `1.0.0`},
        });
        await writeJson(ppath.join(path, `packages/lib/package.json`), {
          name: `lib`,
          dependencies: {wrapper: `file:../../wrapper`},
        });
        await writeJson(ppath.join(path, `packages/webapp/package.json`), {
          name: `webapp`,
          dependencies: {[`has-bin-peer-deps`]: `1.0.0`, wrapper: `file:../../wrapper`, [`no-deps`]: `1.0.0`},
        });

        await run(`install`);

        await expect(run(`workspace`, `webapp`, `run`, `has-bin-peer-deps`)).resolves.toMatchObject({stdout: `tool\n`});
        await expect(run(`workspace`, `webapp`, `bin`, `has-bin-peer-deps`)).resolves.toMatchObject({
          stdout: `${npath.fromPortablePath(ppath.join(path, `packages/webapp/node_modules/has-bin-peer-deps/bin.js`))}\n`,
        });
      },
    ),
  );

  test(`should allow running binaries unrelated to incompatible package`,
    makeTemporaryEnv(
      {
        private: true,
        dependencies: {
          dep: `file:./dep`,
          dep2: `file:./dep2`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run}) => {
        await writeJson(ppath.resolve(path, `dep/package.json`), {
          name: `dep`,
          version: `1.0.0`,
          os: [`!${process.platform}`],
          bin: `./noop.js`,
        });
        await xfs.writeFilePromise(ppath.resolve(path, `dep/noop.js`), ``);

        await writeJson(ppath.resolve(path, `dep2/package.json`), {
          name: `dep2`,
          version: `1.0.0`,
          bin: `./echo.js`,
        });
        await xfs.writeFilePromise(ppath.resolve(path, `dep2/echo.js`), `console.log('echo')`);

        await run(`install`);

        await expect(run(`dep2`)).resolves.toMatchObject({stdout: `echo\n`});
      },
    ),
  );

  test(`should install dependencies from portals without modifying portal directory`,
    makeTemporaryEnv({},
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await xfs.mktempPromise(async portalTarget => {
          await xfs.writeJsonPromise(`${portalTarget}/package.json` as PortablePath, {
            name: `portal`,
            bin: `./index.js`,
            dependencies: {
              [`no-deps`]: `1.0.0`,
            },
          });
          await xfs.writeFilePromise(`${portalTarget}/index.js` as PortablePath, ``);
          const binScriptMode = (await xfs.lstatPromise(`${portalTarget}/index.js` as PortablePath)).mode;

          await xfs.writeJsonPromise(`${path}/package.json` as PortablePath, {
            dependencies: {
              [`portal`]: `portal:${portalTarget}`,
            },
          });

          const {stdout} = await run(`install`);

          await expect(xfs.readJsonPromise(`${path}/node_modules/portal/package.json` as PortablePath)).resolves.toMatchObject({
            name: `portal`,
          });
          await expect(source(`require('no-deps')`)).resolves.toMatchObject({
            version: `1.0.0`,
          });
          expect(stdout).toMatch(new RegExp(`--preserve-symlinks`));
          expect(await xfs.existsPromise(`${portalTarget}/node_modules` as PortablePath)).toBeFalsy();
          expect((await xfs.lstatPromise(`${portalTarget}/index.js` as PortablePath)).mode).toEqual(binScriptMode);
        });
      }),
  );

  test(`should still hoist direct dependencies from portal target to parent with nmHoistingLimits: dependencies`,
    makeTemporaryEnv({},
      {
        nodeLinker: `node-modules`,
        nmHoistingLimits: `dependencies`,
      },
      async ({path, run, source}) => {
        await xfs.mktempPromise(async portalTarget => {
          await xfs.writeJsonPromise(`${portalTarget}/package.json` as PortablePath, {
            name: `portal`,
            dependencies: {
              [`one-fixed-dep`]: `1.0.0`,
            },
          });
          await xfs.writeJsonPromise(`${path}/package.json` as PortablePath, {
            dependencies: {
              [`portal`]: `portal:${portalTarget}`,
            },
          });

          const {stdout} = await run(`install`);

          await expect(source(`require('one-fixed-dep')`)).resolves.toMatchObject({
            version: `1.0.0`,
          });
          expect(stdout).toMatch(new RegExp(`--preserve-symlinks`));
          expect(await xfs.existsPromise(`${portalTarget}/node_modules` as PortablePath)).toBeFalsy();
          expect(await xfs.existsPromise(`${path}/node_modules/no-deps` as PortablePath)).toBeFalsy();
        });
      }),
  );

  test(`should error out on external portal requiring a dependency that conflicts with parent package`,
    makeTemporaryEnv({},
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run}) => {
        await xfs.mktempPromise(async portalTarget => {
          await xfs.writeJsonPromise(`${portalTarget}/package.json` as PortablePath, {
            name: `portal`,
            dependencies: {
              'no-deps': `2.0.0`,
            },
            peerDependencies: {
              'no-deps-bins': `1.0.0`,
            },
          });

          await xfs.writeJsonPromise(`${path}/package.json` as PortablePath, {
            dependencies: {
              portal: `portal:${portalTarget}`,
              'no-deps': `1.0.0`,
              'no-deps-bins': `1.0.0`,
            },
          });

          let stdout;
          try {
            await run(`install`);
          } catch (e) {
            stdout = e.stdout;
          }

          expect(stdout).toMatch(new RegExp(`dependency no-deps@npm:2.0.0 conflicts with parent dependency no-deps@npm:1.0.0`));
        });
      }),
  );

  test(`should error out if two same-parent portals have conflict between their direct dependencies`,
    makeTemporaryEnv({},
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run}) => {
        await xfs.mktempPromise(async portalTarget1 => {
          await xfs.mktempPromise(async portalTarget2 => {
            await xfs.writeJsonPromise(`${portalTarget1}/package.json` as PortablePath, {
              name: `portal1`,
              dependencies: {
                'no-deps': `2.0.0`,
              },
            });
            await xfs.writeJsonPromise(`${portalTarget2}/package.json` as PortablePath, {
              name: `portal2`,
              dependencies: {
                'no-deps': `1.0.0`,
              },
            });

            await xfs.writeJsonPromise(`${path}/package.json` as PortablePath, {
              dependencies: {
                portal1: `portal:${portalTarget1}`,
                portal2: `portal:${portalTarget2}`,
              },
            });

            let stdout;
            try {
              await run(`install`);
            } catch (e) {
              stdout = e.stdout;
            }

            expect(stdout).toMatch(new RegExp(`dependency no-deps@npm:1.0.0 conflicts with dependency no-deps@npm:2.0.0 from sibling portal portal1`));
          });
        });
      }),
  );

  test(`should not error out if one of two same-parent portals has unresolved peer dependency, while the other has resolved dependency with the same name`,
    makeTemporaryEnv({},
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run}) => {
        await xfs.mktempPromise(async portalTarget1 => {
          await xfs.mktempPromise(async portalTarget2 => {
            await xfs.writeJsonPromise(`${portalTarget1}/package.json` as PortablePath, {
              name: `portal1`,
              peerDependencies: {
                'no-deps': `2.0.0`,
              },
            });
            await xfs.writeJsonPromise(`${portalTarget2}/package.json` as PortablePath, {
              name: `portal2`,
              dependencies: {
                'no-deps': `1.0.0`,
              },
            });

            await xfs.writeJsonPromise(`${path}/package.json` as PortablePath, {
              dependencies: {
                portal1: `portal:${portalTarget1}`,
                portal2: `portal:${portalTarget2}`,
              },
            });

            await expect(run(`install`)).resolves.not.toThrow();
          });
        });
      }),
  );

  test(
    `should not warn when depending on workspaces with postinstall`,
    makeTemporaryEnv(
      {
        workspaces: [`dep`],
        dependencies: {
          dep: `workspace:*`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run}) => {
        await writeJson(`${path}/dep/package.json`, {
          name: `dep`,
          scripts: {
            postinstall: `echo 'dep'`,
          },
        });

        const {stdout} = await run(`install`);

        expect(stdout).not.toContain(`YN0006`);
      }),
  );

  test(`should not error out on internal portal requiring a dependency that conflicts with parent package`,
    makeTemporaryEnv({
      dependencies: {
        portal: `portal:./portal`,
        'no-deps': `1.0.0`,
      },
    },
    {
      nodeLinker: `node-modules`,
    },
    async ({path, run}) => {
      await writeJson(`${path}/portal/package.json` as PortablePath, {
        name: `portal`,
        dependencies: {
          [`no-deps`]: `2.0.0`,
        },
      });

      await expect(run(`install`)).resolves.not.toThrow();
    }),
  );

  test(`should give a priority to direct portal dependencies over indirect regular dependencies`,
    makeTemporaryEnv({},
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run}) => {
        await xfs.mktempPromise(async portalTarget => {
          await xfs.writeJsonPromise(`${portalTarget}/package.json` as PortablePath, {
            name: `portal`,
            dependencies: {
              'no-deps': `2.0.0`,
            },
          });

          await xfs.writeJsonPromise(`${path}/package.json` as PortablePath, {
            dependencies: {
              portal: `portal:${portalTarget}`,
              'one-fixed-dep': `1.0.0`,
              'one-range-dep': `1.0.0`,
            },
          });

          await expect(run(`install`)).resolves.not.toThrow();
        });
      }),
  );

  test(
    `should not hoist dependencies in nested workspaces when using nmHoistingLimits`,
    makeTemporaryEnv(
      {
        workspaces: [`workspace-a`],
        dependencies: {
          [`no-deps`]: `*`,
        },
      },
      {
        nodeLinker: `node-modules`,
        nmHoistingLimits: `workspaces`,
      },
      async ({path, run}) => {
        await writeJson(`${path}/workspace-a/package.json`, {
          workspaces: [`workspace-b`],
          dependencies: {
            [`no-deps`]: `*`,
          },
        });

        await writeJson(`${path}/workspace-a/workspace-b/package.json`, {
          dependencies: {
            [`no-deps`]: `*`,
          },
        });

        await run(`install`);

        await expect(xfs.existsPromise(`${path}/node_modules/no-deps` as PortablePath)).resolves.toEqual(true);
        await expect(xfs.existsPromise(`${path}/workspace-a/node_modules/no-deps` as PortablePath)).resolves.toEqual(true);
        await expect(xfs.existsPromise(`${path}/workspace-a/workspace-b/node_modules/no-deps` as PortablePath)).resolves.toEqual(true);
      },
    ),
  );

  test(
    `should prefer bin executables from the calling workspace`,
    makeTemporaryEnv(
      {
        workspaces: [`workspace-a`, `workspace-b`, `workspace-c`],
        dependencies: {
          [`node-modules-path`]: `2.0.0`,
        },
        scripts: {
          w: `yarn get-node-modules-path`,
          wa: `yarn ./workspace-a get-node-modules-path`,
          wb: `yarn ./workspace-b get-node-modules-path`,
        },
      },
      {
        nodeLinker: `node-modules`,
        nmHoistingLimits: `workspaces`,
      },
      async ({path, run}) => {
        await writeJson(`${path}/workspace-a/package.json`, {
          name: `workspace-a`,
          dependencies: {
            [`node-modules-path`]: `2.0.0`,
          },
        });

        await writeJson(`${path}/workspace-b/package.json`, {
          name: `workspace-b`,
          dependencies: {
            [`node-modules-path`]: `2.0.0`,
          },
        });

        await run(`install`);

        await expect(xfs.existsPromise(`${path}/node_modules/node-modules-path` as PortablePath)).resolves.toEqual(true);
        await expect(xfs.existsPromise(`${path}/workspace-a/node_modules/node-modules-path` as PortablePath)).resolves.toEqual(true);
        await expect(xfs.existsPromise(`${path}/workspace-b/node_modules/node-modules-path` as PortablePath)).resolves.toEqual(true);

        const rootBinLocation = (await run(`run`, `w`)).stdout.trim();
        expect(rootBinLocation).not.toContain(`workspace-a`);
        expect(rootBinLocation).not.toContain(`workspace-b`);
        expect((await run(`run`, `wb`)).stdout.trim()).toContain(`workspace-b`);
        expect((await run(`run`, `wa`)).stdout.trim()).toContain(`workspace-a`);
      },
    ),
  );

  test(`should honor transparently nmMode: hardlinks during subsequent installs`,
    makeTemporaryEnv(
      {
        workspaces: [`ws1`, `ws2`, `ws3`],
        dependencies: {
          [`no-deps`]: `1.0.0`,
        },
      },
      async ({path, run}) => {
        await writeJson(`${path}/ws1/package.json`, {
          dependencies: {
            [`no-deps`]: `1.0.0`,
          },
        });

        await writeJson(`${path}/ws2/package.json`, {
          dependencies: {
            [`no-deps`]: `2.0.0`,
          },
        });

        await writeJson(`${path}/ws3/package.json`, {
          dependencies: {
            [`no-deps`]: `2.0.0`,
          },
        });

        await writeFile(`${path}/.yarnrc.yml`, `nodeLinker: node-modules\nnmMode: hardlinks-local\n`);
        await run(`install`);

        expect(await xfs.statPromise(`${path}/ws3/node_modules/no-deps/package.json` as PortablePath)).toMatchObject({nlink: 2});

        await writeFile(`${path}/.yarnrc.yml`, `nodeLinker: node-modules\nnmMode: classic\n`);
        await run(`install`);

        expect(await xfs.statPromise(`${path}/ws3/node_modules/no-deps/package.json` as PortablePath)).toMatchObject({nlink: 1});

        await writeFile(`${path}/.yarnrc.yml`, `nodeLinker: node-modules\nnmMode: hardlinks-local\n`);
        await run(`install`);

        expect(await xfs.statPromise(`${path}/ws3/node_modules/no-deps/package.json` as PortablePath)).toMatchObject({nlink: 2});
      },
    ),
  );

  test(`should wire via hardlinks files having the same content when in nmMode: hardlinks-global`,
    makeTemporaryEnv(
      {
        dependencies: {
          dep1: `file:./dep1`,
          dep2: `file:./dep2`,
        },
      },
      {
        nodeLinker: `node-modules`,
        nmMode: `hardlinks-global`,
      },
      async ({path, run}) => {
        await writeJson(ppath.resolve(path, `dep1/package.json`), {
          name: `dep1`,
          version: `1.0.0`,
        });

        const content = `The same content`;
        await xfs.writeFilePromise(ppath.resolve(path, `dep1/index.js`), content);

        await writeJson(ppath.resolve(path, `dep2/package.json`), {
          name: `dep2`,
          version: `1.0.0`,
        });
        await xfs.writeFilePromise(ppath.resolve(path, `dep2/index.js`), content);

        await run(`install`);

        const stats1 = await xfs.statPromise(`${path}/node_modules/dep1/index.js` as PortablePath);
        const stats2 = await xfs.statPromise(`${path}/node_modules/dep2/index.js` as PortablePath);

        expect(stats1.ino).toEqual(stats2.ino);
      },
    ),
  );

  test(`should recover from changes to the store on next install in nmMode: hardlinks-global`,
    makeTemporaryEnv(
      {
        dependencies: {
          dep: `file:./dep`,
        },
      },
      {
        nodeLinker: `node-modules`,
        nmMode: `hardlinks-global`,
      },
      async ({path, run}) => {
        await writeJson(ppath.resolve(path, `dep/package.json`), {
          name: `dep`,
          version: `1.0.0`,
        });

        const originalContent = `The same content`;
        await xfs.writeFilePromise(ppath.resolve(path, `dep/index.js`), originalContent);

        await run(`install`);

        const modifiedContent = `The modified content`;
        const depNmPath = ppath.resolve(path, `node_modules/dep/index.js`);
        await xfs.writeFilePromise(depNmPath, modifiedContent);

        await xfs.removePromise(ppath.resolve(path, `node_modules`));

        await run(`install`);

        const depContent = await xfs.readFilePromise(depNmPath, `utf8`);
        expect(depContent).toEqual(originalContent);
      },
    ),
  );

  test(`should install every file when concurrent installs create the store at the same time in nmMode: hardlinks-global`,
    makeTemporaryEnv(
      {
        dependencies: {
          dep: `file:./dep`,
        },
      },
      {
        nodeLinker: `node-modules`,
        nmMode: `hardlinks-global`,
      },
      async ({path, run}) => {
        await xfs.mktempPromise(async path2 => {
          // A different package name keeps the two installs from racing on the same
          // cache archive, while the identical content still shares a store entry
          await writeJson(ppath.join(path2, Filename.manifest), {
            dependencies: {
              dep2: `file:./dep2`,
            },
          });
          await xfs.writeFilePromise(ppath.join(path2, Filename.rc), `nodeLinker: node-modules\nnmMode: hardlinks-global\n`);

          const content = `The same content`;
          for (const [projectPath, name] of [[path, `dep`], [path2, `dep2`]] as Array<[PortablePath, string]>) {
            await writeJson(ppath.resolve(projectPath, `${name}/package.json` as PortablePath), {
              name,
              version: `1.0.0`,
            });
            await xfs.writeFilePromise(ppath.resolve(projectPath, `${name}/index.js` as PortablePath), content);
          }

          await Promise.all([
            run(`install`, {cwd: path}),
            run(`install`, {cwd: path2}),
          ]);

          expect(await xfs.readFilePromise(ppath.resolve(path, `node_modules/dep/index.js` as PortablePath), `utf8`)).toEqual(content);
          expect(await xfs.readFilePromise(ppath.resolve(path2, `node_modules/dep2/index.js` as PortablePath), `utf8`)).toEqual(content);
        });
      },
    ),
  );

  test(`should succeed when concurrent installs write the same store index in nmMode: hardlinks-global`,
    makeTemporaryEnv(
      {},
      {
        nodeLinker: `node-modules`,
        nmMode: `hardlinks-global`,
        // Each project has its own cache, because concurrent installs that write the
        // same archive to a shared cache fail on Windows before they reach the store
        enableGlobalCache: false,
        enableMirror: false,
      },
      async ({path, run}) => {
        const PROJECT_COUNT = 4;
        const DEPENDENCY_COUNT = 100;

        const dependencies: Record<string, string> = {};
        for (let i = 0; i < DEPENDENCY_COUNT; i++)
          dependencies[`dep${i}`] = `file:./dep${i}`;

        // Identical packages give the same checksum in every project, so all the
        // installs below write the same store index for each of them
        const projectPaths = [path];
        for (let i = 1; i < PROJECT_COUNT; i++)
          projectPaths.push(await xfs.mktempPromise());

        for (const projectPath of projectPaths) {
          await writeJson(ppath.join(projectPath, Filename.manifest), {dependencies});
          await xfs.writeFilePromise(ppath.join(projectPath, Filename.rc), `nodeLinker: node-modules\nnmMode: hardlinks-global\nenableGlobalCache: false\nenableMirror: false\n`);

          for (let i = 0; i < DEPENDENCY_COUNT; i++) {
            await writeJson(ppath.join(projectPath, `dep${i}/package.json` as PortablePath), {
              name: `dep${i}`,
              version: `1.0.0`,
            });
            await xfs.writeFilePromise(ppath.join(projectPath, `dep${i}/index.js` as PortablePath), `module.exports = ${i};\n`);
          }
        }

        await Promise.all(projectPaths.map(projectPath => run(`install`, {cwd: projectPath})));

        for (const projectPath of projectPaths) {
          for (let i = 0; i < DEPENDENCY_COUNT; i++) {
            expect(await xfs.readFilePromise(ppath.join(projectPath, `node_modules/dep${i}/index.js` as PortablePath), `utf8`)).toEqual(`module.exports = ${i};\n`);
          }
        }

        const storeEntries = await xfs.readdirPromise(ppath.join(path, `.yarn/global/store/v1` as PortablePath));
        expect(storeEntries.filter(entry => entry.endsWith(`.tmp`))).toEqual([]);
      },
    ),
  );

  test(`should recover from changes to the store on next install in nmMode: hardlinks-global, when system clock is changed by the user`,
    makeTemporaryEnv(
      {
        dependencies: {
          dep: `file:./dep`,
        },
      },
      {
        nodeLinker: `node-modules`,
        nmMode: `hardlinks-global`,
      },
      async ({path, run}) => {
        await writeJson(ppath.resolve(path, `dep/package.json`), {
          name: `dep`,
          version: `1.0.0`,
        });

        const originalContent = `The same content`;
        await xfs.writeFilePromise(ppath.resolve(path, `dep/index.js`), originalContent);

        await run(`install`);

        const modifiedContent = `The modified content`;
        const depNmPath = ppath.resolve(path, `node_modules/dep/index.js`);
        await xfs.writeFilePromise(depNmPath, modifiedContent);
        const timeInThePast = new Date(new Date().getTime() - 10000);
        await xfs.utimesPromise(depNmPath, timeInThePast, timeInThePast);

        await xfs.removePromise(ppath.resolve(path, `node_modules`));

        await run(`install`);

        const depContent = await xfs.readFilePromise(depNmPath, `utf8`);
        expect(depContent).toEqual(originalContent);
      },
    ),
  );

  testIf(() => process.platform === `win32`,
    `should install every file when the store file reaches the hard link limit in nmMode: hardlinks-global`,
    makeTemporaryEnv(
      {
        dependencies: {
          dep: `file:./dep`,
        },
      },
      {
        nodeLinker: `node-modules`,
        nmMode: `hardlinks-global`,
      },
      async ({path, run}) => {
        // NTFS allows at most 1023 hard links per file, and every file below
        // shares a single store entry
        await writeIdenticalFilesPackage(ppath.resolve(path, `dep` as PortablePath), `dep`, 1100);

        await run(`install`);

        await expectIdenticalFiles(ppath.resolve(path, `node_modules/dep` as PortablePath), 1100);
      },
    ),
  );

  testIf(() => process.platform === `win32`,
    `should install every file when cloning duplicate package locations reaches the hard link limit in nmMode: hardlinks-global`,
    makeTemporaryEnv(
      {
        workspaces: [`ws1`, `ws2`, `ws3`, `ws4`],
        resolutions: {
          dep: `file:./dep`,
        },
      },
      {
        nodeLinker: `node-modules`,
        nmMode: `hardlinks-global`,
        nmHoistingLimits: `workspaces`,
      },
      async ({path, run}) => {
        // Each workspace gets its own copy of dep, and the copies after the
        // first one are hard linked from it
        await writeIdenticalFilesPackage(ppath.resolve(path, `dep` as PortablePath), `dep`, 300);
        for (const ws of [`ws1`, `ws2`, `ws3`, `ws4`]) {
          await writeJson(ppath.resolve(path, `${ws}/package.json` as PortablePath), {
            name: ws,
            dependencies: {
              dep: `*`,
            },
          });
        }

        await run(`install`);

        for (const ws of [`ws1`, `ws2`, `ws3`, `ws4`]) {
          await expectIdenticalFiles(ppath.resolve(path, `${ws}/node_modules/dep` as PortablePath), 300);
        }
      },
    ),
  );

  testIf(() => process.platform === `win32`,
    `should install every file when concurrent installs sharing the store reach the hard link limit in nmMode: hardlinks-global`,
    makeTemporaryEnv(
      {
        dependencies: {
          dep: `file:./dep`,
        },
      },
      {
        nodeLinker: `node-modules`,
        nmMode: `hardlinks-global`,
      },
      async ({path, run}) => {
        await xfs.mktempPromise(async path2 => {
          // A different package name keeps the two installs from racing on the same
          // cache archive, while the identical content still shares store entries
          await writeJson(ppath.join(path2, Filename.manifest), {
            dependencies: {
              dep2: `file:./dep2`,
            },
          });
          await xfs.writeFilePromise(ppath.join(path2, Filename.rc), `nodeLinker: node-modules\nnmMode: hardlinks-global\n`);

          await writeIdenticalFilesPackage(ppath.resolve(path, `dep` as PortablePath), `dep`, 600);
          await writeIdenticalFilesPackage(ppath.resolve(path2, `dep2` as PortablePath), `dep2`, 600);

          // Create the store up front, so that the concurrent installs below only
          // race on linking its entries
          await run(`install`, {cwd: path});
          await xfs.removePromise(ppath.resolve(path, `node_modules` as PortablePath));

          await Promise.all([
            run(`install`, {cwd: path}),
            run(`install`, {cwd: path2}),
          ]);

          await expectIdenticalFiles(ppath.resolve(path, `node_modules/dep` as PortablePath), 600);
          await expectIdenticalFiles(ppath.resolve(path2, `node_modules/dep2` as PortablePath), 600);
        });
      },
    ),
  );

  test(`should give priority to direct workspace dependencies over indirect regular dependencies`,
    // Despite 'one-fixed-dep' and 'has-bin-entries' depend on 'no-deps:1.0.0',
    // the 'no-deps:2.0.0' should be hoisted to the top-level
    makeTemporaryEnv(
      {
        workspaces: [`ws1`, `ws2`],
        dependencies: {
          [`one-fixed-dep`]: `1.0.0`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await writeJson(`${path}/ws1/package.json`, {
          dependencies: {
            [`no-deps`]: `2.0.0`,
          },
        });
        await writeJson(`${path}/ws2/package.json`, {
          dependencies: {
            [`has-bin-entries`]: `1.0.0`,
          },
        });

        await run(`install`);

        await expect(source(`require('no-deps')`)).resolves.toMatchObject({
          version: `2.0.0`,
        });
      },
    ),
  );

  test(
    `should fallback to dependencies if the parent doesn't provide the peer dependency`,
    makeTemporaryEnv(
      {},
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run}) => {
        const appPath = ppath.join(path, `lib-1`);
        const libPath = ppath.join(path, `lib-2`);

        await xfs.mkdirPromise(libPath);
        await xfs.writeJsonPromise(ppath.join(libPath, Filename.manifest), {
          dependencies: {
            [`no-deps`]: `*`,
          },
          peerDependencies: {
            [`no-deps`]: `*`,
          },
        });

        await xfs.mkdirPromise(appPath);
        await xfs.writeJsonPromise(ppath.join(appPath, Filename.manifest), {
          dependencies: {
            [`lib`]: `portal:${libPath}`,
          },
          peerDependencies: {
            [`no-deps`]: `*`,
          },
        });

        await xfs.writeJsonPromise(ppath.join(path, Filename.manifest), {
          dependencies: {
            [`app`]: `portal:${appPath}`,
          },
        });

        await run(`install`);

        await expect(xfs.existsPromise(ppath.join(path, `node_modules/no-deps`))).resolves.toEqual(true);
      },
    ),
  );

  it(`should not create self-referencing symlinks for anonymous workspaces`,
    makeTemporaryEnv(
      {
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run}) => {
        await run(`install`);

        const entries = await xfs.readdirPromise(ppath.join(path, `node_modules`), {withFileTypes: true});
        let symlinkCount = 0;
        for (const entry of entries) {
          if (entry.isSymbolicLink()) {
            symlinkCount++;
          }
        }

        expect(symlinkCount).toBe(0);
      },
    ),
  );

  it(`should properly hoist nested workspaces`,
    makeTemporaryEnv(
      {
        workspaces: [`ws`, `ws/nested1`, `ws/nested1/nested2`],
        dependencies: {
          ws: `workspace:*`,
          nested1: `workspace:*`,
          nested2: `workspace:*`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await xfs.mkdirpPromise(ppath.join(path, `ws/nested1/nested2`));

        await xfs.writeJsonPromise(ppath.join(path, `ws/${Filename.manifest}`), {
          name: `ws`,
          dependencies: {
            [`no-deps`]: `1.0.0`,
          },
        });

        await xfs.writeJsonPromise(ppath.join(path, `ws/nested1/${Filename.manifest}`), {
          name: `nested1`,
          dependencies: {
            [`no-deps`]: `2.0.0`,
          },
        });

        await xfs.writeJsonPromise(ppath.join(path, `ws/nested1/nested2/${Filename.manifest}`), {
          name: `nested2`,
          dependencies: {
            [`no-deps`]: `2.0.0`,
          },
        });

        await run(`install`);

        await expect(source(`require('no-deps')`)).resolves.toMatchObject({
          version: `1.0.0`,
        });
        await expect(source(`require('module').createRequire(require.resolve('nested1/package.json') + '/..')('no-deps')`)).resolves.toMatchObject({
          version: `2.0.0`,
        });
      },
    ),
  );

  it(`should handle the edge case when node_modules is a file`, () => {
    makeTemporaryEnv(
      {
        private: true,
        dependencies: {
          'no-deps': `1.0.0`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await xfs.writeFilePromise(ppath.resolve(path, `node_modules`), ``);

        await run(`install`);

        await expect(source(`require('no-deps')`)).resolves.toEqual({
          name: `no-deps`,
          version: `1.0.0`,
        });
      },
    );
  });

  it(`should tolerate if node_modules is a symlink to other directory`, () => {
    makeTemporaryEnv(
      {
        private: true,
        dependencies: {
          'no-deps': `1.0.0`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run}) => {
        const nmDir = ppath.resolve(path, `node_modules`);
        const trueInstallDir = ppath.resolve(path, `target`);
        await xfs.mkdirPromise(trueInstallDir);
        await xfs.symlinkPromise(trueInstallDir, nmDir);

        await run(`install`);

        expect((await xfs.lstatPromise(nmDir)).isSymbolicLink()).toBeTruthy();
        expect(await xfs.existsSync(ppath.join(trueInstallDir, `no-deps`))).toBeTruthy();
      },
    );
  });

  it(`should install project when portal is pointing to a workspace`,
    makeTemporaryEnv(
      {
        workspaces: [`ws1`, `ws2`],
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await xfs.mkdirpPromise(ppath.join(path, `ws1`));
        await xfs.writeJsonPromise(ppath.join(path, `ws1/${Filename.manifest}`), {
          name: `ws1`,
          devDependencies: {
            [`no-deps`]: `1.0.0`,
          },
        });
        await xfs.mkdirpPromise(ppath.join(path, `ws2`));
        await xfs.writeJsonPromise(ppath.join(path, `ws2/${Filename.manifest}`), {
          name: `ws2`,
          devDependencies: {
            [`ws1`]: `portal:../ws1`,
          },
        });

        await run(`install`);

        await expect(source(`require('no-deps')`)).resolves.toMatchObject({
          version: `1.0.0`,
        });
      },
    ),
  );

  it(`should install project when portal is used from the child workspace and have conflicts with root workspace dependencies`,
    // portal dependencies should be hoisted first and only after that portal hoisting should happen, not vice versa
    // as a result the install in this case should finish successfully
    makeTemporaryEnv(
      {
        workspaces: [`ws`],
        dependencies: {
          'no-deps': `1.0.0`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run}) => {
        await xfs.mktempPromise(async portalTarget => {
          await xfs.mkdirpPromise(ppath.join(path, `ws`));
          await xfs.writeJsonPromise(`${path}/ws/package.json` as PortablePath, {
            dependencies: {
              portal: `portal:${portalTarget}`,
            },
          });

          await xfs.writeJsonPromise(`${portalTarget}/package.json` as PortablePath, {
            name: `portal`,
            dependencies: {
              'no-deps': `2.0.0`,
            },
          });

          await expect(run(`install`)).resolves.not.toThrow();
        });
      }),
  );

  it(`should reinstall and rebuild dependencies deleted by the user on the next install`,
    makeTemporaryEnv(
      {
        dependencies: {
          [`no-deps-scripted`]: `1.0.0`,
          [`one-dep-scripted`]: `1.0.0`,
        },
      },
      {
        enableScripts: true,
        nodeLinker: `node-modules`,
      },
      async ({path, run, source}) => {
        await run(`install`);
        await xfs.removePromise(`${path}/node_modules/one-dep-scripted` as PortablePath);

        const {stdout} = await run(`install`);

        // Yarn must reinstall and rebuild only the removed package
        expect(stdout).not.toMatch(new RegExp(`no-deps-scripted@npm:1.0.0 must be built`));
        expect(stdout).toMatch(new RegExp(`one-dep-scripted@npm:1.0.0 must be built`));

        await expect(source(`require('one-dep-scripted')`)).resolves.toMatchObject({
          name: `one-dep-scripted`,
          version: `1.0.0`,
        });
      },
    ),
  );

  it(`should set correct permissions on binaries in installed packages`,
    makeTemporaryEnv(
      {
        dependencies: {
          [`has-bin-entries`]: `1.0.0`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run}) => {
        await run(`install`);
        const {mode} = await xfs.lstatPromise(npath.toPortablePath(`${path}/node_modules/has-bin-entries/bin.js`));
        const permissions = (mode & 0o777).toString(8);
        expect(permissions).toBe(process.platform === `win32` ? `666` : `755`);
      },
    ),
  );

  it(`should set correct permissions on binaries in packages that were upgraded`,
    makeTemporaryEnv(
      {
        dependencies: {
          [`has-bin-entries`]: `1.0.0`,
          [`scoped/has-bin-entry`]: `1.0.0`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run}) => {
        await run(`install`);
        await xfs.writeJsonPromise(`${path}/package.json` as PortablePath, {
          dependencies: {
            'has-bin-entries': `2.0.0`,
            '@scoped/has-bin-entry': `2.0.0`,
          },
        });
        await run(`install`);

        const binaries = [
          `has-bin-entries/bin.js`,
          `@scoped/has-bin-entry/bin.js`,
        ];

        for (const binary of binaries) {
          const {mode} = await xfs.lstatPromise(npath.toPortablePath(`${path}/node_modules/${binary}`));
          const permissions = (mode & 0o777).toString(8);
          expect(permissions).toBe(process.platform === `win32` ? `666` : `755`);
        }
      },
    ),
  );

  it(`should reinstall and set correct permissions on next install when packages have been deleted by the user`,
    makeTemporaryEnv(
      {
        dependencies: {
          [`has-bin-entries`]: `1.0.0`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run}) => {
        await run(`install`);
        await xfs.removePromise(`${path}/node_modules/has-bin-entries` as PortablePath);
        await run(`install`);
        const {mode} = await xfs.lstatPromise(npath.toPortablePath(`${path}/node_modules/has-bin-entries/bin.js`));
        const permissions = (mode & 0o777).toString(8);
        expect(permissions).toBe(process.platform === `win32` ? `666` : `755`);
      },
    ),
  );

  it(`should only reinstall scoped dependencies deleted by the user on the next install`,
    makeTemporaryEnv(
      {
        dependencies: {
          [`@types/no-deps`]: `1.0.0`,
          [`@types/is-number`]: `1.0.0`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run}) => {
        await run(`install`);

        await xfs.removePromise(`${path}/node_modules/@types/is-number` as PortablePath);
        const inode = (await xfs.statPromise(`${path}/node_modules/@types/no-deps/package.json` as PortablePath)).ino;

        await run(`install`);
        const nextInode = (await xfs.statPromise(`${path}/node_modules/@types/no-deps/package.json` as PortablePath)).ino;

        await expect(xfs.existsPromise(`${path}/node_modules/@types/is-number` as PortablePath));
        expect(nextInode).toEqual(inode);
      },
    ),
  );

  it(`should support portals to external workspaces`,
    makeTemporaryEnv(
      {
        workspaces: [`ws`],
        dependencies: {
          'no-deps': `1.0.0`,
        },
      },
      {
        nodeLinker: `node-modules`,
      },
      async ({path, run}) => {
        await xfs.mktempPromise(async portalTarget => {
          await xfs.writeJsonPromise(`${path}/package.json` as PortablePath, {
            dependencies: {
              ws1: `^1.0.0`,
              ws2: `^1.0.0`,
            },
            resolutions: {
              ws1: `portal:${portalTarget}/ws1`,
              ws2: `portal:${portalTarget}/ws2`,
            },
          });

          await xfs.writeJsonPromise(`${portalTarget}/package.json` as PortablePath, {
            name: `portal`,
            workspaces: [`ws1`, `ws2`],
          });

          await xfs.mkdirpPromise(ppath.join(portalTarget, `ws1`));
          await xfs.writeJsonPromise(`${portalTarget}/ws1/package.json` as PortablePath, {
            name: `ws1`,
            workspaces: [`ws1`],
          });

          await xfs.mkdirpPromise(ppath.join(portalTarget, `ws2`));
          await xfs.writeJsonPromise(`${portalTarget}/ws2/package.json` as PortablePath, {
            name: `ws2`,
            workspaces: [`ws2`],
            dependencies: {
              ws1: `^1.0.0`,
            },
          });

          await expect(run(`install`)).resolves.not.toThrow();
        });
      }),
  );

  it(`should work with user-created <workspace>/node_modules symlinks`,
    makeTemporaryEnv(
      {
        workspaces: [`ws`],
        dependencies: {
        },
      },
      {
        nodeLinker: `node-modules`,
        nmHoistingLimits: `workspaces`,
      },
      async ({path, run}) => {
        await xfs.mkdirpPromise(ppath.join(path, `ws`));
        const trueInstallDir = ppath.resolve(path, `target`);
        await xfs.mkdirPromise(trueInstallDir);

        await xfs.writeJsonPromise(ppath.join(path, `ws/${Filename.manifest}`), {
          name: `ws`,
          devDependencies: {
            [`no-deps`]: `1.0.0`,
          },
        });

        await xfs.symlinkPromise(trueInstallDir, ppath.join(path, `ws/node_modules`));

        await run(`install`);

        expect(xfs.existsSync(ppath.join(trueInstallDir, `no-deps`))).toBeTruthy();
        expect(xfs.lstatSync(ppath.join(path, `ws/node_modules`)).isSymbolicLink()).toBeTruthy();

        await xfs.writeJsonPromise(ppath.join(path, `ws/${Filename.manifest}`), {
          name: `ws`,
        });

        await run(`install`);

        expect(xfs.existsSync(ppath.join(trueInstallDir, `no-deps`))).toBeFalsy();
        expect(xfs.lstatSync(ppath.join(path, `ws/node_modules`)).isSymbolicLink()).toBeTruthy();
      }),
  );

  it(`should support supportedArchitectures`,
    makeTemporaryEnv(
      {
        dependencies: {
          native: `1.0.0`,
        },
      },
      async ({path, run}) => {
        await xfs.writeJsonPromise(ppath.join(path, Filename.rc), {
          nodeLinker: `node-modules`,
          supportedArchitectures: {
            os: [`foo`],
            cpu: [`x64`, `x86`],
          },
        });

        await run(`install`);

        await expect(xfs.readdirPromise(ppath.join(path, Filename.nodeModules))).resolves.toEqual([
          `.package-map.json`,
          `.yarn-state.yml`,
          `native`,
          `native-foo-x64`,
          `native-foo-x86`,
        ]);
      }),
  );

  testIf(() => process.platform === `win32`,
    `'winLinkType: symlinks' on Windows should use symlinks in node_modules directories`,
    makeTemporaryEnv(
      {
        workspaces: [`ws1`],
      },
      {
        nodeLinker: `node-modules`,
        winLinkType: WindowsLinkType.SYMLINKS,
      },
      async ({path, run}) => {
        await writeJson(npath.toPortablePath(`${path}/ws1/package.json`), {
          name: `ws1`,
        });

        await run(`install`);

        const packageLinkPath = npath.toPortablePath(`${path}/node_modules/ws1`);

        expect(await determineLinkType(packageLinkPath)).toEqual(FsLinkType.SYMBOLIC);
        expect(ppath.isAbsolute(await xfs.readlinkPromise(packageLinkPath))).toBeFalsy();
      },
    ),
  );

  testIf(() => process.platform === `win32`,
    `'winLinkType: junctions' on Windows should use junctions in node_modules directories`,
    makeTemporaryEnv(
      {
        workspaces: [`ws1`],
      },
      {
        nodeLinker: `node-modules`,
        winLinkType: WindowsLinkType.JUNCTIONS,
      },
      async ({path, run}) => {
        await writeJson(npath.toPortablePath(`${path}/ws1/package.json`), {
          name: `ws1`,
        });

        await run(`install`);

        const packageLinkPath = npath.toPortablePath(`${path}/node_modules/ws1`);

        expect(await determineLinkType(packageLinkPath)).toEqual(FsLinkType.NTFS_JUNCTION);
        expect(ppath.isAbsolute(await xfs.readlinkPromise(packageLinkPath))).toBeTruthy();
      },
    ),
  );

  testIf(() => process.platform !== `win32`,
    `'winLinkType: junctions' not-on Windows should use symlinks in node_modules directories`,
    makeTemporaryEnv(
      {
        workspaces: [`ws1`],
      },
      {
        nodeLinker: `node-modules`,
        winLinkType: WindowsLinkType.JUNCTIONS,
      },
      async ({path, run}) => {
        await writeJson(npath.toPortablePath(`${path}/ws1/package.json`), {
          name: `ws1`,
        });

        await run(`install`);

        const packageLinkPath = npath.toPortablePath(`${path}/node_modules/ws1`);
        const ws1Stats = await xfs.lstatPromise(packageLinkPath);

        expect(ppath.isAbsolute(await xfs.readlinkPromise(packageLinkPath))).toBeFalsy();
        expect(ws1Stats.isSymbolicLink()).toBeTruthy();
      },
    ),
  );

  testIf(() => process.platform !== `win32`,
    `'winLinkType: symlinks' not-on Windows should use symlinks in node_modules directories`,
    makeTemporaryEnv(
      {
        workspaces: [`ws1`],
      },
      {
        nodeLinker: `node-modules`,
        winLinkType: WindowsLinkType.SYMLINKS,
      },
      async ({path, run}) => {
        await writeJson(npath.toPortablePath(`${path}/ws1/package.json`), {
          name: `ws1`,
        });

        await run(`install`);

        const packageLinkPath = npath.toPortablePath(`${path}/node_modules/ws1`);
        const ws1Stats = await xfs.lstatPromise(packageLinkPath);

        expect(ppath.isAbsolute(await xfs.readlinkPromise(packageLinkPath))).toBeFalsy();
        expect(ws1Stats.isSymbolicLink()).toBeTruthy();
      },
    ),
  );
});
