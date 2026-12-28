import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { discoverPackages } from './release-target.mjs';
import { readReleaseStates, releaseEligibility, releaseStateFile, validateLifecycleTransition, checkLifecycleHistory } from './release-state.mjs';
import { releaseWorkspace } from './release-workspace.mjs';
import { packSnapshot } from './release-content.mjs';
import { commit, plan, preflightReleases, publish, releaseCommitMessage, writeVersion } from './publish-npm.mjs';
import { main, syncStateDocs } from './release-status.mjs';

const archive = Buffer.from('synthetic npm archive');
const integrity = 'sha512-' + createHash('sha512').update(archive).digest('base64');
const publication = { version: '1.2.3', publishedAt: '2026-10-01T00:00:00.000Z', integrity };
const reason = { zh: '夹具', en: 'Fixture' };
const table = 'Original prose.\n<!-- plugin-release-states:start -->\n<!-- plugin-release-states:end -->\nTrailing prose.\n';
function fixture(t, overrides = {}) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-release-states-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'scripts'));
  const packages = ['dsh-base', 'dsh-feature', 'dsh-other'].map(slug => {
    const directory = `plugins/${slug}`;
    mkdirSync(join(root, directory), { recursive: true });
    const pkg = { name: `@klarkxy/${slug}`, version: '1.2.3', directory };
    writeFileSync(join(root, directory, 'package.json'), JSON.stringify({ ...pkg, files: ['index.js'],
      publishConfig: { access: 'public', registry: 'https://registry.npmjs.org/' }, ...(overrides[slug] ?? {}) }));
    writeFileSync(join(root, directory, 'index.js'), 'export const value = 1;\n');
    return { name: pkg.name, state: 'published', reason, publication };
  });
  writeFileSync(join(root, releaseStateFile), JSON.stringify({ schemaVersion: 2, packages }));
  for (const file of ['README.md', 'README.en.md']) writeFileSync(join(root, file), table);
  return root;
}
function update(root, action) {
  const file = join(root, releaseStateFile), data = JSON.parse(readFileSync(file, 'utf8'));
  action(data); writeFileSync(file, JSON.stringify(data));
}
function stage(entry, state) { entry.state = state; if (state !== 'published') delete entry.publication; }
const workspace = (root, first = []) => releaseWorkspace(root, discoverPackages(root), first);
const fakePack = (_root, pkg) => ({ hash: `plan-${pkg.name}`, sourceHash: 'a'.repeat(64), packed: { filename: `${pkg.slug}.tgz`, integrity } });
const noRegistry = async () => ({ versions: {}, 'dist-tags': {} });
async function savedPlan(root, first = []) { return plan(root, first, { lookup: noRegistry, packer: fakePack }); }
const npm = (args, cwd) => execFileSync(process.platform === 'win32' ? 'cmd.exe' : 'npm',
  process.platform === 'win32' ? ['/d', '/s', '/c', 'npm', ...args] : args,
  { cwd, encoding: 'utf8', env: { ...process.env, npm_config_audit: 'false', npm_config_fund: 'false' } });

test('registry validates lifecycle and historical proof without source-acceptance tokens', t => {
  const root = fixture(t), initial = readFileSync(join(root, releaseStateFile));
  const failures = [
    d => { d.schemaVersion = 1; }, d => { d.packages = {}; }, d => { d.packages.pop(); },
    d => { d.packages.push(d.packages[0]); }, d => { d.packages[0].name = '@klarkxy/dsh-unknown'; },
    d => { d.packages[0].state = 'ready'; }, d => { d.packages[0].state = 'toString'; },
    d => { d.packages[0].reason.zh = ''; }, d => { delete d.packages[0].publication; },
    d => { d.packages[0].publication.integrity = 'bad'; }, d => { d.packages[0].publication.version = 'x'; },
    d => { d.packages[0].publication.publishedAt = 'invalid'; }, d => { d.packages[0].state = 'testing'; },
    d => { d.packages[0].acceptedContentHash = 'a'.repeat(64); },
    d => { d.packages[0].evidence = []; }, d => { d.packages[0].evidence = { tests: '../outside' }; },
  ];
  for (const corrupt of failures) { writeFileSync(join(root, releaseStateFile), initial); update(root, corrupt); assert.throws(() => readReleaseStates(root)); }
  writeFileSync(join(root, releaseStateFile), initial);
  assert.equal(readReleaseStates(root).get('@klarkxy/dsh-base').state, 'published');
});

test('lifecycle rejects backwards movement, missing history, skipped testing and altered proof', t => {
  const root = fixture(t), previous = JSON.parse(readFileSync(join(root, releaseStateFile)));
  const current = readReleaseStates(root);
  validateLifecycleTransition(previous, current);
  for (const state of ['draft', 'testing']) {
    const altered = structuredClone(current); stage(altered.get('@klarkxy/dsh-base'), state);
    assert.throws(() => validateLifecycleTransition(previous, altered), /cannot go backwards/);
  }
  const removed = new Map(current); removed.delete('@klarkxy/dsh-base');
  assert.throws(() => validateLifecycleTransition(previous, removed), /lose an existing/);
  const altered = structuredClone(current); altered.get('@klarkxy/dsh-base').publication.version = '2.0.0';
  assert.throws(() => validateLifecycleTransition(previous, altered), /preserve/);
  const oldDraft = structuredClone(previous); stage(oldDraft.packages[0], 'draft');
  assert.throws(() => validateLifecycleTransition(oldDraft, current), /testing stage/);
  const oldTesting = structuredClone(previous); stage(oldTesting.packages[0], 'testing');
  validateLifecycleTransition(oldTesting, current);
  validateLifecycleTransition({ schemaVersion: 1, packages: [] }, current);
});

