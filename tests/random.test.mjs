import assert from 'node:assert/strict';
import test from 'node:test';
import { derangement, randomBelow } from '../worker/random.ts';
import { eventInput, localToUtc } from '../worker/validation.ts';

test('derangements are complete bijections for every supported participant count', () => {
  for (let count = 2; count <= 50; count++) {
    const original = Array.from({ length: count }, (_, i) => i);
    for (let run = 0; run < 150; run++) {
      const result = derangement(original);
      assert.equal(result.length, count);
      assert.deepEqual(new Set(result), new Set(original));
      assert.ok(result.every((id, i) => id !== original[i]));
    }
  }
  assert.throws(() => derangement([1]), RangeError);
});

test('bounded sampling discards values in the biased tail', mock => {
  const values = [0xffffffff, 7];
  const draw = mock.mock.method(crypto, 'getRandomValues', array => {
    array[0] = values.shift();
    return array;
  });
  assert.equal(randomBelow(3), 1);
  assert.equal(draw.mock.callCount(), 2);
});

test('sampling produces all nine valid permutations for a group of four, including reciprocal pairs', () => {
  const outputs = new Set(Array.from({ length: 600 }, () => derangement([0, 1, 2, 3]).join('')));
  assert.equal(outputs.size, 9);
  assert.ok(outputs.has('1032'));
});

test('IANA conversion handles time zones, nonexistent time, repeated time and invalid dates', () => {
  assert.equal(localToUtc('2026-12-24T18:00', 'Europe/Warsaw'), Date.parse('2026-12-24T17:00Z'));
  assert.equal(localToUtc('2026-12-24T18:00', 'Asia/Kathmandu'), Date.parse('2026-12-24T12:15Z'));
  assert.throws(() => localToUtc('2027-03-28T02:30', 'Europe/Warsaw'), /nonexistentTime/);
  assert.throws(() => localToUtc('2027-10-31T02:30', 'Europe/Warsaw'), /ambiguousTime/);
  assert.throws(() => localToUtc('2027-10-03T02:10', 'Australia/Lord_Howe'), /nonexistentTime/);
  assert.throws(() => localToUtc('2027-04-04T01:40', 'Australia/Lord_Howe'), /ambiguousTime/);
  assert.throws(() => localToUtc('2027-02-29T13:00', 'UTC'), /invalidDate/);
  assert.throws(() => localToUtc('2027-12-24T18:00', 'America/Nowhere'), /invalidZone/);
});

test('money is stored exactly at the chosen currency scale', () => {
  const body = { title: 'Family', local: '2027-12-24T18:00', zone: 'UTC' };
  const max = Date.parse('2028-01-01T00:00Z');
  const now = Date.parse('2027-12-01T00:00Z');
  assert.equal(eventInput({ ...body, amount: '9,09', currency: 'PLN' }, max, now).budget, 909);
  assert.equal(eventInput({ ...body, amount: '9.001', currency: 'BHD' }, max, now).budget, 9001);
  assert.equal(eventInput({ ...body, amount: '9001', currency: 'JPY' }, max, now).budget, 9001);
  assert.throws(() => eventInput({ ...body, amount: '9.1', currency: 'JPY' }, max, now), /invalidBudget/);
});
