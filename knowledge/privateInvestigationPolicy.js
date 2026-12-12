import { createHash } from 'node:crypto';

import {
  buildEventResearchPlan,
  buildInspectionQueue,
  mergeEvidenceIntake
} from './eventEvidencePolicy.js';

import {
  buildPendingEvidenceDossier,
  chooseInspectionLinks
} from './investigationPolicy.js';

import {
  publicEvidenceURL
} from './sourceDiscoveryPolicy.js';

const hash = s =>
  createHash('sha256').update(s).digest('hex');

export function parseResearchCommand(text) {

  const m =
    /^research\s+(public|case|continue|analyze|evidence|report|remove-report|compare|items|relate|unlink|synthesize|synthesis-history|synthesis-read|synthesis-review|synthesis-delete):\s*(.*)$/is
      .exec(text.trim());

  if (!m) return null;

  const action = m[1].toLowerCase();
  const value = m[2].normalize('NFKC').trim();

  if (action === 'public') {

    if (
      value.length < 3 ||
      value.length > 160 ||
      /[\p{Cc}]/u.test(value) ||
      !buildEventResearchPlan(value).length
    ) {
      throw Error('Invalid public topic');
    }

  } else if (action === 'synthesize') {

    if (!/^[a-f0-9]{24}\/send-to-gemini(?:-and-retain)?$/.test(value)) {
      throw Error('Explicit synthesis consent required');
    }

  } else if (action === 'synthesis-review') {

    if(!/^[a-f0-9]{24}\/[a-f0-9]{24}\/[1-8]\/(needs_review|supported_for_review|disputed|rejected)$/.test(value)) {
      throw Error('Invalid draft review');
    }

  } else if (['synthesis-read','synthesis-delete'].includes(action)) {

    if(!/^[a-f0-9]{24}\/[a-f0-9]{24}$/.test(value)) {
      throw Error('Invalid draft ID');
    }

  } else if (action === 'items') {
    if (!/^[a-f0-9]{24}\/[1-9]\d?$/.test(value)) throw Error('Invalid page');

  } else if (action === 'relate') {
    if (!/^[a-f0-9]{24}\/[a-f0-9]{24}\/[a-f0-9]{24}\/(possible_support|possible_conflict|context_only|different_event|possible_cause)$/.test(value)) throw Error('Invalid relationship');

  } else if (action === 'unlink') {
    if (!/^[a-f0-9]{24}\/[a-f0-9]{24}\/[a-f0-9]{24}$/.test(value)) throw Error('Invalid relationship');

  } else if (['report', 'remove-report'].includes(action)) {

    if (!/^[a-f0-9]{24}\/[a-f0-9]{24}$/.test(value)) {
      throw Error('Invalid case/report ID');
    }

  } else if (!/^[a-f0-9]{24}$/.test(value)) {

    throw Error('Invalid case ID');

  }

  return { action, value };
}

export function newCase(owner, topic, now = Date.now()) {

  return {
    id: hash(
      JSON.stringify([owner, topic.toLowerCase()])
    ).slice(0, 24),

    topic,
    createdAt: now,
    updatedAt: now,
    pass: 0,

    candidates: [],
    snapshots: [],
    attempts: [],
    related: [],
    media: [],

    verified: false,
    sharedRetrievalAllowed: false,
    schemaVersion: 1
  };
}

export function nextDimension(c) {

  const plan = buildEventResearchPlan(c.topic);

  return plan[c.pass % plan.length];
}

