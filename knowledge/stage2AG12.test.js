
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseResearchCommand
} from './privateInvestigationPolicy.js';

import {
  prepareEvidence,
  validateReport
} from './multimodalEvidence.js';

import {
  caseMediaRequest,
  caseMediaID,
  makeCaseMediaEntry,
  addCaseMedia,
  caseMediaReply,
  MAX_CASE_REPORTS
} from './caseMediaPolicy.js';

const id = 'a'.repeat(24);
const rid = 'b'.repeat(24);

const input = prepareEvidence({
  consent:true,
  text:'What is visible?',
  files:[{
    name:'report.pdf',
    mimeType:'application/pdf',
    data:Buffer.from('%PDF-example').toString('base64')
  }]
});

const report = validateReport(input,{
  observations:[{
    sourceId:'E1',
    locator:'page 1',
    kind:'reported',
    detail:'Example statement'
  }],
  interpretations:[],
  contradictions:[],
  missing:[],
  limitations:[]
},'test-model');

test('case retention is explicit and rejects malformed case identifiers',()=>{

  assert.equal(
    caseMediaRequest({consent:true}),
    null
  );

  assert.equal(
    caseMediaRequest({
      caseId:id,
      retainReport:true,
      consent:true
    }),
    id
  );

  assert.throws(()=>caseMediaRequest({
    caseId:id,
    consent:true
  }));

  assert.throws(()=>caseMediaRequest({
    caseId:'../x',
    retainReport:true,
    consent:true
  }));

  assert.throws(()=>caseMediaRequest({
    caseId:id,
    retainReport:true,
    consent:false
  }));
});

test('only explicit valid report commands are accepted',()=>{

  assert.deepEqual(
    parseResearchCommand('research evidence: '+id),
    {action:'evidence',value:id}
  );

  assert.equal(
    parseResearchCommand(
      'research report: '+id+'/'+rid
    ).value,
    id+'/'+rid
  );

  assert.equal(
    parseResearchCommand(
      'research remove-report: '+id+'/'+rid
    ).action,
    'remove-report'
  );

  assert.throws(()=>
    parseResearchCommand('research report: '+id)
  );

  assert.throws(()=>
    parseResearchCommand(
      'research remove-report: '+id+'/../x'
    )
  );
});

test('validated report retains provenance but not original bytes or authorization',()=>{

  const entry=makeCaseMediaEntry({
    ...report,
    data:input.files[0].data
  });

  assert.equal(
    entry.id,
    caseMediaID(
      input.question,
      input.files.map(f=>f.source)
    )
  );

  assert.equal(
    entry.report.sources[0].sha256,
    input.files[0].source.sha256
  );

  assert.equal(entry.verified,false);
  assert.equal(entry.sharedRetrievalAllowed,false);
  assert.equal(entry.aiProcessingAllowed,false);

  assert.ok(
    !JSON.stringify(entry).includes(
      input.files[0].data
    )
  );

  assert.match(
    caseMediaReply(entry),
    /NOT VERIFIED FINDINGS/
  );

  assert.throws(()=>makeCaseMediaEntry({
    ...report,
    status:'verified'
  }));
});

test('identical report is reused and new reports obey the archive cap',()=>{

  const entry=makeCaseMediaEntry(report);

  const first=addCaseMedia([],entry);

  const again=addCaseMedia(
    first.entries,entry
  );

  assert.equal(again.entries.length,1);
  assert.equal(again.reused,true);

  const full=Array.from(
    {length:MAX_CASE_REPORTS},
    (_,i)=>({...entry,id:String(i)})
  );

  assert.throws(()=>addCaseMedia(full,entry));
});
