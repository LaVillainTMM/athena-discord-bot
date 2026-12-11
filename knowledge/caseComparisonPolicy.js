
import { createHash } from 'node:crypto';
import { publicEvidenceURL } from './sourceDiscoveryPolicy.js';

const hash = s =>
  createHash('sha256').update(s).digest('hex');

const id = fields =>
  hash(JSON.stringify(fields)).slice(0,24);

const labels = new Set([
  'possible_support',
  'possible_conflict',
  'context_only',
  'different_event',
  'possible_cause'
]);

const stop = new Set(
  'the a an of in on at and or to for is was were be been by from with as it that this after before'.split(' ')
);

const tokens = s => new Set(
  (s.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[])
    .filter(t=>t.length>2&&!stop.has(t))
);

// Build a unified index without upgrading the
// verification or authorization of any evidence.

export function comparisonItems(c, entries) {

  const out = new Map();

  for (const s of c.snapshots.slice(-12)) {

    if (
      typeof s.excerpt !== 'string' ||
      !s.excerpt.trim() ||
      hash(s.excerpt) !== s.excerptHash ||
      !publicEvidenceURL(s.url)
    ) continue;

    const key = id([
      'web',
      s.url,
      s.excerptHash
    ]);

    out.set(key,{
      id:key,
      kind:'web excerpt',
      source:s.url,
      locator:'retained excerpt',
      origin:'web:'+new URL(s.url).hostname.replace(/^www\./,''),
      digest:s.excerptHash,
      detail:s.excerpt
    });
  }

  for (const e of entries.slice(0,8)) {

    if (
      e.report?.status !== 'provisional_unreviewed' ||
      e.verified !== false
    ) continue;

    for (const o of e.report.observations.slice(0,16)) {

      const s = e.report.sources.find(
        x=>x.id===o.sourceId
      );

      if (
        !s ||
        !/^[a-f0-9]{64}$/.test(s.sha256) ||
        typeof o.detail !== 'string'
      ) continue;

      const key = id([
        'media',
        e.id,
        s.sha256,
        o.id,
        o.locator,
        o.kind,
        o.detail
      ]);

      out.set(key,{
        id:key,
        kind:'model '+o.kind,
        source:s.name,
        locator:o.locator,
        origin:'file:'+s.sha256,
        digest:hash(o.detail),
        detail:o.detail
      });
    }
  }

  return [...out.values()];
}

// Candidate generation only.
// Similar wording does not establish agreement,
// independence, event identity or causation.

export function candidatePairs(items) {

  const ts = items.map(x=>tokens(x.detail));
  const pairs = [];

  for(let i=0;i<items.length;i++) {

    for(let j=i+1;j<items.length;j++) {

      const a=items[i], b=items[j];

      if (
        a.origin===b.origin ||
        a.digest===b.digest
      ) continue;

      const shared = [...ts[i]]
        .filter(t=>ts[j].has(t)).length;

      const score = shared / (
        ts[i].size+ts[j].size-shared||1
      );

      if(shared>=3 && score>=0.2) {

        pairs.push({
          a:a.id,
          b:b.id,
          score
        });
      }
    }
  }

  return pairs.sort(
    (a,b)=>
      b.score-a.score ||
      a.a.localeCompare(b.a) ||
      a.b.localeCompare(b.b)
  ).slice(0,8);
}

// Annotations referencing revised, removed or
// unavailable evidence are excluded from use.

export function liveRelations(items, saved) {

  const ids = new Set(
    items.map(x=>x.id)
  );

  return (Array.isArray(saved)?saved:[])
    .filter(r=>
      r.a!==r.b &&
      ids.has(r.a) &&
      ids.has(r.b) &&
      labels.has(r.label)
    ).slice(0,32);
}

const pairKey = (a,b) =>
  [a,b].sort().join('/');

const describe = x =>
  `${x.id} | ${x.kind} | ${x.source} | ${x.locator}\n${x.detail.slice(0,350)}`;

const notice =
  'All items and owner relationship labels are provisional. Text similarity, different files or hosts do not prove independent origin, event identity, contradiction or causation.';

export function compareCase(
  c,
  entries,
  saved,
  command,
  now=Date.now()
) {

  const items = comparisonItems(c,entries);

  const relations = liveRelations(
    items,saved
  );

  const [caseId,a,b,label] =
    command.value.split('/');

  const byId = new Map(
    items.map(x=>[x.id,x])
  );

  // Paginated evidence references.

  if(command.action==='items') {

    const page=Number(a);
    const size=8;

    const pages=Math.max(
      1,
      Math.ceil(items.length/size)
    );

    if(page>pages) {

      return {
        reply:`Page unavailable. Total pages: ${pages}.`
      };
    }

    return {
      reply:[
        `Case ${caseId}: evidence page ${page}/${pages}`,
        notice,

        ...items
          .slice((page-1)*size,page*size)
          .map(describe)

      ].join('\n\n')
    };
  }

  // Present candidate relationships and
  // existing owner annotations.

  if(command.action==='compare') {

    return {
      reply:[
        `Case ${caseId}: ${items.length} retained evidence items`,

        notice,

        'Possible review pairs (lexical overlap only):',

        ...candidatePairs(items).map(p=>
          `${p.a} / ${p.b}\n${byId.get(p.a).detail.slice(0,120)}\n${byId.get(p.b).detail.slice(0,120)}`
        ),

        'Owner annotations (not verified findings):',

        ...relations.map(r=>
          `${r.a} / ${r.b}: ${r.label}`
        ),

        `List full item references: research items: ${caseId}/1`,

        `Label: research relate: ${caseId}/ITEM_A/ITEM_B/possible_support`,

        'Allowed labels: '+[...labels].join(', '),

        'For possible_cause, ITEM_A is the proposed cause and ITEM_B the proposed effect.',

        'Check original records, dates, vehicle identity and alternative explanations before drawing conclusions.'

      ].join('\n')
    };
  }

  if (
    !byId.has(a) ||
    !byId.has(b) ||
    a===b
  ) {

    return {
      reply:'Distinct current evidence items required.'
    };
  }

  const next=relations.filter(
    r=>pairKey(r.a,r.b)!==pairKey(a,b)
  );

  if(command.action==='unlink') {

    return {
      relations:next,
      reply:'Relationship annotation removed.'
    };
  }

  if (
    command.action!=='relate' ||
    !labels.has(label)
  ) {
    throw Error('Invalid comparison command');
  }

  if(next.length>=32) {

    return {
      reply:'Relationship limit reached; remove an annotation first.'
    };
  }

  next.push({
    a,b,label,
    updatedAt:now
  });

  return {
    relations:next,
    reply:`Owner annotation saved: ${label}. ${notice}`
  };
}