test('retiring source removes build and release membership while retaining immutable publication history', t => {
  const root=fixture(t),before=JSON.parse(readFileSync(join(root,releaseStateFile)));
  update(root,d=>{d.packages[0].retired=true;});
  assert.throws(()=>readReleaseStates(root),/retired entries must have no source/);
  rmSync(join(root,'plugins/dsh-base'),{recursive:true});
  const current=readReleaseStates(root),result=workspace(root);
  validateLifecycleTransition(before,current);
  assert.deepEqual(current.get('@klarkxy/dsh-base').publication,publication);
  assert.equal(current.get('@klarkxy/dsh-base').state,'published');
  assert.equal(result.inventory.some(p=>p.name==='@klarkxy/dsh-base'),false);
  assert.equal(result.candidates.some(p=>p.name==='@klarkxy/dsh-base'),false);
  assert.throws(()=>workspace(root,['@klarkxy/dsh-base']),/public testing/);
  syncStateDocs(root,result,true);
  assert.doesNotMatch(readFileSync(join(root,'README.md'),'utf8'),/dsh-base/);
  const lost=new Map(current);lost.delete('@klarkxy/dsh-base');
  assert.throws(()=>validateLifecycleTransition(before,lost),/lose an existing/);
});

test('Git history checks working tree and the complete supplied push baseline', t => {
  const root = fixture(t);
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore','pipe','pipe'] }).trim();
  git(['init']); git(['config','user.email','fixture@example.invalid']); git(['config','user.name','Fixture']);
  git(['add','.']); git(['commit','-m','Published baseline']); const base = git(['rev-parse','HEAD']);
  update(root, d => { stage(d.packages[0], 'testing'); });
  assert.throws(() => checkLifecycleHistory(root, readReleaseStates(root), 'HEAD'), /backwards/);
  git(['add','.']); git(['commit','-m','Invalid demotion']);
  writeFileSync(join(root, 'unrelated.txt'), 'another commit'); git(['add','.']); git(['commit','-m','Unrelated']);
  assert.throws(() => checkLifecycleHistory(root, readReleaseStates(root), base), /backwards/);
  assert.throws(() => checkLifecycleHistory(root, readReleaseStates(root), 'missing-baseline'));
  // Scope the environment baseline to a child so the runner's CI baseline is untouched.
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { checkLifecycleHistory, readReleaseStates } from ${JSON.stringify(new URL('./release-state.mjs', import.meta.url).href)};
    const root = process.cwd(), states = readReleaseStates(root);
    assert.doesNotThrow(() => checkLifecycleHistory(root, states, 'HEAD'));
    assert.throws(() => checkLifecycleHistory(root, states), /backwards/);
  `], { cwd: root, env: { ...process.env, RELEASE_STATE_BASE: base }, stdio: 'pipe' });
});

test('ordinary source updates remain Published and can prepare a new version without re-acceptance', async t => {
  const root = fixture(t), before = readFileSync(join(root, releaseStateFile), 'utf8');
  writeFileSync(join(root, 'plugins/dsh-base/index.js'), 'export const value = 2;\n');
  const result = await savedPlan(root);
  assert.equal(result.releases.length, 3);
  assert.equal(readFileSync(join(root, releaseStateFile), 'utf8'), before);
  preflightReleases(root, result, fakePack);
});

test('draft and testing stay outside default plans and do not mutate versions', async t => {
  const root = fixture(t); update(root, d => d.packages.forEach((entry,i) => stage(entry, i ? 'testing' : 'draft')));
  const before = discoverPackages(root).map(p => readFileSync(join(root,p.directory,'package.json'),'utf8'));
  assert.deepEqual(await savedPlan(root), { schemaVersion: 2, firstReleases: [], releases: [], changedFiles: [], sourceHashes: {} });
  assert.deepEqual(discoverPackages(root).map(p => readFileSync(join(root,p.directory,'package.json'),'utf8')), before);
});

test('explicit first-release selection survives planning and preflight without early promotion', async t => {
  const root = fixture(t); update(root,d => d.packages.forEach(e => stage(e,'testing')));
  const selected = ['@klarkxy/dsh-base'];
  const result = await savedPlan(root,selected);
  assert.deepEqual(result.firstReleases,selected); assert.equal(result.releases.length,1);
  assert.equal(readReleaseStates(root).get(selected[0]).state,'testing');
  preflightReleases(root,result,fakePack);
  assert.throws(() => preflightReleases(root,{...result,firstReleases:[]},fakePack),/ineligible/);
  update(root,d => stage(d.packages[0],'draft'));
  assert.throws(() => workspace(root,selected),/public testing/);
  assert.throws(() => workspace(root,['@klarkxy/dsh-missing']),/public testing/);
});

test('public dependency first releases require explicit selection; private testing dev code can bundle', t => {
  const root = fixture(t, {'dsh-feature':{devDependencies:{'@klarkxy/dsh-base':'workspace:*'}}});
  update(root,d => { stage(d.packages[0],'testing'); stage(d.packages[1],'testing'); });
  assert.throws(() => workspace(root,['@klarkxy/dsh-feature']),/unpublished dependencies/);
  assert.equal(workspace(root,['@klarkxy/dsh-base','@klarkxy/dsh-feature']).candidates.length,3);
  const file=join(root,'plugins/dsh-base/package.json'), manifest=JSON.parse(readFileSync(file)); manifest.private=true;writeFileSync(file,JSON.stringify(manifest));
  assert.equal(workspace(root,['@klarkxy/dsh-feature']).candidates.length,2);
  assert.throws(() => workspace(root,['@klarkxy/dsh-base']),/public testing/);
  update(root,d=>stage(d.packages[0],'draft'));
  assert.throws(() => workspace(root,['@klarkxy/dsh-feature']),/unpublished dependencies/);
});

test('all local public dependency fields participate and private runtime dependencies remain forbidden', t => {
  for(const field of ['dependencies','devDependencies','optionalDependencies','peerDependencies']) {
    const root=fixture(t,{'dsh-feature':{[field]:{'@klarkxy/dsh-base':'^1.2.3'}},'dsh-other':{devDependencies:{'@klarkxy/dsh-feature':'workspace:*'}}});
    update(root,d=>stage(d.packages[0],'testing')); assert.deepEqual(workspace(root).candidates,[]);
    assert.ok(releaseEligibility(root).blockers.get('@klarkxy/dsh-other').includes('@klarkxy/dsh-base'));
  }
  for(const field of ['dependencies','optionalDependencies','peerDependencies']) {
    const root=fixture(t,{'dsh-base':{private:true},'dsh-feature':{[field]:{'@klarkxy/dsh-base':'workspace:*'}}});
    assert.throws(()=>workspace(root),/private runtime dependency/);
  }
});

test('holds and migration freezes block first releases and updates without changing lifecycle', async t => {
  const root=fixture(t), result=await savedPlan(root);
  writeFileSync(join(root,'scripts/npm-release-holds.json'),JSON.stringify({packages:[{name:'@klarkxy/dsh-base',reason:'Frozen'}]}));
  assert.throws(()=>preflightReleases(root,result,fakePack),/held/);
  assert.equal(readReleaseStates(root).get('@klarkxy/dsh-base').state,'published');
  assert.throws(()=>workspace(root,['@klarkxy/dsh-base']),/held/);
  writeFileSync(join(root,'scripts/editor-plugin-migration.json'),JSON.stringify({holdPublish:true,packages:[{name:'@klarkxy/dsh-feature'}]}));
  assert.throws(()=>workspace(root,['@klarkxy/dsh-feature']),/held/);
});

test('saved plans reject changed identities, channels and any source or dependency change before network access', async t => {
  const root=fixture(t), result=await savedPlan(root);
  assert.throws(()=>preflightReleases(root,[],fakePack),/obsolete/);
  for(const edit of [r=>{r.directory='../../outside';},r=>{r.version='9.0.0';},r=>{r.distTag='next';}]) {
    const altered=structuredClone(result);edit(altered.releases[0]);assert.throws(()=>preflightReleases(root,altered,fakePack));
  }
  assert.throws(()=>preflightReleases(root,{...result,releases:[...result.releases,result.releases[0]]},fakePack),/duplicate/);
  let network=0;
  await assert.rejects(publish(root,(...args)=>({...fakePack(...args),sourceHash:args[1].name===result.releases.at(-1).name?'b'.repeat(64):'a'.repeat(64)}),{
    lookup:async()=>{network++;throw Error('Unexpected network');},
  }),/changed after planning/);
  assert.equal(network,0);
});

test('a saved plan cannot omit or reorder explicitly selected first-release dependencies', async t => {
  const root=fixture(t,{'dsh-feature':{dependencies:{'@klarkxy/dsh-base':'workspace:*'}}});
  update(root,d=>d.packages.forEach(e=>stage(e,'testing')));
  const result=await savedPlan(root,['@klarkxy/dsh-base','@klarkxy/dsh-feature']);
  let packed=0;const packer=(...args)=>{packed++;return fakePack(...args);};
  assert.throws(()=>preflightReleases(root,{...result,releases:result.releases.slice(1)},packer),/Incomplete/);
  assert.throws(()=>preflightReleases(root,{...result,releases:[...result.releases].reverse()},packer),/reordered/);
  assert.equal(packed,0);
});

test('held bundled dependency changes invalidate this plan without requiring manual acceptance', async t => {
  const root=fixture(t,{'dsh-feature':{devDependencies:{'@klarkxy/dsh-base':'workspace:*'}}});
  writeFileSync(join(root,'scripts/npm-release-holds.json'),JSON.stringify({packages:[{name:'@klarkxy/dsh-base',reason:'Hold'}]}));
  const result=await plan(root,[],{lookup:async()=>({versions:{'1.2.3':{version:'1.2.3'}},'dist-tags':{}}),packer:fakePack});
  assert.throws(()=>preflightReleases(root,result,(...args)=>({...fakePack(...args),sourceHash:args[1].name==='@klarkxy/dsh-base'?'b'.repeat(64):'a'.repeat(64)})),/dependency changed after planning/);
});

function publicationHarness(root, { failSubmission, corruptArchive=false, pending=false }={}) {
  const accepted=new Set(), submits=[];
  const lookup=async(name,_fetch,version='1.2.3')=>({versions:accepted.has(name)?{[version]:{name,version,dist:{tarball:'https://example.invalid/archive',integrity}}}:{},'dist-tags':{},time:{[version]:publication.publishedAt}});
  const submit=async args=>{const name='@klarkxy/'+basename(args[1],'.tgz');submits.push(name);if(name===failSubmission)throw Error('Synthetic submission failure');accepted.add(name);return 'Accepted fixture';};
  const fetcher=async()=>pending?new Response('',{status:404}):new Response(corruptArchive?'wrong archive':archive);
  return {accepted,submits,options:{lookup,submit,fetcher,timeoutMs:0}};
}

test('successful first publication records immutable history only after archive verification and supports retry', async t => {
  const root=fixture(t);update(root,d=>d.packages.forEach(e=>stage(e,'testing')));await savedPlan(root,['@klarkxy/dsh-base']);
  const harness=publicationHarness(root);await publish(root,fakePack,harness.options);
  assert.deepEqual(readReleaseStates(root).get('@klarkxy/dsh-base').publication,publication);
  assert.equal(readReleaseStates(root).get('@klarkxy/dsh-feature').state,'testing');
  syncStateDocs(root,workspace(root));
  const proof=readFileSync(join(root,releaseStateFile),'utf8');
  await publish(root,fakePack,harness.options);
  assert.deepEqual(harness.submits,['@klarkxy/dsh-base']);assert.equal(readFileSync(join(root,releaseStateFile),'utf8'),proof);
  assert.equal(JSON.parse(readFileSync(join(root,'.artifacts/npm-release/verified-publications.json'))).length,1);
});

test('a later failed submission retains earlier verified publication and recovery never resubmits it', async t => {
  const root=fixture(t);update(root,d=>d.packages.forEach(e=>stage(e,'testing')));await savedPlan(root,['@klarkxy/dsh-base','@klarkxy/dsh-feature']);
  const harness=publicationHarness(root,{failSubmission:'@klarkxy/dsh-feature'});
  await assert.rejects(publish(root,fakePack,harness.options),/submission failure/);
  assert.equal(readReleaseStates(root).get('@klarkxy/dsh-base').state,'published');
  assert.equal(readReleaseStates(root).get('@klarkxy/dsh-feature').state,'testing');
  assert.equal(JSON.parse(readFileSync(join(root,'.artifacts/npm-release/verified-publications.json'))).length,1);
  harness.options.submit=async args=>{harness.submits.push('@klarkxy/'+basename(args[1],'.tgz'));harness.accepted.add('@klarkxy/dsh-feature');return 'Recovered';};
  await publish(root,fakePack,harness.options);
  assert.equal(harness.submits.filter(n=>n==='@klarkxy/dsh-base').length,1);
  assert.equal(readReleaseStates(root).get('@klarkxy/dsh-feature').state,'published');
});

test('one archive verification failure does not discard another package that verified successfully', async t => {
  const root=fixture(t);update(root,d=>d.packages.forEach(e=>stage(e,'testing')));await savedPlan(root,['@klarkxy/dsh-base','@klarkxy/dsh-feature']);
  const harness=publicationHarness(root),lookup=harness.options.lookup;
  harness.options.lookup=async(...args)=>{const result=await lookup(...args);for(const remote of Object.values(result.versions))remote.dist.tarball+='?name='+args[0];return result;};
  harness.options.fetcher=async url=>new Response(url.endsWith('dsh-feature')?'wrong archive':archive);
  await assert.rejects(publish(root,fakePack,harness.options),/Downloaded archive mismatch/);
  assert.equal(readReleaseStates(root).get('@klarkxy/dsh-base').state,'published');
  assert.equal(readReleaseStates(root).get('@klarkxy/dsh-feature').state,'testing');
  assert.equal(JSON.parse(readFileSync(join(root,'.artifacts/npm-release/verified-publications.json'))).length,1);
});

test('a failed maintenance release leaves every historical Published record untouched', async t => {
  const root=fixture(t),before=readFileSync(join(root,releaseStateFile),'utf8');await savedPlan(root);
  await assert.rejects(publish(root,fakePack,publicationHarness(root,{corruptArchive:true}).options),/Downloaded archive mismatch/);
  assert.equal(readFileSync(join(root,releaseStateFile),'utf8'),before);
});

test('unchanged published packages skip archive comparison so documentation-only edits never block a batch', async t => {
  const root=fixture(t),before=readFileSync(join(root,releaseStateFile),'utf8');
  const lookup=async name=>({versions:{'1.2.3':{name,version:'1.2.3',dshRelease:{contentHash:`plan-${name}`},dist:{tarball:'https://example.invalid/old',integrity:'sha512-older-docs'}}},'dist-tags':{}});
  const result=await plan(root,[],{lookup,packer:fakePack});
  assert.ok(result.releases.length>0&&result.releases.every(release=>!release.publish));
  const submits=[];
  await publish(root,fakePack,{lookup,submit:async args=>{submits.push(args);},fetcher:async()=>{throw Error('Unexpected download');},timeoutMs:0});
  assert.deepEqual(submits,[]);
  assert.equal(readFileSync(join(root,releaseStateFile),'utf8'),before);
});

test('submission, scanning and archive verification failures never promote Testing', async t => {
  for(const options of [{failSubmission:'@klarkxy/dsh-base'},{pending:true},{corruptArchive:true}]) {
    const root=fixture(t);update(root,d=>d.packages.forEach(e=>stage(e,'testing')));await savedPlan(root,['@klarkxy/dsh-base']);
    await assert.rejects(publish(root,fakePack,publicationHarness(root,options).options));
    assert.equal(readReleaseStates(root).get('@klarkxy/dsh-base').state,'testing');
  }
});

test('exact-version availability waits for packument publication time without losing the pending first release', async t => {
  const root=fixture(t);update(root,d=>d.packages.forEach(e=>stage(e,'testing')));await savedPlan(root,['@klarkxy/dsh-base']);
  const harness=publicationHarness(root),lookup=harness.options.lookup;
  let waited=0;
  harness.options.lookup=async(...args)=>{const metadata=await lookup(...args);if(!waited)delete metadata.time;return metadata;};
  harness.options.wait=async()=>{assert.equal(readReleaseStates(root).get('@klarkxy/dsh-base').state,'testing');waited++;};
  harness.options.timeoutMs=10000;
  await publish(root,fakePack,harness.options);
  assert.equal(waited,1);assert.equal(readReleaseStates(root).get('@klarkxy/dsh-base').state,'published');
});

test('real packed source fingerprints survive version writeback but detect delivered changes', t => {
  const root=fixture(t,{'dsh-feature':{dependencies:{'@klarkxy/dsh-base':'workspace:*'}}});
  const inventory=discoverPackages(root,{includePrivate:true}), base=inventory.find(p=>p.slug==='dsh-base'), feature=inventory.find(p=>p.slug==='dsh-feature');
  const before=packSnapshot(root,feature,inventory,npm);
  writeVersion(root,{...base,version:'1.2.4',hash:'automation'});writeVersion(root,{...feature,version:'1.2.4',hash:'automation'});
  const after=packSnapshot(root,feature,inventory,npm);assert.equal(after.sourceHash,before.sourceHash);assert.notEqual(after.hash,before.hash);
  writeFileSync(join(root,feature.directory,'index.js'),'export const value = 2;\n');
  assert.notEqual(packSnapshot(root,feature,inventory,npm).sourceHash,before.sourceHash);
});

test('docs sync exactly while preserving ordinary prose and repository registry consistency', t => {
  const root=fixture(t);assert.throws(()=>syncStateDocs(root,workspace(root)),/outdated/);
  syncStateDocs(root,workspace(root),true);syncStateDocs(root,workspace(root));
  assert.match(readFileSync(join(root,'README.md'),'utf8'),/plugins\/dsh-base\/README\.md\)/);
  assert.match(readFileSync(join(root,'README.en.md'),'utf8'),/plugins\/dsh-base\/README\.en\.md\)/);
  assert.ok(readFileSync(join(root,'README.md'),'utf8').startsWith('Original prose.\n'));
  assert.throws(()=>main(root,['--fingerprint','@klarkxy/dsh-missing']),/Unknown package/);
  writeFileSync(join(root,'README.md'),'Missing markers');assert.throws(()=>syncStateDocs(root,workspace(root),true),/expected one/);
  const repo=fileURLToPath(new URL('../',import.meta.url));syncStateDocs(repo,workspace(repo));
  for(const pkg of workspace(repo).inventory) {
    assert.match(readFileSync(join(repo,pkg.directory,'README.md'),'utf8'),/<!-- release-state-note -->/);
    assert.match(readFileSync(join(repo,pkg.directory,'README.en.md'),'utf8'),/<!-- release-state-note -->/);
  }
});

test('catalog-aware docs sync renders categorized published plugins and limits lifecycle table to uncovered packages', t => {
  const root = fixture(t, { 'dsh-other': { private: true } });
  const extraDir = join(root, 'plugins', 'dsh-extra');
  mkdirSync(extraDir, { recursive: true });
  writeFileSync(join(extraDir, 'package.json'), JSON.stringify({
    name: '@klarkxy/dsh-extra', version: '1.0.0', files: ['index.js'],
    publishConfig: { access: 'public', registry: 'https://registry.npmjs.org/' },
  }));
  writeFileSync(join(extraDir, 'index.js'), 'export const extra = 1;\n');
  const kitDir = join(root, 'plugins', 'dsh-kit');
  mkdirSync(kitDir, { recursive: true });
  writeFileSync(join(kitDir, 'package.json'), JSON.stringify({
    name: '@klarkxy/dsh-kit', version: '1.0.0', files: ['index.js'],
    publishConfig: { access: 'public', registry: 'https://registry.npmjs.org/' },
  }));
  writeFileSync(join(kitDir, 'index.js'), 'export const kit = 1;\n');

  update(root, d => {
    stage(d.packages.find(p => p.name === '@klarkxy/dsh-feature'), 'testing');
    d.packages.push({ name: '@klarkxy/dsh-extra', state: 'published', reason, publication });
    d.packages.push({ name: '@klarkxy/dsh-kit', state: 'published', reason, publication });
  });

  mkdirSync(join(root, 'site'), { recursive: true });
  writeFileSync(join(root, 'site', 'catalog.json'), JSON.stringify({
    categories: [{ id: 'workflow', title: { zh: '工作方式', en: 'How it works' } }],
    plugins: [
      {
        package: '@klarkxy/dsh-base',
        category: 'workflow',
        kind: 'plugin',
        title: { zh: '基础插件', en: 'Base Plugin' },
        summary: { zh: '基础能力。', en: 'Core feature.' },
      },
      {
        package: '@klarkxy/dsh-kit',
        category: 'workflow',
        kind: 'service',
        title: { zh: '共享库', en: 'Shared Kit' },
        summary: { zh: '共享辅助。', en: 'Shared helpers.' },
      },
    ],
  }));

  syncStateDocs(root, workspace(root), true);
  syncStateDocs(root, workspace(root));

  const zh = readFileSync(join(root, 'README.md'), 'utf8');
  const en = readFileSync(join(root, 'README.en.md'), 'utf8');
  for (const [doc, pluginsHeading, lifecycleHeading, sharedLabel] of [
    [zh, '## 插件', '## 插件生命周期', '共享库：[`@klarkxy/dsh-kit`](plugins/dsh-kit/README.md)（共享库）'],
    [en, '## Plugins', '## Plugin lifecycle', 'Shared libraries: [`@klarkxy/dsh-kit`](plugins/dsh-kit/README.en.md) (Shared Kit)'],
  ]) {
    const pluginSection = doc.slice(doc.indexOf(pluginsHeading), doc.indexOf(lifecycleHeading));
    const lifecycleSection = doc.slice(doc.indexOf(lifecycleHeading));
    assert.match(pluginSection, /`@klarkxy\/dsh-base`/);
    assert.ok(pluginSection.includes(sharedLabel));
    assert.doesNotMatch(pluginSection, /dsh-feature|dsh-other|dsh-extra/);
    assert.match(lifecycleSection, /dsh-feature/);
    assert.match(lifecycleSection, /dsh-other/);
    assert.match(lifecycleSection, /dsh-extra/);
    assert.doesNotMatch(lifecycleSection, /dsh-base|dsh-kit/);
  }
});

function gitExec(cwd, args, env = process.env) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function createRemoteFixture(t, overrides = {}) {
  const root = fixture(t, overrides);
  const bare = mkdtempSync(join(tmpdir(), 'dsh-release-bare-'));
  t.after(() => rmSync(bare, { recursive: true, force: true }));
  gitExec(bare, ['init', '--bare', '-b', 'main']);

  writeFileSync(join(root, '.gitignore'), '.artifacts/\n');
  writeFileSync(join(root, 'plugins/dsh-base/dsh.plugin.json'), JSON.stringify({ id: 'dsh-base', displayName: 'Base', version: '1.2.3' }, null, 2) + '\n');
  mkdirSync(join(root, 'site'), { recursive: true });
  writeFileSync(join(root, 'site/catalog.json'), JSON.stringify({
    categories: [{ id: 'workflow', title: { zh: '工作方式', en: 'Workflow' } }],
    plugins: [{
      package: '@klarkxy/dsh-base',
      category: 'workflow',
      kind: 'plugin',
      title: { zh: '基础插件', en: 'Base Plugin' },
      summary: { zh: '基础能力。', en: 'Core feature.' },
    }],
  }, null, 2) + '\n');
  writeFileSync(join(root, 'site/market.mjs'), `
    import { readFileSync, writeFileSync } from 'node:fs';
    import { dirname, join, resolve } from 'node:path';
    import { fileURLToPath } from 'node:url';
    const here = dirname(fileURLToPath(import.meta.url));
    const root = resolve(here, '..');
    const catalog = JSON.parse(readFileSync(join(here, 'catalog.json'), 'utf8'));
    const plugins = catalog.plugins.map(entry => {
      const slug = entry.package.replace('@klarkxy/', '');
      const pkg = JSON.parse(readFileSync(join(root, 'plugins', slug, 'package.json'), 'utf8'));
      return { package: entry.package, version: pkg.version };
    });
    writeFileSync(join(root, 'index.json'), JSON.stringify({ plugins }, null, 2) + '\\n');
  `);
  syncStateDocs(root, workspace(root), true);
  execFileSync(process.execPath, [join(root, 'site/market.mjs')], { cwd: root });

  gitExec(root, ['init', '-b', 'main']);
  gitExec(root, ['config', 'user.name', 'github-actions[bot]']);
  gitExec(root, ['config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com']);
  gitExec(root, ['remote', 'add', 'origin', bare]);
  gitExec(root, ['add', '.']);
  gitExec(root, ['commit', '-m', 'Initial baseline']);
  gitExec(root, ['push', '-u', 'origin', 'main']);

  function clonePeer() {
    const peer = mkdtempSync(join(tmpdir(), 'dsh-release-peer-'));
    t.after(() => rmSync(peer, { recursive: true, force: true }));
    gitExec(peer, ['clone', '-b', 'main', bare, '.']);
    gitExec(peer, ['config', 'user.name', 'Maintainer']);
    gitExec(peer, ['config', 'user.email', 'maintainer@example.invalid']);
    return peer;
  }

  return { root, bare, clonePeer };
}

test('commit fetches origin/main, replays versions, lifecycle, docs, and index.json without overwriting concurrent edits', async t => {
  const { root, bare, clonePeer } = createRemoteFixture(t);
  update(root, d => { stage(d.packages.find(p => p.name === '@klarkxy/dsh-feature'), 'testing'); });
  syncStateDocs(root, workspace(root), true);
  gitExec(root, ['add', '.']);
  gitExec(root, ['commit', '-m', 'Set dsh-feature to testing']);
  gitExec(root, ['push', 'origin', 'main']);

  const lookup = async name => name === '@klarkxy/dsh-base'
    ? { versions: { '1.2.3': { name, version: '1.2.3', dshRelease: { contentHash: 'old-hash' } } }, 'dist-tags': {} }
    : name === '@klarkxy/dsh-other'
      ? { versions: { '1.2.3': { name, version: '1.2.3', dshRelease: { contentHash: `plan-${name}` } } }, 'dist-tags': {} }
      : { versions: {}, 'dist-tags': {} };
  await plan(root, ['@klarkxy/dsh-feature'], { lookup, packer: fakePack });
  const harness = publicationHarness(root);
  harness.options.lookup = async (name, _fetch, version) => {
    if (name === '@klarkxy/dsh-other') {
      return { versions: { '1.2.3': { name, version: '1.2.3', dshRelease: { contentHash: `plan-${name}` } } }, 'dist-tags': {} };
    }
    return {
      versions: harness.accepted.has(name) ? { [version]: { name, version, dist: { tarball: 'https://example.invalid/archive', integrity } } } : {},
      'dist-tags': {},
      time: { [version]: publication.publishedAt },
    };
  };
  await publish(root, fakePack, harness.options);

  // Concurrent PR merges to origin/main while publish ran.
  const peer = clonePeer();
  const basePkgPath = join(peer, 'plugins/dsh-base/package.json');
  const basePkg = JSON.parse(readFileSync(basePkgPath, 'utf8'));
  basePkg.description = 'Concurrent PR edit';
  writeFileSync(basePkgPath, JSON.stringify(basePkg, null, 2) + '\n');
  const basePluginPath = join(peer, 'plugins/dsh-base/dsh.plugin.json');
  const basePlugin = JSON.parse(readFileSync(basePluginPath, 'utf8'));
  basePlugin.displayName = 'Concurrent Base';
  writeFileSync(basePluginPath, JSON.stringify(basePlugin, null, 2) + '\n');
  const catalogPath = join(peer, 'site/catalog.json');
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
  catalog.plugins.push({
    package: '@klarkxy/dsh-other',
    category: 'workflow',
    kind: 'plugin',
    title: { zh: '其他插件', en: 'Other Plugin' },
    summary: { zh: '新增目录。', en: 'Added concurrently.' },
  });
  writeFileSync(catalogPath, JSON.stringify(catalog, null, 2) + '\n');
  const readmePath = join(peer, 'README.md');
  writeFileSync(readmePath, readFileSync(readmePath, 'utf8').replace('Original prose.', 'Updated concurrent prose.'));
  gitExec(peer, ['add', '.']);
  gitExec(peer, ['commit', '-m', 'Concurrent PR']);
  gitExec(peer, ['push', 'origin', 'main']);

  await commit(root, { backoffMs: 0 });

  const verify = clonePeer();
  const finalBasePkg = JSON.parse(readFileSync(join(verify, 'plugins/dsh-base/package.json'), 'utf8'));
  assert.equal(finalBasePkg.version, '1.2.4');
  assert.equal(finalBasePkg.dshRelease.contentHash, 'plan-@klarkxy/dsh-base');
  assert.equal(finalBasePkg.description, 'Concurrent PR edit');

  const finalBasePlugin = JSON.parse(readFileSync(join(verify, 'plugins/dsh-base/dsh.plugin.json'), 'utf8'));
  assert.equal(finalBasePlugin.version, '1.2.4');
  assert.equal(finalBasePlugin.displayName, 'Concurrent Base');

  const finalStates = readReleaseStates(verify);
  assert.equal(finalStates.get('@klarkxy/dsh-feature').state, 'published');
  assert.deepEqual(finalStates.get('@klarkxy/dsh-feature').publication, publication);

  assert.match(readFileSync(join(verify, 'README.md'), 'utf8'), /^Updated concurrent prose\./);
  syncStateDocs(verify, workspace(verify));

  const finalIndex = JSON.parse(readFileSync(join(verify, 'index.json'), 'utf8'));
  assert.deepEqual(finalIndex.plugins, [
    { package: '@klarkxy/dsh-base', version: '1.2.4' },
    { package: '@klarkxy/dsh-other', version: '1.2.3' },
  ]);
  assert.equal(gitExec(bare, ['log', '-1', '--format=%s', 'main']), releaseCommitMessage);
  assert.ok(existsSync(join(root, '.artifacts/npm-release/plan.json')));
  assert.ok(existsSync(join(root, '.artifacts/npm-release/verified-publications.json')));
});

test('commit preserves newer versions on origin/main, skips removed packages, and skips empty commits', async t => {
  const { root, bare, clonePeer } = createRemoteFixture(t);
  const lookup = async name => ({
    versions: { '1.2.3': { name, version: '1.2.3', dshRelease: { contentHash: 'old-hash' } } },
    'dist-tags': {},
  });
  await plan(root, [], { lookup, packer: fakePack });

  const peer = clonePeer();
  for (const slug of ['dsh-base', 'dsh-feature']) {
    const pkgPath = join(peer, `plugins/${slug}/package.json`);
    const manifest = JSON.parse(readFileSync(pkgPath, 'utf8'));
    manifest.version = '2.0.0';
    writeFileSync(pkgPath, JSON.stringify(manifest, null, 2) + '\n');
  }
  const basePluginPath = join(peer, 'plugins/dsh-base/dsh.plugin.json');
  const basePlugin = JSON.parse(readFileSync(basePluginPath, 'utf8'));
  basePlugin.version = '2.0.0';
  writeFileSync(basePluginPath, JSON.stringify(basePlugin, null, 2) + '\n');

  // Retire dsh-other concurrently on origin/main.
  rmSync(join(peer, 'plugins/dsh-other'), { recursive: true, force: true });
  update(peer, d => { d.packages.find(p => p.name === '@klarkxy/dsh-other').retired = true; });
  syncStateDocs(peer, workspace(peer), true);
  execFileSync(process.execPath, [join(peer, 'site/market.mjs')], { cwd: peer });
  gitExec(peer, ['add', '-A']);
  gitExec(peer, ['commit', '-m', 'Bump versions to 2.0.0 and retire dsh-other']);
  gitExec(peer, ['push', 'origin', 'main']);
  const headBefore = gitExec(bare, ['rev-parse', 'main']);

  await commit(root, { backoffMs: 0 });

  assert.equal(gitExec(bare, ['rev-parse', 'main']), headBefore);
  const verify = clonePeer();
  assert.equal(JSON.parse(readFileSync(join(verify, 'plugins/dsh-base/package.json'), 'utf8')).version, '2.0.0');
  assert.equal(JSON.parse(readFileSync(join(verify, 'plugins/dsh-base/dsh.plugin.json'), 'utf8')).version, '2.0.0');
  assert.equal(existsSync(join(verify, 'plugins/dsh-other')), false);
});

test('commit retries after a mid-push non-fast-forward rejection and succeeds on the next attempt', async t => {
  const { root, clonePeer } = createRemoteFixture(t);
  const lookup = async name => name === '@klarkxy/dsh-base'
    ? { versions: { '1.2.3': { name, version: '1.2.3', dshRelease: { contentHash: 'old-hash' } } }, 'dist-tags': {} }
    : { versions: { '1.2.3': { name, version: '1.2.3', dshRelease: { contentHash: `plan-${name}` } } }, 'dist-tags': {} };
  await plan(root, [], { lookup, packer: fakePack });

  const peer = clonePeer();
  let attempts = 0;
  const waits = [];
  await commit(root, {
    maxAttempts: 3,
    backoffMs: 10,
    wait: async ms => { waits.push(ms); },
    updateMarketIndex: dir => {
      attempts++;
      execFileSync(process.execPath, [join(dir, 'site/market.mjs')], { cwd: dir });
      if (attempts === 1) {
        writeFileSync(join(peer, 'concurrent.txt'), 'landed before push 1\n');
        gitExec(peer, ['add', 'concurrent.txt']);
        gitExec(peer, ['commit', '-m', 'Concurrent commit during push race']);
        gitExec(peer, ['push', 'origin', 'main']);
      }
    },
  });

  assert.equal(attempts, 2);
  assert.deepEqual(waits, [10]);
  const verify = clonePeer();
  assert.equal(readFileSync(join(verify, 'concurrent.txt'), 'utf8'), 'landed before push 1\n');
  assert.equal(JSON.parse(readFileSync(join(verify, 'plugins/dsh-base/package.json'), 'utf8')).version, '1.2.4');
});

test('commit stops after maxAttempts on persistent push contention and preserves release artifacts', async t => {
  const { root, clonePeer } = createRemoteFixture(t);
  const lookup = async name => name === '@klarkxy/dsh-base'
    ? { versions: { '1.2.3': { name, version: '1.2.3', dshRelease: { contentHash: 'old-hash' } } }, 'dist-tags': {} }
    : { versions: { '1.2.3': { name, version: '1.2.3', dshRelease: { contentHash: `plan-${name}` } } }, 'dist-tags': {} };
  await plan(root, [], { lookup, packer: fakePack });

  const peer = clonePeer();
  let attempts = 0;
  const waits = [];
  await assert.rejects(
    commit(root, {
      maxAttempts: 3,
      backoffMs: 5,
      wait: async ms => { waits.push(ms); },
      updateMarketIndex: dir => {
        attempts++;
        execFileSync(process.execPath, [join(dir, 'site/market.mjs')], { cwd: dir });
        writeFileSync(join(peer, `race-${attempts}.txt`), `attempt ${attempts}\n`);
        gitExec(peer, ['add', `race-${attempts}.txt`]);
        gitExec(peer, ['commit', '-m', `Concurrent race ${attempts}`]);
        gitExec(peer, ['push', 'origin', 'main']);
      },
    }),
    /after 3 attempts due to concurrent updates.*\.artifacts\/npm-release\/ has been preserved/is,
  );

  assert.equal(attempts, 3);
  assert.deepEqual(waits, [5, 10]);
  assert.ok(existsSync(join(root, '.artifacts/npm-release/plan.json')));
});

test('npm-publish workflow step 3 fast-forwards bot-only metadata commits and skips newer human commits', t => {
  const workflowPath = fileURLToPath(new URL('../.github/workflows/npm-publish.yml', import.meta.url));
  const workflow = readFileSync(workflowPath, 'utf8');
  const match = workflow.match(/- name: Skip superseded source\n\s+id: source\n\s+run: \|\n((?:[ \t]{10}.*\n?)+)/);
  assert.ok(match, 'Expected Skip superseded source step in npm-publish.yml');
  const stepScript = match[1].replace(/^ {10}/gm, '');

  const runStep = (cwd) => {
    const outFile = join(cwd, '.github-output.tmp');
    writeFileSync(outFile, '');
    execFileSync('bash', ['-euo', 'pipefail', '-c', stepScript], {
      cwd,
      env: { ...process.env, GITHUB_OUTPUT: outFile },
      encoding: 'utf8',
    });
    const output = readFileSync(outFile, 'utf8');
    rmSync(outFile, { force: true });
    return output;
  };

  // Case 1: origin/main is ahead only by github-actions[bot] release-metadata commits -> fast-forward and run.
  const { root: rootBot, bare: bareBot, clonePeer: clonePeerBot } = createRemoteFixture(t);
  const botPeer = clonePeerBot();
  gitExec(botPeer, ['config', 'user.name', 'github-actions[bot]']);
  gitExec(botPeer, ['config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com']);
  for (let i = 1; i <= 2; i++) {
    writeFileSync(join(botPeer, 'index.json'), JSON.stringify({ plugins: [], rev: i }) + '\n');
    gitExec(botPeer, ['add', 'index.json']);
    gitExec(botPeer, ['commit', '-m', releaseCommitMessage]);
  }
  gitExec(botPeer, ['push', 'origin', 'main']);

  const botOutput = runStep(rootBot);
  assert.match(botOutput, /current=true/);
  assert.equal(gitExec(rootBot, ['rev-parse', 'HEAD']), gitExec(bareBot, ['rev-parse', 'main']));

  // Case 2: origin/main has a newer human commit -> skip without fast-forwarding.
  const { root: rootHuman, clonePeer: clonePeerHuman } = createRemoteFixture(t);
  const beforeSha = gitExec(rootHuman, ['rev-parse', 'HEAD']);
  const humanPeer = clonePeerHuman();
  writeFileSync(join(humanPeer, 'feature.txt'), 'human change\n');
  gitExec(humanPeer, ['add', 'feature.txt']);
  gitExec(humanPeer, ['commit', '-m', 'feat: human change']);
  gitExec(humanPeer, ['push', 'origin', 'main']);

  const humanOutput = runStep(rootHuman);
  assert.equal(humanOutput.trim(), '');
  assert.equal(gitExec(rootHuman, ['rev-parse', 'HEAD']), beforeSha);
});
