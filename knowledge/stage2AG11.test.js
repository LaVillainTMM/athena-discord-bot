import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import {
  parseResearchCommand,
  newCase,
  nextDimension,
  collectCase,
  caseReport
} from './privateInvestigationPolicy.js';

const topic = 'Idaho crash 2026 December 1';

const url = 'https://isp.idaho.gov/report';

const excerpt =
  'Idaho police reported a crash after a lane change.';

const digest = createHash('sha256')
  .update(excerpt)
  .digest('hex');

test('only explicit research commands trigger the workflow', () => {

  assert.equal(
    parseResearchCommand('What happened in Idaho?'),
    null
  );

  assert.equal(
    parseResearchCommand(
      'research public: ' + topic
    ).value,
    topic
  );

  assert.throws(() =>
    parseResearchCommand('research case: invalid')
  );
});

test('owner-scoped stable IDs and dimension rotation', () => {

  const c = newCase('a', topic);

  assert.equal(
    c.id,
    newCase('a', topic).id
  );

  assert.notEqual(
    c.id,
    newCase('b', topic).id
  );

  assert.equal(
    nextDimension(c).dimension,
    'general_coverage'
  );

  assert.equal(
    nextDimension({
      ...c,
      pass: 3
    }).dimension,
    'technical_context'
  );
});

test('collection retains bounded pending evidence, rejects unlisted hosts and rotates', async () => {

  const c = await collectCase(
    newCase('a', topic),
    {
      discover: async () => [
        { url, title: 'Report' },
        { url: 'https://example.com/x' }
      ],

      inspect: async u => {

        assert.equal(u, url);

        return {
          url: u,
          excerpt,
          excerptHash: digest,
          kind: 'public_text_excerpt'
        };
      }
    }
  );

  assert.equal(c.pass, 1);
  assert.equal(c.candidates.length, 1);
  assert.equal(c.snapshots.length, 1);
  assert.equal(c.snapshots[0].verified, false);

  assert.equal(
    c.snapshots[0].sharedRetrievalAllowed,
    false
  );

  assert.match(
    caseReport(c),
    /No event identity or causation established/
  );
});

test('failed source inspection cannot become evidence', async () => {

  const c = await collectCase(
    newCase('a', topic),
    {
      discover: async () => [{ url }],

      inspect: async () => {
        throw Error('failed');
      }
    }
  );

  assert.equal(c.snapshots.length, 0);

  assert.equal(
    c.attempts[0].status,
    'unavailable'
  );
});

test('provider failure does not advance the case', async () => {

  const c = newCase('a', topic);

  await assert.rejects(
    collectCase(c, {
      discover: async () => {
        throw Error('offline');
      },

      inspect: async () => null
    })
  );

  assert.equal(c.pass, 0);
});

test('direct PDF and video links stay uninspected', async () => {

  const pdf =
    'https://isp.idaho.gov/report.pdf';

  const c = await collectCase(
    newCase('a', topic),
    {
      discover: async () => [
        { url: pdf }
      ],

      inspect: async () => {
        throw Error('must not inspect');
      }
    }
  );

  assert.equal(c.attempts.length, 0);
  assert.equal(c.media[0].type, 'document');
  assert.equal(c.media[0].inspected, false);
});