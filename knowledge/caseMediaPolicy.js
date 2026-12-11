
import { createHash } from 'node:crypto';
import { formatReport } from './multimodalEvidence.js';

export const MAX_CASE_REPORTS = 8;

const idPattern = /^[a-f0-9]{24}$/;

const hash = value =>
  createHash('sha256').update(value).digest('hex');

export function caseMediaRequest(body) {

  if (
    body?.caseId === undefined &&
    body?.retainReport === undefined
  ) return null;

  if (
    body.consent !== true ||
    body.retainReport !== true ||
    typeof body.caseId !== 'string' ||
    !idPattern.test(body.caseId)
  ) {
    throw Error('Explicit case and retention consent required');
  }

  return body.caseId;
}

export function caseMediaID(question, sources) {

  return hash(
    JSON.stringify([
      question,
      sources.map(s => s.sha256)
    ])
  ).slice(0,24);
}

// Only accept a server-validated report.
// Original attachment bytes are not retained.

export function makeCaseMediaEntry(report) {

  if (report?.status !== 'provisional_unreviewed') {
    throw Error('Invalid report');
  }

  const {
    version,
    status,
    model,
    createdAt,
    question,
    observations,
    interpretations,
    contradictions,
    missing,
    limitations,
    notice
  } = report;

  const sources = report.sources.map(
    ({id,name,mimeType,bytes,sha256}) => ({
      id,name,mimeType,bytes,sha256
    })
  );

  const clean = {
    version,status,model,createdAt,question,
    sources,observations,interpretations,
    contradictions,missing,limitations,notice
  };

  const entry = {
    id: caseMediaID(question,sources),
    report: clean,
    verified: false,
    sharedRetrievalAllowed: false,
    aiProcessingAllowed: false
  };

  if (
    Buffer.byteLength(JSON.stringify(entry)) > 60000
  ) {
    throw Error('Report too large');
  }

  return entry;
}

export function addCaseMedia(entries, entry) {

  const existing =
    entries.find(x => x.id === entry.id);

  if (existing) {
    return {
      entries,
      entry: existing,
      reused: true
    };
  }

  if (entries.length >= MAX_CASE_REPORTS) {
    throw Error('Case report limit reached');
  }

  return {
    entries: [...entries,entry],
    entry,
    reused: false
  };
}

export function caseMediaReply(entry) {

  return `Report ${entry.id}\n` +
    'Private case archive; provisional, not independently verified.\n' +
    formatReport(entry.report);
}
