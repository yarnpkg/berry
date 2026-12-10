import {xfs, ppath, PortablePath, Filename} from '@yarnpkg/fslib';

import {NodeModulesMode, linkFromStoreSlot} from '../sources/NodeModulesLinker';

// Must be sha1 of the seeded `hello\n` content: a stale digest makes
// linkFromStoreSlot take its checksum-mismatch repair path (extra
// link(tmp -> slot)) before the slot -> dst link under test.
const DIGEST = `f572d396fae9206628714fb2ce00f72e94f2258f`;

describe(`linkFromStoreSlot (hardlink limit, #7375)`, () => {
  let storeDir: PortablePath;
  let srcPath: PortablePath;
  let dstPath: PortablePath;

  const slotPath = (slot: number) => {
    const suffix = slot === 0 ? `.dat` : `.${slot}.dat`;
    return ppath.join(storeDir, DIGEST.substring(0, 2) as Filename, `${DIGEST.substring(2)}${suffix}` as Filename);
  };

  beforeEach(async () => {
    storeDir = await xfs.mktempPromise(async p => p) as PortablePath;
    await xfs.mkdirPromise(ppath.join(storeDir, DIGEST.substring(0, 2) as Filename), {recursive: true});
    const workDir = ppath.join(storeDir, `work` as Filename);
    await xfs.mkdirPromise(workDir, {recursive: true});
    srcPath = ppath.join(workDir, `src.txt` as Filename);
    dstPath = ppath.join(workDir, `dst.txt` as Filename);
    await xfs.writeFilePromise(srcPath, `hello\n`);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await xfs.removePromise(storeDir);
  });

  const makeArgs = (slot: number) => ({
    srcPath,
    dstPath,
    entry: {kind: `file`, mode: 0o644, digest: DIGEST} as any,
    digest: DIGEST,
    globalHardlinksStore: storeDir,
    baseFs: xfs,
    nmMode: {value: NodeModulesMode.HARDLINKS_GLOBAL},
    slot,
  });

  it(`returns false (roll to next slot) when linking an existing full store entry fails with EMLINK`, async () => {
    // Seed slot 0 as an existing store file with matching content
    await xfs.writeFilePromise(slotPath(0), `hello\n`);

    const realLink = xfs.linkPromise.bind(xfs);
    const forceEmlink = (src: PortablePath, dst: PortablePath) =>
      src === slotPath(0) && dst === dstPath;
    const spy = jest.spyOn(xfs, `linkPromise`).mockImplementation(async (src: PortablePath, dst: PortablePath) => {
      // Link attempt from the existing (full) store entry hits the fs link limit
      if (forceEmlink(src, dst))
        throw Object.assign(new Error(`EMLINK: too many links`), {code: `EMLINK`});
      return realLink(src, dst);
    });

    const result = await linkFromStoreSlot(makeArgs(0));

    // Slot is full: caller must roll to the next slot, not silently
    // rewrite/retry against the same full entry
    expect(result).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await xfs.existsPromise(dstPath)).toBe(false);
    expect(await xfs.existsPromise(slotPath(1))).toBe(false);
  });

  it(`creates the store entry and links when the slot does not exist yet`, async () => {
    const result = await linkFromStoreSlot(makeArgs(0));

    expect(result).toBe(true);
    expect(await xfs.readFilePromise(dstPath, `utf8`)).toEqual(`hello\n`);
  });
});