export async function collectCase(
  c,
  { discover, inspect, available = async urls => urls, now = Date.now }
) {

  const dimension = nextDimension(c);

  const found = await discover(dimension.query);

  const candidates = [
    ...new Map(
      [...c.candidates, ...found]
        .filter(x =>
          publicEvidenceURL(x?.url) === x?.url &&
          x?.url
        )
        .map(x => [
          x.url,
          {
            url: x.url,
            title: String(x.title || '').slice(0, 500)
          }
        ])
    ).values()
  ].slice(-24);

  const queue = buildInspectionQueue(
    null,
    [
      ...candidates.slice(0, -8).map(x => x.url),
      ...c.related.map(x => x.url)
    ],
    [],
    [],
    candidates.slice(-8)
  ).filter(publicEvidenceURL);

  const mediaType = url =>
    /\.pdf$/i.test(new URL(url).pathname)
      ? 'document'
      : /\.(mp4|mov|webm)$/i.test(new URL(url).pathname)
        ? 'video'
        : null;

  const directMedia = queue
    .filter(url => mediaType(url))
    .map(url => ({
      url,
      fromURL: url,
      type: mediaType(url),
      verified: false,
      inspected: false,
      reviewStatus: 'pending'
    }));

  const possible = chooseInspectionLinks(
    queue.filter(url => !mediaType(url)),
    c.snapshots,
    c.attempts,
    12
  );

  let eligible = possible;

  try {

    const allowed =
      new Set(await available(possible));

    eligible = possible.filter(
      url=>allowed.has(url)
    );

  } catch {

    // Advisory only. The actual fetch still
    // enforces the transactional source ledger.

  }

  const links = chooseInspectionLinks(
    eligible,c.snapshots,c.attempts,2
  );

  const results = await Promise.allSettled(
    links.map(url => inspect(url, c.topic))
  );

  const pages = results.flatMap((r, i) =>
    r.status === 'fulfilled' &&
    r.value?.url === links[i]
      ? [r.value]
      : []
  );

  const mergeLeads = (old, fresh) => [
    ...new Map(
      [...old, ...fresh]
        .filter(x =>
          x &&
          publicEvidenceURL(x.url) &&
          publicEvidenceURL(x.fromURL)
        )
        .map(x => [x.url, x])
    ).values()
  ].slice(-12);

  const related = mergeLeads(
    c.related,
    pages.flatMap(p => p.relatedLeads || [])
  );

  const media = mergeLeads(
    c.media,
    [
      ...directMedia,
      ...pages.flatMap(p => p.mediaLeads || [])
    ]
  ).filter(x =>
    ['video', 'document'].includes(x.type)
  );

  const snapshots = mergeEvidenceIntake(
    c.snapshots,
    pages.filter(p => p.excerpt)
  );

  const attempts = [
    ...c.attempts,
    ...results.map((r, i) => ({
      url: links[i],
      at: now(),

      status: r.status === 'fulfilled'
        ? (
            r.value?.excerpt
              ? 'excerpt_obtained'
              : r.value
                ? 'leads_obtained'
                : 'no_usable_excerpt'
          )
        : (
            r.reason?.code === 'SOURCE_LIMIT'
              ? 'source_limit'
              : r.reason?.code === 'MEDIA_REVIEW'
                ? 'media_review_required'
                : Number.isInteger(r.reason?.status)
                  ? 'http_' + r.reason.status
                  : 'unavailable'
          )
    }))
  ].slice(-64);

  return {
    ...c,
    candidates,
    snapshots,
    attempts,
    related,
    media,
    pass: c.pass + 1,
    updatedAt: now(),
    lastDimension: dimension.dimension
  };
}

export function caseReport(c, status = 'saved') {

  const d = buildPendingEvidenceDossier(
    c.topic,
    c.snapshots,
    c.media
  );

  return [
    `Investigation ${c.id}`,
    `Topic: ${c.topic}`,
    `Status: ${status}`,
    `Research passes: ${c.pass}; next: ${nextDimension(c).dimension}`,

    `Source leads: ${c.candidates.length}; retained excerpts: ${d.sourceCount}; media leads: ${c.media.length}`,

    'All retained excerpts are pending review. No event identity or causation established; no footage inspected by web intake; private media reports are separate.',

    ...c.snapshots.slice(-3).map(s =>
      `Unreviewed excerpt: ${s.excerpt.slice(0,500)}\nSource: ${s.url}`
    ),

    ...c.media.slice(-3).map(s =>
      `Uninspected ${s.type}: ${s.url}`
    ),

    ...c.candidates.slice(-3).map(s =>
      `Lead: ${s.title} — ${s.url}`
    ),

    `Resume: research continue: ${c.id}`,

    `Reviewed analysis: research analyze: ${c.id}`,
    `Private media reports: research evidence: ${c.id}`,
    `Compare evidence: research compare: ${c.id}`,
    `Optional Gemini processing of private evidence: research synthesize: ${c.id}/send-to-gemini`,

    `Optional private retention: research synthesize: ${c.id}/send-to-gemini-and-retain`,

    `Reasoning history: research synthesis-history: ${c.id}`

  ].join('\n');
}