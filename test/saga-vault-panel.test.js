import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import run from '../lib/tasks/saga-executor.js';
import { testnetEvidence } from '../lib/testnet-report.js';
import { vaultSagaView } from '../public/js/panels/testnet.js';

// A report written by scripts/testnet-vault-saga.mjs when it ran against a LOCAL chain with id 688689 (not Atlantic), kept
// only to prove the page and the verifier understand the report's shape. The live Atlantic report is
// reports/testnet-vault-saga.json, written by a real run.
const fixture = JSON.parse(readFileSync(new URL('./support/vault-saga-local-fixture.json', import.meta.url), 'utf8'));

// A chain that agrees with every recorded transaction.
const honest = async (method, params) => {
  const tx = fixture.transactions.find((t) => t.hash === params?.[0]);
  if (method === 'eth_blockNumber') return '0x100';
  if (method === 'eth_getBalance') return '0x1';
  if (method === 'eth_getTransactionReceipt') return { status: tx.status === 'success' ? '0x1' : '0x0', gasUsed: '0x' + tx.gasUsed.toString(16), blockNumber: '0x' + tx.blockNumber.toString(16), from: tx.from, to: tx.to ?? null, contractAddress: tx.contractAddress ?? null };
  if (method === 'eth_getTransactionByHash') return { value: '0x0' };
  throw new Error(`unexpected ${method}`);
};

test('the vault saga report has the shape the verifier and the page need: every transaction is verifiable', async () => {
  const ev = await testnetEvidence({ report: fixture, rpc: honest, now: () => 0 });
  assert.equal(ev.verification.verifiedCount, fixture.transactions.length);
  assert.equal(fixture.summary.passed, fixture.summary.checks);
  const [success, failure] = fixture.scenarios;
  assert.equal(success.status, 'completed');
  assert.equal(failure.status, 'compensated');
  assert.deepEqual(failure.transactions.map((t) => t.tag), ['approve', 'deposit', 'transfer to zero address (forced failure)', 'redeem', 'revoke approval']);
  assert.equal(failure.transactions.find((t) => t.tag.includes('forced failure')).status, 'reverted');
});

test('the page view lists every transaction with a link, the forced failure, and the setup deploys', async () => {
  const ev = await testnetEvidence({ report: fixture, rpc: honest, now: () => 0 });
  const html = vaultSagaView(fixture, ev.verification);
  for (const t of fixture.transactions) assert.ok(html.includes(t.hash), `missing ${t.hash}`);
  assert.match(html, /deploy TestUSDC/);
  assert.match(html, /deploy TestVault/);
  assert.match(html, /transfer to zero address \(forced failure\)/);
  assert.match(html, /9 of 9 checks passed/);
  assert.match(html, /No fault is injected/);
  assert.doesNotMatch(html, /✗/); // every hash verified, every check passed
});

test('the page view marks a transaction the chain disagrees with', async () => {
  const lie = async (method, params) => { const r = await honest(method, params); return method === 'eth_getTransactionReceipt' && params[0] === fixture.scenarios[0].transactions[1].hash ? { ...r, status: '0x0' } : r; };
  const ev = await testnetEvidence({ report: fixture, rpc: lie, now: () => 0 });
  assert.equal(ev.verification.verifiedCount, fixture.transactions.length - 1);
  assert.match(vaultSagaView(fixture, ev.verification), /✗/);
});

test('real=testnet-vault says plainly that nothing is recorded until a real Atlantic run writes the report', async (t) => {
  if (existsSync(new URL('../reports/testnet-vault-saga.json', import.meta.url))) return t.skip('the live report exists');
  await assert.rejects(run({ q: { real: 'testnet-vault' } }), /has not been recorded on Atlantic yet/);
});
