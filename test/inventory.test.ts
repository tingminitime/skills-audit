import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { groupInstalled, localUnauditedReason } from '../src/inventory.ts';
import { installed } from './helpers.ts';

describe('groupInstalled', () => {
  it('uses renamedFrom as the audit slug', () => {
    const [target] = groupInstalled([installed({ name: 'my-pdf', renamedFrom: 'pdf', source: 'acme/skills' })]);
    assert.equal(target?.name, 'my-pdf');
    assert.equal(target?.auditSlug, 'pdf');
  });

  it('merges the same skill across scopes, even under another installed name', () => {
    const targets = groupInstalled([
      installed({ name: 'my-pdf', renamedFrom: 'pdf', source: 'acme/skills', scope: 'project' }),
      installed({ name: 'pdf', source: 'acme/skills', scope: 'global' }),
    ]);
    assert.equal(targets.length, 1);
    assert.deepEqual(targets[0]?.scopes, ['global', 'project']);
    assert.deepEqual(targets[0]?.names, ['my-pdf', 'pdf']);
  });

  it('keeps same-named skills from different sources apart', () => {
    const targets = groupInstalled([
      installed({ name: 'pdf', source: 'acme/skills' }),
      installed({ name: 'pdf', source: 'other/skills' }),
    ]);
    assert.deepEqual(targets.map((t) => t.source), ['acme/skills', 'other/skills']);
  });

  it('reports missing when any installation is missing', () => {
    const [target] = groupInstalled([
      installed({ name: 'pdf', source: 'acme/skills', scope: 'global' }),
      installed({ name: 'pdf', source: 'acme/skills', scope: 'project', status: 'missing', agents: [] }),
    ]);
    assert.equal(target?.status, 'missing');
  });

  it('never merges untracked skills', () => {
    const targets = groupInstalled([
      installed({ name: 'notes', scope: 'global' }),
      installed({ name: 'notes', scope: 'project' }),
    ]);
    assert.equal(targets.length, 2);
  });
});

describe('localUnauditedReason', () => {
  it('flags untracked and non-GitHub sources', () => {
    const [untracked, git, local, github] = groupInstalled([
      installed({ name: 'a' }),
      installed({ name: 'b', source: 'git@github.com:acme/skills.git', sourceType: 'git' }),
      installed({ name: 'c', source: './skills', sourceType: 'local' }),
      installed({ name: 'd', source: 'acme/skills' }),
    ]);
    assert.equal(localUnauditedReason(untracked!)?.reason, 'untracked');
    assert.deepEqual(localUnauditedReason(git!), { reason: 'non-github', detail: 'source type: git' });
    assert.deepEqual(localUnauditedReason(local!), { reason: 'non-github', detail: 'source type: local' });
    assert.equal(localUnauditedReason(github!), null);
  });
});
