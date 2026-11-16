const fs = require('node:fs');
const path = require('node:path');
const { LIMITS, fail, hash, id, now, json, revision, boundedText, checkAbort, managedImages } = require('./contracts');
const { ensureKnowledgeSchema } = require('./schema');
const { putBlob, readBlob, objectPath, addRef, readyBlob, previewAsset, listAssets, authorizeAsset } = require('./assetStore');
const { documentIr, sliceBlocks } = require('./documentIr');
const { semanticSplitPlan } = require('./semanticSplitPlanner');
const { composeWikis } = require('./wikiComposer');
const { createGenerationActivity } = require('./generationActivity');
const { sourceRanges, sourceText } = require('./sourceRanges');
const { AUTO_WIKI_TARGET_TOKENS, automaticWikiSizing } = require('./autoWikiPolicy');
const { analyzeImages, withImageDescriptions, planningDescriptions, fitGeneratedSections } = require('./imageAnalysis');
const { validateDraft, itemReviewHash } = require('./coverageValidator');
const { createProcessRpc } = require('./processRpc');
const wiki = require('../wikiStore');
const store = wiki.knowledgeStoreInternals;

async function createImportService(root, config: any = {}, dependencies: any = {}) {
  const db = store.openWikiDb(root, config);
  db.pragma('synchronous = FULL');
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='knowledge_schema_migrations'").get()) {
    const backup = path.join(root, 'backups');
    fs.mkdirSync(backup, {recursive: true});
    await db.backup(path.join(backup, 'before-knowledge-v1-' + Date.now() + '.sqlite'));
  }
  ensureKnowledgeSchema(db);
  const owner = id('worker');
  const lease = db.transaction(() => {
    const old = db.prepare("SELECT * FROM wiki_import_lease WHERE name='writer'").get();
    if (old && old.until_ms > Date.now()) fail('knowledge_writer_busy');
    const epoch = (old?.epoch || 0) + 1;
    db.prepare("INSERT OR REPLACE INTO wiki_import_lease VALUES('writer',?,?,?)").run(owner, epoch, Date.now() + LIMITS.leaseMs);
    db.prepare("UPDATE wiki_import_sessions SET state='paused',error_code='knowledge_interrupted',updated_at=? WHERE state IN ('extracting','planning','applying')").run(now());
    return epoch;
  }).immediate();
  const controllers = new Map<string, AbortController>();
  const reviewControllers = new Map<string, AbortController>();
  const settlements = new Set<Promise<void>>();
  function trackSettlement() {
    let finish;
    const settled=new Promise<void>(resolve=>{finish=resolve;});
    settlements.add(settled);
    return ()=>{settlements.delete(settled);finish();};
  }
  const stagingRequests = new Map();
  const progress = new Map();
  const activity = new Map();
  function savedActivity(sessionId) {
    return json(db.prepare("SELECT result_json FROM wiki_import_steps WHERE session_id=? AND step_key='generation-activity' AND input_hash='v1'").get(sessionId)?.result_json);
  }
  const maxChars = Math.max(1000, Math.min(200000, Number(config.wiki?.maxWikiPageChars || config.maxWikiPageChars || 40000)));
  const imageRequestBytes = Number((config.wiki || config).imageAnalysisMaxRequestBytes || 4 * 1024 * 1024);
  const importIr = (body) => documentIr(body, {splitLongProse:true,maxBytes:AUTO_WIKI_TARGET_TOKENS * 3,maxChars});
  function sourceContext(doc) {
    return {title:doc.title,tags:json(doc.tags_json,[])};
  }
  function collectionPath(value) {
    const target = boundedText(String(value || '').trim().replaceAll('\\', '/').replace(/\/+$/g, ''), 400, 'collection_path');
    if (target && ((target !== 'wiki' && !target.startsWith('wiki/')) || target.includes('\0') || target.endsWith('.md')
      || target.split('/').some((part) => !part || part === '.' || part === '..'))) fail('knowledge_invalid_collection_path');
    return target;
  }
  function checkSource(session, contextHash = '') {
    const snapshot = db.prepare('SELECT * FROM wiki_source_snapshots WHERE id=?').get(session.snapshot_id);
    if (!snapshot) fail('knowledge_snapshot_missing');
    const input = json(session.input_json, {});
    if (input.wikiOnly && !snapshot.source_doc_id) {
      const source = {id: null, path: '', title: input.title, tags_json: JSON.stringify(input.tags || []),
        source_revision: snapshot.source_revision, content_hash: snapshot.source_content_hash};
      if (contextHash && hash(JSON.stringify(sourceContext(source))) !== contextHash) fail('knowledge_source_changed');
      return source;
    }
    const doc = store.getDocById(db,snapshot.source_doc_id || '');
    if (!doc || doc.layer !== 'raw' || doc.source_revision !== snapshot.source_revision || doc.content_hash !== snapshot.source_content_hash ||
        (contextHash && hash(JSON.stringify(sourceContext(doc))) !== contextHash)) fail('knowledge_source_changed');
    return doc;
  }
  let stopped = false;
  let parserBusy = false;
  const heartbeat = setInterval(() => {
    try {
      const result = db.prepare("UPDATE wiki_import_lease SET until_ms=? WHERE name='writer' AND owner=? AND epoch=?")
        .run(Date.now() + LIMITS.leaseMs, owner, lease);
      if (!result.changes) { stopped = true; for (const controller of controllers.values()) controller.abort(); }
    } catch { for (const controller of controllers.values()) controller.abort(); }
  }, 5000);
  heartbeat.unref();
  function fence() {
    if (stopped) fail('knowledge_service_stopped');
    const row = db.prepare("SELECT * FROM wiki_import_lease WHERE name='writer'").get();
    if (!row || row.owner !== owner || row.epoch !== lease || row.until_ms <= Date.now()) fail('knowledge_writer_lease_lost');
  }
  function transaction(fn) { return db.transaction(() => { fence(); return fn(); }).immediate(); }
  function row(sessionId) {
    const value = db.prepare('SELECT * FROM wiki_import_sessions WHERE id=?').get(String(sessionId || ''));
    if (!value) fail('knowledge_session_not_found');
    return value;
  }
  function update(sessionId, patch) {
    const allowed = ['state','phase','revision','cancel_requested','draft_json','error_code','receipt_json','source_doc_id','snapshot_id','change_set_id'];
    const keys = Object.keys(patch);
    if (keys.some((key) => !allowed.includes(key))) fail('knowledge_invalid_session_patch');
    db.prepare('UPDATE wiki_import_sessions SET ' + keys.map((key) => key + '=?').join(',') + ',updated_at=? WHERE id=?').run(...keys.map((key) => patch[key]), now(), sessionId);
  }
  function publicSession(sessionId, includeActivity = true, summaryOnly = false) {
    const session = row(sessionId);
    const draft = summaryOnly ? undefined : json(session.draft_json, {});
    return {
      id: session.id, title: json(session.input_json, {}).title, state: session.state, phase: session.phase,
      original: json(session.input_json, {}).root, collectionPath: json(session.input_json, {}).collectionPath || '',
      wikiOnly: json(session.input_json, {}).wikiOnly === true,
      targetWiki: json(session.input_json, {}).targetWiki || null,
      importBatch: json(session.input_json, {}).importBatch || null,
      inputMetadata: {tags:json(session.input_json, {}).tags || [],summary:json(session.input_json, {}).summary || ''},
      revision: session.revision, sourceDocId: session.source_doc_id, snapshotId: session.snapshot_id, changeSetId: session.change_set_id,
      draft, error: session.error_code, receipt: json(session.receipt_json, {}), progress: progress.get(session.id) || null,
      completedCount:summaryOnly ? Number(db.prepare("SELECT json_array_length(draft_json,'$.completedWikis') AS n FROM wiki_import_sessions WHERE id=?").get(session.id)?.n || 0) : draft?.completedWikis?.length || 0,
      generationProgress:summaryOnly ? json(db.prepare("SELECT json_extract(draft_json,'$.generationProgress') AS progress FROM wiki_import_sessions WHERE id=?").get(session.id)?.progress,{}) : draft?.generationProgress || {},
      ...(includeActivity ? {activity: activity.get(session.id)?.snapshot() || savedActivity(session.id)} : {}),
      updatedAt: session.updated_at
    };
  }
  function sourceData(session) {
    const snapshot = db.prepare('SELECT * FROM wiki_source_snapshots WHERE id=?').get(session.snapshot_id);
    if (!snapshot) fail('knowledge_snapshot_missing');
    const body = readBlob(root, db, snapshot.canonical_blob_id, LIMITS.textBytes).toString('utf8');
    const ir = json(readBlob(root, db, snapshot.ir_blob_id, 32 * 1024 * 1024).toString('utf8'));
    if (!ir || hash(body) !== ir.canonicalHash) fail('knowledge_snapshot_corrupt');
    return {snapshot, body, ir};
  }
  function create(input) {
    fence();
    const targetCollection = collectionPath(input.collectionPath || 'wiki');
    if (!input.capture || !Array.isArray(input.attachments || [])) fail('knowledge_capture_required');
    if (/\.zip$/i.test(String(input.capture.name || ''))) fail('knowledge_archive_restore_required');
    const members = [input.capture, ...(input.attachments || []).map((a) => a.capture)];
    if (members.length > LIMITS.images + 1) fail('knowledge_image_count_limit');
    const metadata = members.map((capture) => {
      const bytes = fs.readFileSync(capture.file);
      if (bytes.length !== capture.size || bytes.length > LIMITS.documentBytes) fail('knowledge_capture_size_limit');
      return {name: capture.name, kind: capture.kind, blobId: putBlob(root, db, bytes), size: bytes.length,
        ...(capture.source ? {source: capture.source} : {})};
    });
    const title = boundedText(String(input.title || metadata[0].name.replace(/\.[^.]+$/, '') || '가져온 문서'), 600, 'title');
    const attachments = (input.attachments || []).map((a, index) => ({key: boundedText(String(a.key || ''), 2048, 'image_key'), ...metadata[index + 1]}));
    const captureWarnings: any[] = Array.isArray(input.captureWarnings) ? [...new Set(input.captureWarnings)] : [];
    if (captureWarnings.some((code) => !['clipboard_image_positions_unknown','clipboard_rtf_not_supported','clipboard_native_unavailable'].includes(code))) fail('knowledge_invalid_capture_warning');
    const data = {title, root: metadata[0], attachments, captureWarnings, wikiOnly:true,
      ...(input.importBatch ? {importBatch:require('./importSources').validateBatch(input.importBatch)} : {}),
      ...(targetCollection ? {collectionPath:targetCollection} : {})};
    if (!['pdf','docx','html','text','image'].includes(data.root.kind) ||
        attachments.some((attachment) => attachment.kind !== 'image' && !(attachment.kind === 'rtf' && attachment.key === 'clipboard-rtf') &&
          !(attachment.kind === 'text' && attachment.key === 'clipboard-text')) ||
        attachments.filter((attachment) => attachment.kind === 'rtf').length > 1 ||
        new Set(attachments.map((attachment) => attachment.key)).size !== attachments.length ||
        (attachments.length && data.root.kind !== 'html')) fail('knowledge_invalid_attachments');
    if (data.root.kind === 'html' && metadata.reduce((total, member) => total + member.size, 0) > LIMITS.clipboardBytes) fail('knowledge_clipboard_size_limit');
    const digest = hash(JSON.stringify(data));
    const requestId = boundedText(String(input.requestId || ''), 100, 'request_id');
    if (!requestId) fail('knowledge_request_id_required');
    return transaction(() => {
      const old = db.prepare('SELECT * FROM wiki_import_sessions WHERE request_id=?').get(requestId);
      if (old) { if (old.input_digest !== digest) fail('knowledge_request_conflict'); return publicSession(old.id); }
      const sessionId = id('import');
      db.prepare("INSERT INTO wiki_import_sessions(id,request_id,input_digest,state,input_json,created_at,updated_at) VALUES(?,?,?,'capturing',?,?,?)")
        .run(sessionId, requestId, digest, JSON.stringify(data), now(), now());
      metadata.forEach((member, index) => addRef(db, {session_id: sessionId}, member.blobId, 'original', String(index), {name: member.name, kind: member.kind}));
      return publicSession(sessionId);
    });
  }
  function createWikiDraft(input) {
    fence();
    if (input.recoverCompleted || input.reviewExisting===true) return restoreAuthoredDraft(input);
    const body = boundedText(input.bodyMarkdown, LIMITS.textBytes, 'draft_body');
    if (!body.trim()) fail('knowledge_empty_document');
    const title = boundedText(input.title || '새 Wiki', 600, 'title');
    const target = input.docId ? store.getDocById(db, input.docId) : null;
    if (input.docId && (!target || target.layer !== 'wiki')) fail('knowledge_wiki_required');
    if (target) revision(target.revision, input.expectedRevision);
    if (!Array.isArray(input.tags || []) || (input.tags || []).length > 20) fail('knowledge_tags_limit');
    const tags = (input.tags || []).map((tag) => boundedText(tag,160,'tag'));
    const summary = boundedText(String(input.summary || ''),2400,'summary');
    const data = {title, tags, summary, root:null, attachments:[], wikiOnly:true, collectionPath:collectionPath(input.collectionPath || 'wiki'),
      ...(input.importBatch ? {importBatch:require('./importSources').validateBatch(input.importBatch)} : {}),
      ...(target ? {targetWiki:{id:target.id,path:target.path,revision:target.revision}} : {})};
    const requestId = boundedText(input.requestId,100,'request_id');
    if (!requestId) fail('knowledge_request_id_required');
    const images = managedImages(body);
    for (const image of images) authorizeAsset(db, input.assetOwner || (target ? {docId:target.id} : {}), image.blobId);
    const digest = hash(JSON.stringify({data,body}));
    return transaction(() => {
      const previous = db.prepare('SELECT * FROM wiki_import_sessions WHERE request_id=?').get(requestId);
      if (previous) {if (previous.input_digest !== digest) fail('knowledge_request_conflict'); return publicSession(previous.id);}
      if (target) revision(store.getDocById(db,target.id)?.revision,input.expectedRevision);
      const sessionId = id('import');
      db.prepare("INSERT INTO wiki_import_sessions(id,request_id,input_digest,state,input_json,draft_json,created_at,updated_at) VALUES(?,?,?,'input_review',?,?,?,?)")
        .run(sessionId,requestId,digest,JSON.stringify(data),JSON.stringify({body,extraction:{warnings:[],unresolved:[],imageCount:images.length}}),now(),now());
      for (const image of images) addRef(db,{session_id:sessionId},image.blobId,'image',image.occurrenceId);
      return publicSession(sessionId);
    });
  }
  function restoreAuthoredDraft(input) {
    let item,parentSnapshotId,target=null,assetOwner,imageAnalysis=[];
    if (input.reviewExisting===true) {
      target=store.getDocById(db,input.docId);
      if (!target || target.layer!=='wiki') fail('knowledge_wiki_required');
      revision(target.revision,input.expectedRevision);
      const span=db.prepare("SELECT snapshot_id,details_json FROM wiki_source_spans WHERE doc_id=? AND json_extract(details_json,'$.version')=5 ORDER BY rowid DESC LIMIT 1").get(target.id);
      if (!span) fail('knowledge_snapshot_missing');
      parentSnapshotId=span.snapshot_id;
      const details=json(span.details_json),all=db.prepare('SELECT details_json FROM wiki_source_spans WHERE doc_id=? AND snapshot_id=?').all(target.id,parentSnapshotId);
      const spans=all.flatMap(row=>json(row.details_json,{}).spans || []).filter(span=>span.role==='primary');
      const unique=[...new Map(spans.map(span=>[span.startUtf16+':'+span.endUtf16,span])).values()];
      item={...require('./wikiStoredSize').storedWikiItem(target,input),sourceSpans:unique,sizePolicy:details.sizePolicy,sizeReceipt:details.sizeReceipt};
      imageAnalysis=db.prepare("SELECT metadata_json FROM wiki_blob_refs WHERE doc_id=? AND purpose='image'").all(target.id).flatMap(ref=>json(ref.metadata_json,{}).imageAnalysis || []);
      assetOwner={docId:target.id};
    } else {
      const selection=input.recoverCompleted,parent=row(selection.sessionId),draft=json(parent.draft_json,{});
      const items=selection.previous ? draft.previousCompletedWikis : draft.completedWikis;
      if (!Number.isSafeInteger(selection.index) || selection.index<0 || !items?.[selection.index]?.sizePolicy) fail('knowledge_item_not_found');
      item=structuredClone(items[selection.index]);parentSnapshotId=parent.snapshot_id;assetOwner={sessionId:parent.id};
      imageAnalysis=draft.imageAnalysis || [];
    }
    const original=sourceData({snapshot_id:parentSnapshotId});
    const spans=item.sourceSpans.filter(span=>span.role==='primary').sort((a,b)=>a.startUtf16-b.startUtf16);
    const originalBody=spans.map(span=>{
      const value=original.body.slice(span.startUtf16,span.endUtf16);
      if (hash(value)!==span.hash) fail('knowledge_snapshot_corrupt');
      return value;
    }).join('');
    if (!originalBody.trim()) fail('knowledge_empty_document');
    let session=createWikiDraft({requestId:input.requestId,title:item.title,bodyMarkdown:originalBody,tags:item.tags,summary:item.summary,
      collectionPath:input.collectionPath || (target ? target.path.split('/').slice(0,-1).join('/') : 'wiki'),assetOwner,
      ...(target ? {docId:target.id,expectedRevision:target.revision} : {})});
    if (session.state==='reviewing') return review({sessionId:session.id});
    if (session.state==='committed') return publicSession(session.id);
    transaction(()=>{
      const pending=json(row(session.id).draft_json);
      pending.extraction={...json(original.snapshot.extraction_json),parentSnapshotId};
      update(session.id,{draft_json:JSON.stringify(pending)});
    });
    session=prepareImportSnapshot({sessionId:session.id,expectedRevision:session.revision,acceptExtraction:true});
    const source=sourceData(row(session.id)),last=source.ir.blocks.length-1;
    item={...item,id:id('item'),included:true,first:0,last,sourceRanges:[{first:0,last}],
      sourceSpans:[{role:'primary',startUtf16:0,endUtf16:source.body.length,hash:hash(source.body)}],
      path:target?.path || (input.collectionPath || 'wiki')+'/'+wiki.slugify(item.title)+'-'+session.id.slice(-12)+'.md'};
    const size=require('./wikiSizePolicy');
    if (size.validateWikiSizeReceipt(item).status!=='verified') item.sizeReceipt=size.measureWikiSizeConservatively(item).sizeReceipt;
    const draft={wikiOnly:true,compositionVersion:5,sizePolicy:item.sizePolicy,generationComplete:size.validateWikiSizeReceipt(item).status==='verified',parentSnapshotId,
      snapshotDigest:source.snapshot.digest,planRevision:1,draftRevision:1,model:item.sizePolicy.model,mode:'llm',
      autoSizing:{maxWikiTokens:20000},extraction:{...json(original.snapshot.extraction_json),parentSnapshotId},excludedSources:[],imageAnalysis,items:[item]};
    return transaction(()=>{
      const originalRefs=db.prepare("SELECT * FROM wiki_blob_refs WHERE snapshot_id=? AND purpose NOT IN ('canonical_markdown','canonical_ir')").all(parentSnapshotId);
      for (const ref of originalRefs) {
        const existing=db.prepare('SELECT * FROM wiki_blob_refs WHERE snapshot_id=? AND purpose=? AND occurrence_id=?')
          .get(source.snapshot.id,ref.purpose,ref.occurrence_id);
        if (existing?.blob_id===ref.blob_id) {
          db.prepare('UPDATE wiki_blob_refs SET metadata_json=? WHERE id=?')
            .run(JSON.stringify({...json(ref.metadata_json,{}),...json(existing.metadata_json,{})}),existing.id);
        } else {
          // Cropping the source rebases image numbers; retain a colliding parent
          // reference under its stable ID instead of replacing the current image.
          addRef(db,{snapshot_id:source.snapshot.id},ref.blob_id,ref.purpose,existing ? 'parent-'+ref.id : ref.occurrence_id,json(ref.metadata_json,{}));
        }
      }
      const originalFile=originalRefs.find(ref=>ref.purpose==='original' && ref.occurrence_id==='0');
      if (originalFile) {
        const data=json(row(session.id).input_json,{});
        data.root={...json(originalFile.metadata_json,{}),blobId:originalFile.blob_id};
        db.prepare('UPDATE wiki_import_sessions SET input_json=? WHERE id=?').run(JSON.stringify(data),session.id);
      }
      const changeSet=store.createWikiChangeSetInDb(db,{title:item.title,provider:'llm',model:draft.model,
        documents:[{itemId:item.id,path:item.path,title:item.title,summary:item.summary,tags:item.tags,bodyMarkdown:item.body}]});
      db.prepare('UPDATE wiki_change_sets SET format_version=2,draft_revision=1 WHERE id=?').run(changeSet.id);
      persistSpans(item,source.snapshot.id,source.body,source.ir,{itemId:item.id});
      for (const image of managedImages(item.body)) addRef(db,{change_item_id:item.id},image.blobId,'image',image.occurrenceId);
      update(session.id,{state:'reviewing',phase:'reviewing',change_set_id:changeSet.id,revision:session.revision+1,draft_json:JSON.stringify(draft)});
      return review({sessionId:session.id});
    });
  }
  // Internal compatibility adapter for pre-Wiki-workspace records; never exposed over IPC.
  function createFromSource(input) {
    fence();
    const targetCollection = collectionPath(input.collectionPath);
    const source = store.getDocById(db,String(input.docId || ''));
    if (!source || source.layer !== 'raw') fail('knowledge_source_required');
    revision(source.revision,input.expectedRevision);
    const requestId = boundedText(String(input.requestId || ''),100,'request_id');
    if (!requestId) fail('knowledge_request_id_required');
    const inputDigest = hash(JSON.stringify({id:source.id,revision:source.revision,context:sourceContext(source),hash:source.content_hash,
      ...(targetCollection ? {collectionPath:targetCollection} : {})}));
    const previous = db.prepare('SELECT * FROM wiki_import_sessions WHERE request_id=?').get(requestId);
    if (previous) {
      if (previous.input_digest !== inputDigest) fail('knowledge_request_conflict');
      return publicSession(previous.id);
    }
    const body = source.body_markdown, ir = importIr(body);
    for (const image of ir.images) authorizeAsset(db,{docId:source.id},image.blobId);
    const oldSnapshot = db.prepare('SELECT * FROM wiki_source_snapshots WHERE source_doc_id=? ORDER BY created_at DESC LIMIT 1').get(source.id);
    const extraction = {...json(oldSnapshot?.extraction_json,{warnings:[],unresolved:[]}),imageCount:ir.images.length,accepted:true};
    const bodyId = putBlob(root,db,Buffer.from(body),'text/markdown');
    const irId = putBlob(root,db,Buffer.from(JSON.stringify(ir)),'application/json');
    const snapshotId = id('snapshot'), sessionId = id('import');
    const digest = hash(JSON.stringify({bodyId,irId,extraction,inputDigest}));
    let original = null;
    const oldRefs = oldSnapshot ? db.prepare("SELECT * FROM wiki_blob_refs WHERE snapshot_id=? AND purpose IN ('original','image')").all(oldSnapshot.id) : [];
    const originalRef = oldRefs.find((ref) => ref.purpose === 'original' && ref.occurrence_id === '0');
    if (originalRef) original = {...json(originalRef.metadata_json,{}),blobId:originalRef.blob_id};
    return transaction(() => {
      revision(store.getDocById(db,source.id)?.revision,input.expectedRevision);
      db.prepare('INSERT INTO wiki_source_snapshots VALUES(?,?,?,?,?,?,?,?,?,?)').run(snapshotId,source.id,source.path,source.source_revision,
        source.content_hash,digest,bodyId,irId,JSON.stringify(extraction),now());
      addRef(db,{snapshot_id:snapshotId},bodyId,'canonical_markdown','body');
      addRef(db,{snapshot_id:snapshotId},irId,'canonical_ir','ir');
      const added = new Set();
      for (const ref of oldRefs) {
        addRef(db,{snapshot_id:snapshotId},ref.blob_id,ref.purpose,ref.occurrence_id,json(ref.metadata_json,{}));
        if (ref.purpose === 'image') added.add(ref.blob_id);
      }
      for (const image of ir.images) if (!added.has(image.blobId)) {
        addRef(db,{snapshot_id:snapshotId},image.blobId,'image',image.blobId); added.add(image.blobId);
      }
      db.prepare(`INSERT INTO wiki_import_sessions(id,request_id,input_digest,source_doc_id,snapshot_id,state,phase,input_json,draft_json,created_at,updated_at)
        VALUES(?,?,?,?,?,'paused','source_saved',?,?,?,?)`).run(sessionId,requestId,inputDigest,source.id,snapshotId,
          JSON.stringify({title:source.title,root:original,fromSource:true,...(targetCollection ? {collectionPath:targetCollection} : {})}),JSON.stringify({extraction,snapshotDigest:digest,autoSizing:automaticWikiSizing(body,maxChars)}),now(),now());
      return publicSession(sessionId);
    });
  }
  async function parse(input, signal) {
    if (dependencies.parseDocument) return dependencies.parseDocument(input);
    if (parserBusy) fail('knowledge_parser_busy');
    parserBusy = true;
    const parser = createProcessRpc(path.join(__dirname, '..', 'workers', 'knowledgeDocumentProcess.js'), {timeoutMs: LIMITS.parserTimeoutMs, serviceName: 'PrivateArchive Document Parser'});
    const abort = () => parser.kill();
    signal?.addEventListener('abort', abort, {once: true});
    try { checkAbort(signal); return await parser.call('parse', input); }
    finally { signal?.removeEventListener('abort', abort); parser.kill(); parserBusy = false; }
  }
  function removeParsed(outputDir) {
    const resolved = path.resolve(outputDir);
    if (resolved.startsWith(path.resolve(root, 'wiki_assets', 'staging') + path.sep)) fs.rmSync(resolved, {recursive: true, force: true});
  }
  function saveImages(sessionId, images) {
    for (const image of images || []) {
      const blobId = putBlob(root, db, fs.readFileSync(image.file), image.mime, {width: image.width, height: image.height, pages: image.pages, unsupported: image.unsupported,
        ...(image.provenance ? {provenance:image.provenance} : {})});
      if (blobId !== image.blobId) fail('knowledge_asset_corrupt');
      if (image.displayFile) {
        const display = putBlob(root, db, fs.readFileSync(image.displayFile), 'image/webp');
        db.prepare('INSERT OR REPLACE INTO wiki_blob_variants VALUES(?,?,?)').run(blobId, 'display-v1', display);
      }
      transaction(() => {
        if (!sessionId) return;
        if (!db.prepare("SELECT 1 FROM wiki_blob_refs WHERE session_id=? AND purpose='image' AND occurrence_id=?").get(sessionId, blobId)) {
          addRef(db, {session_id: sessionId}, blobId, 'image', blobId);
        }
      });
    }
  }
  function seedCanonical(sessionId, result, tags = []) {
    const body=boundedText(result.body,LIMITS.textBytes,'canonical_text');
    documentIr(body);
    saveImages(sessionId,result.images);
    for(const image of managedImages(body))authorizeAsset(db,{sessionId},image.blobId);
    transaction(()=>{
      const current=row(sessionId);
      if(current.state!=='capturing')fail('knowledge_input_review_required');
      update(sessionId,{state:'input_review',phase:'input_review',revision:current.revision+1,
        draft_json:JSON.stringify({body,extraction:result.extraction})});
    });
    if(tags.length)patchInput({sessionId,expectedRevision:row(sessionId).revision,tags:tags.slice(0,20)});
  }
  async function run(sessionId, state, fn) {
    if (controllers.has(sessionId)) fail('knowledge_session_busy');
    const settled=trackSettlement();
    const controller = new AbortController();
    controllers.set(sessionId, controller);
    try {
      transaction(() => update(sessionId, {state, phase: state, cancel_requested: 0, error_code: ''}));
      return await fn(controller.signal);
    }
    catch (error) {
      const current = row(sessionId);
      if (current.state === 'committed') return publicSession(sessionId);
      const code = controller.signal.aborted ? 'knowledge_canceled' : String(error.code || error.message || '').split(':')[0];
      if (!stopped && error.details) transaction(() => {
        const draft=json(row(sessionId).draft_json,{});
        draft.lastFailure={code,details:error.details};update(sessionId,{draft_json:JSON.stringify(draft)});
      });
      if (!stopped) transaction(() => update(sessionId, {state: controller.signal.aborted ? 'canceled' : 'paused', error_code: /^knowledge_[a-z0-9_]+$/.test(code) ? code : 'knowledge_operation_failed'}));
      throw error;
    } finally { controllers.delete(sessionId); progress.delete(sessionId); activity.delete(sessionId); settled(); }
  }
  async function extract(input) {
    const session = row(input.sessionId);
    if (session.snapshot_id || ['input_review', 'reviewing', 'committed'].includes(session.state)) return publicSession(session.id);
    if (!['capturing', 'paused'].includes(session.state)) fail('knowledge_resume_state');
    const data = json(session.input_json);
    return run(session.id, 'extracting', async (signal) => {
      const outputDir = path.join(root, 'wiki_assets', 'staging', id('parsed'));
      try {
        const result = await parse({
          file: objectPath(root, data.root.blobId), kind: data.root.kind, outputDir,
          attachments: data.attachments.map((a) => ({key: a.key, kind: a.kind, file: objectPath(root, a.blobId)}))
        }, signal);
        if (data.root.source) result.extraction.source = data.root.source;
        for (const code of data.captureWarnings || []) result.extraction.warnings.push(({
          clipboard_image_positions_unknown: '클립보드에 이미지 위치 정보가 없어 본문 뒤에 첨부했습니다. 원본과 위치를 비교하세요.',
          clipboard_rtf_not_supported: '클립보드의 RTF 서식·이미지는 변환하지 않았습니다. 이미지를 포함하려면 DOCX 원본을 가져오세요.',
          clipboard_native_unavailable: 'Word 클립보드의 추가 이미지 데이터를 읽지 못했습니다. 이미지가 빠졌다면 다시 붙여넣거나 DOCX 원본을 가져오세요.'
        })[code]);
        checkAbort(signal);
        saveImages(session.id, result.images);
        const body = boundedText(result.body, LIMITS.textBytes, 'canonical_text');
        documentIr(body);
        transaction(() => update(session.id, {state: 'input_review', phase: 'input_review', revision: session.revision + 1,
          draft_json: JSON.stringify({body, extraction: result.extraction, autoSizing:automaticWikiSizing(body,maxChars)})}));
        return publicSession(session.id);
      } finally {removeParsed(outputDir);}
    });
  }
  async function resolveImage(input) {
    const session = row(input.sessionId);
    revision(session.revision, input.expectedRevision);
    if (session.state !== 'input_review' || session.snapshot_id || !input.capture || input.capture.kind !== 'image') fail('knowledge_input_review_required');
    const draft = json(session.draft_json);
    const occurrence = draft.extraction.unresolved.find((item) => item.occurrenceId === input.occurrenceId);
    if (!occurrence) fail('knowledge_image_occurrence_missing');
    const outputDir = path.join(root, 'wiki_assets', 'staging', id('image'));
    try {
      const result = await parse({file: input.capture.file, kind: 'image', outputDir}, null);
      saveImages(session.id, result.images);
      const blobId = result.images[0].blobId;
      draft.body = draft.body.replace('[이미지 연결 필요: ' + occurrence.occurrenceId + ']', '![' + occurrence.alt.replace(/[\[\]\r\n]/g, ' ') + '](kb-asset:' + blobId + ')');
      draft.extraction.unresolved = draft.extraction.unresolved.filter((item) => item !== occurrence);
      draft.extraction.accepted = false;
      draft.autoSizing = automaticWikiSizing(draft.body,maxChars);
      transaction(() => {
        revision(row(session.id).revision, input.expectedRevision);
        update(session.id, {revision: session.revision + 1, draft_json: JSON.stringify(draft)});
      });
      return publicSession(session.id);
    } finally {removeParsed(outputDir);}
  }
  function patchInput(input) {
    return transaction(() => {
      const session = row(input.sessionId);
      revision(session.revision,input.expectedRevision);
      if (session.state !== 'input_review' || session.snapshot_id) fail('knowledge_input_review_required');
      const draft = json(session.draft_json), data = json(session.input_json);
      if (input.body != null) {
        const body = boundedText(input.body,LIMITS.textBytes,'draft_body');
        for (const image of managedImages(body)) authorizeAsset(db,{sessionId:session.id},image.blobId);
        draft.body = body;
      }
      if (input.title != null) data.title = boundedText(input.title,600,'title');
      if (input.tags != null) {
        if (!Array.isArray(input.tags) || input.tags.length > 20) fail('knowledge_tags_limit');
        data.tags = input.tags.map((tag) => boundedText(tag,160,'tag'));
      }
      if (input.summary != null) data.summary = boundedText(input.summary,2400,'summary');
      db.prepare('UPDATE wiki_import_sessions SET input_json=? WHERE id=?').run(JSON.stringify(data),session.id);
      update(session.id,{draft_json:JSON.stringify(draft),revision:session.revision+1});
      return publicSession(session.id);
    });
  }
  function prepareImportSnapshot(input) {
    const session = row(input.sessionId);
    if (session.snapshot_id) return publicSession(session.id);
    revision(session.revision, input.expectedRevision);
    if (session.state !== 'input_review') fail('knowledge_input_review_required');
    const draft = json(session.draft_json);
    if ((draft.extraction.unresolved.length || draft.extraction.warnings.length) && input.acceptExtraction !== true) fail('knowledge_extraction_confirmation_required');
    const data = json(session.input_json);
    // Only persisted legacy sessions lack wikiOnly. New sessions always prepare a snapshot without a raw document.
    const wikiOnly = data.wikiOnly === true;
    const body = wikiOnly && input.bodyMarkdown != null ? boundedText(input.bodyMarkdown,LIMITS.textBytes,'draft_body') : draft.body;
    if (body!==draft.body) {
      delete draft.extraction.layout;delete draft.extraction.furniture;
      draft.extraction.warnings.push('입력 본문이 편집되어 원래 페이지 좌표 대신 편집한 문서 구조를 사용합니다.');
    }
    if (!body.trim()) fail('knowledge_empty_document');
    for (const image of managedImages(body)) authorizeAsset(db,{sessionId:session.id},image.blobId);
    if (!Array.isArray(input.tags || []) || (input.tags || []).length > 20) fail('knowledge_tags_limit');
    const tags = (input.tags || data.tags || []).map((tag) => boundedText(tag,160,'tag').trim()).filter(Boolean);
    const ir = importIr(body);
    draft.extraction.accepted = true;
    const bodyId = putBlob(root, db, Buffer.from(body), 'text/markdown');
    const irId = putBlob(root, db, Buffer.from(JSON.stringify(ir)), 'application/json');
    const digest = hash(JSON.stringify({bodyId, irId, extraction: draft.extraction, inputDigest: session.input_digest}));
    return transaction(() => {
      revision(row(session.id).revision, input.expectedRevision);
      const title = wikiOnly ? boundedText(input.title || data.title,600,'title') : data.title;
      const suffix = session.id.slice(-12);
      const source = wikiOnly ? {id:null,path:'',source_revision:1,content_hash:hash(body)} : store.insertDocRow(db, {layer: 'raw', type: 'source', title, path: 'raw/' + wiki.slugify(title).slice(0, 80) + '-' + suffix + '.md', bodyMarkdown: body, immutable: 1,
        sourceUri: data.root?.source?.requestedUrl || '',tags});
      if (wikiOnly) db.prepare('UPDATE wiki_import_sessions SET input_json=? WHERE id=?').run(JSON.stringify({...data,title,tags}),session.id);
      const snapshotId = id('snapshot');
      db.prepare('INSERT INTO wiki_source_snapshots VALUES(?,?,?,?,?,?,?,?,?,?)')
        .run(snapshotId, source.id, source.path, source.source_revision, source.content_hash, digest, bodyId, irId, JSON.stringify(draft.extraction), now());
      addRef(db, {snapshot_id: snapshotId}, bodyId, 'canonical_markdown', 'body');
      addRef(db, {snapshot_id: snapshotId}, irId, 'canonical_ir', 'ir');
      for (const ref of db.prepare('SELECT * FROM wiki_blob_refs WHERE session_id=?').all(session.id)) {
        addRef(db, {snapshot_id: snapshotId}, ref.blob_id, ref.purpose, ref.occurrence_id, json(ref.metadata_json, {}));
      }
      const sourceOnly = !wikiOnly && input.organization === 'source_only';
      update(session.id, {source_doc_id: source.id, snapshot_id: snapshotId, state: sourceOnly ? 'committed' : 'paused', phase: 'source_saved',
        draft_json: JSON.stringify({extraction: draft.extraction, snapshotDigest: digest, autoSizing:automaticWikiSizing(body,maxChars)}), revision: session.revision + 1,
        receipt_json: JSON.stringify(sourceOnly ? {kind: 'source_only', sourceId: source.id, sourcePath: source.path, wikiIds: [], paths: [source.path]} : {})});
      return publicSession(session.id);
    });
  }
  async function plan(input, runtime) {
    if (db.prepare("SELECT COUNT(*) AS count FROM wiki_import_sessions WHERE state='planning'").get().count >= 1) fail('knowledge_llm_concurrency_limit');
    const session = row(input.sessionId);
    revision(session.revision, input.expectedRevision);
    if (!session.snapshot_id || session.change_set_id || session.state !== 'paused' || session.cancel_requested) fail('knowledge_plan_state');
    const {snapshot, body, ir} = sourceData(session);
    const source = checkSource(session);
    const context = sourceContext(source), contextHash = hash(JSON.stringify(context));
    const imageMode = input.imageMode || 'auto';
    if (!['auto','off'].includes(imageMode)) fail('knowledge_invalid_image_mode');
    const mode = input.mode || 'auto';
    if (!['auto','llm','structure'].includes(mode) || !['coarse','standard','fine'].includes(input.granularity || 'standard')) fail('knowledge_invalid_generation_options');
    if (!Number.isSafeInteger(imageRequestBytes) || imageRequestBytes < 32768 || imageRequestBytes > 8*1024*1024) fail('knowledge_image_request_limit');
    return run(session.id, 'planning', async (signal) => {
      const generationOptions = {mode,granularity:mode === 'auto' ? 'standard' : input.granularity || 'standard',imageMode,instructions:boundedText(input.instructions || '',2000,'instructions')};
      const generationKey=hash(JSON.stringify([snapshot.digest,generationOptions,runtime?.model,runtime?.baseUrl]));
      transaction(() => {
        const previous=json(row(session.id).draft_json,{});
        const previousCompletedWikis=previous.completedWikis?.length && previous.generationKey!==generationKey ? previous.completedWikis : previous.previousCompletedWikis;
        update(session.id,{draft_json:JSON.stringify({...previous,generationOptions,generationKey,generationVersion:5,
          ...(previousCompletedWikis?.length ? {previousCompletedWikis} : {})})});
      });
      const budget: any = {used:0,...(mode==='auto' ? {maxCalls:Infinity,contextLimit:100000} : {})};
      const journal = createGenerationActivity(savedActivity(session.id), (value) => transaction(() =>
        db.prepare('INSERT OR REPLACE INTO wiki_import_steps VALUES(?,?,?,?,?)').run(session.id,'generation-activity','v1',JSON.stringify(value),now())));
      activity.set(session.id,journal);
      const onActivity = journal.record;
      const checkpoint = {
          get: (key, digest) => json(db.prepare('SELECT result_json FROM wiki_import_steps WHERE session_id=? AND step_key=? AND input_hash=?').get(session.id, key, digest)?.result_json),
          put: (key, digest, value) => transaction(() => db.prepare('INSERT OR REPLACE INTO wiki_import_steps VALUES(?,?,?,?,?)').run(session.id, key, digest, JSON.stringify(value), now()))
      };
      const analyzeSelectedImages = (occurrenceIds = undefined,imageSignal = signal) => analyzeImages({
        body,runtime,sourceContext:context,checkpoint,signal:imageSignal,budget,maxRequestBytes:imageRequestBytes,occurrenceIds,onActivity,
        onProgress:(value) => progress.set(session.id,value),
        getImage:async (image) => {
          authorizeAsset(db,{sessionId:session.id},image.blobId);
          readBlob(root,db,image.blobId,LIMITS.imageBytes);
          const outputDir = path.join(root,'wiki_assets','staging',id('image'));
          try {
            const converted = await parse({kind:'vision',file:objectPath(root,image.blobId),outputDir},imageSignal);
            return {...converted,bytes:fs.readFileSync(converted.file)};
          } finally {removeParsed(outputDir);}
        }
      });
      const composition = mode === 'auto' ? await (dependencies.composeWikis || composeWikis)({body,ir,runtime,dataRoot:root,title:source.title,instructions:generationOptions.instructions,maxChars,signal,checkpoint,budget,imageMode,onActivity,
        extraction:json(snapshot.extraction_json,{}),
        onWikiCompleted:(value) => transaction(() => {
          const draft=json(row(session.id).draft_json,{});
          update(session.id,{draft_json:JSON.stringify({...draft,completedWikis:value.items,activeWiki:value.activeWiki || null,generationProgress:{version:draft.generationVersion,stage:value.stage,completedUnits:value.completedUnits,finalWikiCount:value.finalWikiCount,totalPlanned:value.totalPlanned,processedElements:value.processedElements,totalElements:value.totalElements}})});
        }),
        sourceFormat:String(json(snapshot.extraction_json,{}).parserVersion || '').startsWith('pdfjs-') ? 'pdf-native' : 'markdown',
        analyzeSelectedImages,onProgress:(value) => progress.set(session.id,value)}) : null;
      const imageAnalysis = composition ? composition.imageAnalysis : imageMode === 'auto' && mode !== 'structure' ? await analyzeSelectedImages() : [];
      const generated = [3,4,5].includes(composition?.compositionVersion) ? {body,ir} : withImageDescriptions(body,ir,imageAnalysis);
      const planning = [3,4,5].includes(composition?.compositionVersion) ? {body,ir} : withImageDescriptions(body,ir,planningDescriptions(imageAnalysis));
      const result = composition || await semanticSplitPlan({
        body:planning.body, ir:planning.ir, runtime, maxChars, mode, granularity: generationOptions.granularity, signal,budget,checkpoint,onActivity,
        onProgress: (value) => progress.set(session.id, value)
      });
      checkAbort(signal);
      checkSource(session,contextHash);
      const sections = composition ? composition.items : fitGeneratedSections(result.sections,generated,maxChars).map((section) =>
        ({...section,body:sliceBlocks(generated.body,generated.ir,section.first,section.last)}));
      for (const section of sections) if (section.qualityReport) section.qualityReport.reviewedAt=now();
      const targetCollection = collectionPath(json(session.input_json, {}).collectionPath);
      const importFolder = 'wiki/imported/' + (composition ? wiki.slugify(source.title).slice(0,60)+'-' : '') + session.id.slice(-12);
      const draft = {
        ...(json(row(session.id).draft_json,{}).previousCompletedWikis?.length ? {previousCompletedWikis:json(row(session.id).draft_json).previousCompletedWikis} : {}),
        ...(json(session.input_json).wikiOnly ? {wikiOnly:true} : {}),
        autoSizing:[4,5].includes(composition?.compositionVersion) ? {maxWikiTokens:20000} : automaticWikiSizing(generated.body,maxChars),
        snapshotDigest: snapshot.digest, planRevision: 1, draftRevision: 1, mode: result.mode, model: result.model,
        calls: budget.used, usage: result.usage || [], planningWarnings: result.warnings || [], extraction: json(snapshot.extraction_json),imageAnalysis,imageMode,generationOptions,generationContextHash:contextHash,
        ...(composition ? {compositionVersion:composition.compositionVersion,compositionPromptVersion:composition.promptVersion,...(composition.compositionVersion===5 ? {sizePolicy:composition.sizePolicy,generationComplete:composition.finished!==false,generationWarning:composition.pauseReason || ''} : {}),documentContext:composition.documentContext,excludedSources:composition.excludedSources,compositionAudit:composition.audit,
          ...(composition.qualityReport ? {qualityReport:composition.qualityReport} : {}),
          ...(composition.documentElements ? {documentElements:composition.documentElements} : {})} : {}),
        items: sections.map((section, index) => ({
          id: id('item'), ...section, included: true,
          path: (targetCollection || importFolder) + '/' + String(index + 1).padStart(3, '0') + '-' + wiki.slugify(section.title).slice(0, 80)
            + (targetCollection ? '-' + session.id.slice(-12) : '') + '.md'
        }))
      };
      const targetWiki = json(session.input_json).targetWiki;
      const importedPath = json(session.input_json).importBatch?.targetPath;
      if (importedPath) draft.items.forEach((item,index) => {item.path = index ? importedPath.replace(/\.md$/, '') + '-part-' + (index + 1) + '.md' : importedPath;});
      if (targetWiki && draft.items.length) draft.items[0].path = targetWiki.path;
      if (mode === 'structure' && draft.wikiOnly) {
        const inputMetadata = json(session.input_json);
        for (const item of draft.items) {item.tags = inputMetadata.tags || []; item.summary = inputMetadata.summary || '';}
        if (draft.items.length === 1) draft.items[0].title = source.title;
      }
      const coverage = validateDraft(draft, body, ir, maxChars);
      if (!coverage.valid && coverage.issues.some((issue) => !['image_analysis_confirmation_required','composition_confirmation_required',...(composition?.compositionVersion===5 ? ['wiki_token_limit'] : [])].includes(issue.code))) fail('knowledge_draft_coverage');
      onActivity({type:'note',phase:'초안 검증 완료',content:sections.length + '개 Wiki 초안의 원문 범위와 저장 조건을 검증했습니다. 원문과 비교한 뒤 저장하세요.'});
      return transaction(() => {
        const current = row(session.id);
        if (current.cancel_requested) fail('knowledge_canceled');
        const changeSet = store.createWikiChangeSetInDb(db, {
          title: json(session.input_json).title, sourceRawDocId: snapshot.source_doc_id, sourcePath: snapshot.source_path,
          sourceRevision: snapshot.source_revision, sourceHash: snapshot.source_content_hash, model: result.model,
          provider: result.mode, coverage,
          documents: draft.items.map((item) => ({itemId: item.id, title: item.title, summary: item.summary, tags: item.tags, path: item.path, bodyMarkdown: item.body}))
        });
        db.prepare('UPDATE wiki_change_sets SET format_version=2,draft_revision=1 WHERE id=?').run(changeSet.id);
        for (const item of draft.items) {
          persistSpans(item,snapshot.id,body,ir,{itemId:item.id});
          for (const image of managedImages(item.body)) addRef(db, {change_item_id: item.id}, image.blobId, 'image', image.occurrenceId);
        }
        update(session.id, {state: 'reviewing', phase: 'reviewing', change_set_id: changeSet.id, revision: current.revision + 1, draft_json: JSON.stringify(draft)});
        return publicSession(session.id);
      });
    });
  }
  function review(input) {
    const session = row(input.sessionId);
    const {body, ir} = sourceData(session);
    const draft = json(session.draft_json);
    return {...publicSession(session.id), coverage: validateDraft(draft, body, ir, maxChars), blocks: ir.blocks.map((block) => ({id: block.id, ordinal: block.ordinal, heading: block.heading, preview: body.slice(block.startUtf16, Math.min(block.endUtf16, block.startUtf16 + 100))}))};
  }
  async function recheck(input, runtime) {
    const session=row(input.sessionId),draft=json(session.draft_json,{});
    if (session.state!=='reviewing' || ![3,4,5].includes(draft.compositionVersion)) fail('knowledge_review_required');
    revision(draft.draftRevision,input.expectedDraftRevision);
    const item=draft.items.find(item=>item.id===input.itemId);
    if (!item || item.included===false) fail('knowledge_item_not_found');
    const {body,ir}=sourceData(session);
    validateDraft(draft,body,ir,maxChars);
    if (draft.compositionVersion===5) {
      if (reviewControllers.has(session.id)) fail('knowledge_review_busy');
      const controller=new AbortController();
      const settled=trackSettlement();
      const digest=hash(JSON.stringify([item.body,item.title,item.summary,item.tags,item.sourceSpans]));
      reviewControllers.set(session.id,controller);
      try {
        const recheckFunction=dependencies.recheckWiki || require('./wikiComposerSimple').recheckWikiSimple;
        const qualityReport=await recheckFunction({body,item:structuredClone(item),runtime,signal:controller.signal,imageAnalysis:draft.imageAnalysis});
        checkAbort(controller.signal);
        return transaction(()=>{
          const current=row(session.id),latest=json(current.draft_json,{}),target=latest.items?.find(value=>value.id===item.id);
          if (current.state!=='reviewing' || !target || target.included===false ||
              digest!==hash(JSON.stringify([target.body,target.title,target.summary,target.tags,target.sourceSpans]))) {
            return {...review({sessionId:session.id}),reviewDiscarded:true};
          }
          target.qualityReport={...qualityReport,reviewedAt:now()};
          update(session.id,{draft_json:JSON.stringify(latest)});
          return patchDraftSync({sessionId:session.id,expectedDraftRevision:latest.draftRevision,operations:[]});
        });
      } finally {reviewControllers.delete(session.id);settled();}
    }
    const journal=createGenerationActivity(null,value=>transaction(()=>db.prepare('INSERT OR REPLACE INTO wiki_import_steps VALUES(?,?,?,?,?)').run(session.id,'generation-activity','v1',JSON.stringify(value),now())));
    activity.set(session.id,journal);
    try {
      return await run(session.id,'planning',async signal=>{
        const recheckFunction=draft.compositionVersion===4 ? require('./wikiComposerSimple').recheckWikiSimple : require('./recheckWiki').recheckWiki;
        const qualityReport=await recheckFunction({body,index:draft.documentElements,item,runtime,signal,
          imageAnalysis:draft.imageAnalysis,onActivity:journal.record});
        checkAbort(signal);
        return transaction(()=>{
          revision(json(row(session.id).draft_json).draftRevision,draft.draftRevision);
          item.qualityReport=qualityReport;
          update(session.id,{state:'reviewing',phase:'reviewing',draft_json:JSON.stringify(draft)});
          return patchDraft({sessionId:session.id,expectedDraftRevision:draft.draftRevision,operations:[]});
        });
      });
    } catch(error) {
      if (!stopped) transaction(()=>update(session.id,{state:'reviewing',phase:'reviewing',cancel_requested:0}));
      throw error;
    }
  }
  function reviewHistory(input) {
    const doc=store.getDocById(db,input.docId);
    if (!doc || doc.layer!=='wiki') fail('knowledge_item_not_found');
    const rows=db.prepare('SELECT * FROM wiki_source_spans WHERE doc_id=? ORDER BY rowid DESC').all(doc.id);
    const groups=new Map<string,any>();
    for (const row of rows) {
      const details=json(row.details_json,{});
      if (![3,4,5].includes(details.version)) continue;
      const group=groups.get(row.snapshot_id) || {id:row.snapshot_id,spans:[],report:null};
      group.spans.push(...(details.spans || []));
      if (details.qualityReport) group.report=details.qualityReport;
      groups.set(row.snapshot_id,group);
    }
    if (input.elementId) {
      const group=groups.get(input.snapshotId),span=group?.spans.find(s=>s.elementId===input.elementId);
      if (!span) fail('knowledge_item_not_found');
      const {body}=sourceData({snapshot_id:group.id});
      return {body:body.slice(span.startUtf16,Math.min(span.endUtf16,span.startUtf16+20000)),role:span.role};
    }
    return {docId:doc.id,title:doc.title,entries:[...groups.values()].filter(g=>g.report).map(g=>{
      const item={id:doc.id,title:doc.title,summary:doc.summary || '',tags:json(doc.tags_json,[]),body:doc.body_markdown,
        primaryElementIds:[...new Set(g.spans.filter(s=>s.role==='primary').map(s=>s.elementId))],qualityReport:g.report};
      return {id:g.id,item,quality:(g.report.version===4 ? require('./wikiComposerSimple') : require('./wikiComposerV3')).qualitySummary([item]),reviewedAt:g.report.reviewedAt || null};
    })};
  }
  function persistSpans(item,snapshotId,body,ir,owner) {
    const ranges=sourceRanges(item);
    for (let i=0;i<ranges.length;i++) {
      const range=ranges[i];
      const details=item.sourceSpans ? {version:item.sizePolicy ? 5 : item.qualityReport?.version===4 ? 4 : 3,...(item.sizePolicy ? {sizePolicy:item.sizePolicy,sizeReceipt:item.sizeReceipt} : {}),spans:item.sourceSpans.filter((s) => s.role==='context' ? i===0 : s.startUtf16<ir.blocks[range.last].endUtf16 && s.endUtf16>ir.blocks[range.first].startUtf16),
        ...(i===0 ? {qualityReport:item.qualityReport} : {})} : {};
      db.prepare('INSERT INTO wiki_source_spans(id,doc_id,change_item_id,snapshot_id,start_block,end_block,content_mode,body_hash,details_json) VALUES(?,?,?,?,?,?,?,?,?)')
        .run(id('span'),owner.docId || null,owner.itemId || null,snapshotId,range.first,range.last,
          item.sourceSpans ? 'edited' : item.body===sourceText(body,ir,item) ? 'preserve' : 'edited',hash(item.body),JSON.stringify(details));
    }
  }
  function patchDraft(input,runtime?) {
    const result=patchDraftSync(input);
    if (result.draft.compositionVersion!==5) return result;
    return refreshDraftSizes(result,runtime);
  }
  async function refreshDraftSizes(session,runtime) {
    const {createWikiSizeMeter,validateWikiSizeReceipt}=require('./wikiSizePolicy');
    const measurements=[];
    for (const item of session.draft.items) {
      if (item.included===false || validateWikiSizeReceipt(item).status==='verified') continue;
      const meter=await createWikiSizeMeter({runtime:runtime || {},sizePolicy:item.sizePolicy});
      try {measurements.push({id:item.id,...await meter.measure(item)});} finally {await meter.close();}
    }
    return transaction(()=>{
      const current=row(session.id),draft=json(current.draft_json);
      if (current.state!=='reviewing' || draft.draftRevision!==session.draft.draftRevision) return review({sessionId:session.id});
      for (const measurement of measurements) {
        const item=draft.items.find(item=>item.id===measurement.id);
        item.sizeReceipt=measurement.sizeReceipt;
        if (measurement.sizePolicy) item.sizePolicy=measurement.sizePolicy;
      }
      if (!measurements.length) return review({sessionId:session.id});
      draft.generationComplete=draft.items.every(item=>item.included===false || validateWikiSizeReceipt(item).status==='verified');
      update(session.id,{draft_json:JSON.stringify(draft)});
      return patchDraftSync({sessionId:session.id,expectedDraftRevision:draft.draftRevision,operations:[]});
    });
  }
  function patchDraftSync(input) {
    return transaction(() => {
      const session = row(input.sessionId);
      if (session.state !== 'reviewing') fail('knowledge_review_required');
      const draft = json(session.draft_json);
      revision(draft.draftRevision, input.expectedDraftRevision);
      if (!Array.isArray(input.operations) || input.operations.length > 200) fail('knowledge_invalid_draft_operations');
      const {body, ir} = sourceData(session);
      const generated = [3,4,5].includes(draft.compositionVersion) ? {body,ir} : withImageDescriptions(body,ir,draft.imageAnalysis || []);
      for (const op of input.operations) {
        const index = draft.items.findIndex((item) => item.id === op.itemId);
        const item = draft.items[index];
        if (!item) fail('knowledge_item_not_found');
        if (op.type === 'metadata') {
          if (op.title != null) item.title = boundedText(op.title, 600, 'title');
          if (op.summary != null) item.summary = boundedText(op.summary, 2400, 'summary');
          if (op.path != null) item.path = boundedText(op.path, 600, 'path');
          if (op.tags != null) {
            if (!Array.isArray(op.tags) || op.tags.length > 20) fail('knowledge_tags_limit');
            item.tags = op.tags.map((tag) => boundedText(tag, 160, 'tag'));
          }
        } else if (op.type === 'body') {
          if (hash(item.body) !== op.expectedBodyHash) fail('knowledge_body_conflict');
          item.body = boundedText(op.body, LIMITS.textBytes, 'draft_body');
        } else if (op.type === 'included') item.included = op.included === true;
        else if (op.type === 'confirm') item.acceptedHash = itemReviewHash(draft,item);
        else if (op.type === 'merge') {
          const next = draft.items[index + 1];
          if (!next || item.included === false || next.included === false) fail('knowledge_adjacent_items_required');
          if (draft.compositionVersion===3) {
            if (item.qualityReport) {
              const left=item.qualityReport.independence?.questionSet,right=next.qualityReport?.independence?.questionSet;
              const combined=left && right ? [...left,...right].filter((q,i,all)=>all.findIndex(other=>JSON.stringify([other.question,other.sourceIds])===JSON.stringify([q.question,q.sourceIds]))===i).map((q,i)=>({...q,id:'q'+i})) : null;
              item.qualityReport.independence={...item.qualityReport.independence,questionSet:combined};
            }
            item.primaryElementIds=[...item.primaryElementIds,...next.primaryElementIds];
            item.contextElementIds=[...new Set([...item.contextElementIds,...next.contextElementIds])].filter((id) => !item.primaryElementIds.includes(id));
            const spans=[...item.sourceSpans,...next.sourceSpans];
            item.sourceSpans=spans.filter((s,i) => spans.findIndex((r) => r.elementId===s.elementId && r.role===s.role)===i && (s.role==='primary' || !item.primaryElementIds.includes(s.elementId)));
            item.sourceRanges=require('./sourceRanges').ordinalRanges([...sourceRanges(item),...sourceRanges(next)].flatMap((r) => Array.from({length:r.last-r.first+1},(_,i) => r.first+i)));
          } else if ([4,5].includes(draft.compositionVersion)) {
            item.sourceRanges=require('./sourceRanges').ordinalRanges([...sourceRanges(item),...sourceRanges(next)].flatMap(r=>Array.from({length:r.last-r.first+1},(_,i)=>r.first+i)));
            item.sourceSpans=[...item.sourceSpans,...next.sourceSpans].filter((span,i,all)=>all.findIndex(other=>other.startUtf16===span.startUtf16 && other.endUtf16===span.endUtf16)===i);
          } else if (draft.compositionVersion) item.sourceRanges = [...sourceRanges(item),...sourceRanges(next)].sort((a,b) => a.first-b.first);
          item.body += (draft.compositionVersion ? '\n\n' : '') + next.body; item.first = Math.min(item.first,next.first); item.last = Math.max(item.last,next.last); delete item.acceptedHash;
          draft.items.splice(index + 1, 1);
        } else if (op.type === 'split') {
          if (draft.compositionVersion) fail('knowledge_split_edited_body');
          if (item.body !== sliceBlocks(generated.body, generated.ir, item.first, item.last)) fail('knowledge_split_edited_body');
          const boundary = op.beforeBlock;
          if (!Number.isInteger(boundary) || boundary <= item.first || boundary > item.last) fail('knowledge_invalid_boundary');
          const next = {...item, id: id('item'), first: boundary, body: sliceBlocks(generated.body, generated.ir, boundary, item.last),
            title: item.title + ' (2)', path: item.path.replace(/\.md$/, '-' + id('part').slice(-8) + '.md')};
          item.last = boundary - 1; item.body = sliceBlocks(generated.body, generated.ir, item.first, item.last);
          draft.items.splice(index + 1, 0, next);
        } else fail('knowledge_invalid_draft_operation');
      }
      draft.draftRevision++;
      const coverage = validateDraft(draft, body, ir, maxChars);
      // Persist the edited review and the legacy change-set projection together.
      db.prepare('DELETE FROM wiki_change_set_items WHERE change_set_id=?').run(session.change_set_id);
      const temp = store.createWikiChangeSetInDb(db, {
        changeSetId: id('projection'), title: 'Review projection', documents: draft.items.map((item) => ({
          itemId: item.id, path: item.path, title: item.title, summary: item.summary, tags: item.tags, bodyMarkdown: item.body
        }))
      });
      db.prepare('UPDATE wiki_change_set_items SET change_set_id=? WHERE change_set_id=?').run(session.change_set_id, temp.id);
      db.prepare('DELETE FROM wiki_change_sets WHERE id=?').run(temp.id);
      for (const item of draft.items) {
        persistSpans(item,session.snapshot_id,body,ir,{itemId:item.id});
        for (const image of managedImages(item.body)) addRef(db, {change_item_id: item.id}, image.blobId, 'image', image.occurrenceId);
      }
      db.prepare('UPDATE wiki_change_sets SET draft_revision=?,coverage_json=?,updated_at=? WHERE id=?').run(draft.draftRevision, JSON.stringify(coverage), now(), session.change_set_id);
      update(session.id, {draft_json: JSON.stringify(draft), revision: session.revision + 1});
      return review({sessionId: session.id});
    });
  }
  function apply(input) {
    const session = row(input.sessionId);
    const requestId = boundedText(String(input.requestId || ''), 100, 'request_id');
    if (!requestId || !Array.isArray(input.includedItemIds) || !input.includedItemIds.length) fail('knowledge_apply_items_required');
    const inputDigest = hash(JSON.stringify(input));
    const old = db.prepare('SELECT * FROM wiki_change_set_apply_requests WHERE request_id=?').get(requestId);
    if (old) { if (old.input_digest !== inputDigest) fail('knowledge_request_conflict'); return json(old.receipt_json); }
    const {snapshot, body, ir} = sourceData(session);
    const draft = json(session.draft_json);
    revision(draft.draftRevision, input.expectedDraftRevision);
    revision(draft.planRevision, input.expectedPlanRevision);
    if (snapshot.digest !== input.expectedSnapshotDigest) fail('knowledge_snapshot_conflict');
    const coverage = validateDraft(draft, body, ir, maxChars);
    if (!coverage.valid || coverage.digest !== input.reviewDigest) fail('knowledge_review_changed');
    const included = draft.items.filter((item) => item.included !== false);
    if (new Set(input.includedItemIds).size !== included.length || included.some((item) => !input.includedItemIds.includes(item.id))) fail('knowledge_apply_selection_changed');
    // No file I/O, provider calls, or parsing inside the apply transaction.
    for (const image of included.flatMap((item) => managedImages(item.body))) readBlob(root, db, image.blobId, LIMITS.imageBytes);
    return transaction(() => {
      const current = row(session.id);
      if (current.state !== 'reviewing' || current.cancel_requested) fail('knowledge_review_required');
      revision(json(current.draft_json).draftRevision, input.expectedDraftRevision);
      const raw = checkSource(session,draft.generationContextHash || '');
      const targetWiki = json(session.input_json).targetWiki;
      if (targetWiki) {
        const target = store.getDocById(db,targetWiki.id);
        if (!target || target.path !== targetWiki.path) fail('knowledge_destination_changed');
        revision(target.revision,targetWiki.revision);
      }
      if (db.prepare('SELECT 1 FROM wiki_change_set_apply_requests WHERE change_set_id=?').get(session.change_set_id)) fail('knowledge_already_applied');
      for (const item of included) if (store.getDocById(db, item.path) && item.path !== targetWiki?.path) fail('knowledge_destination_exists');
      const docs = included.map((item) => {
        const payload = {
          path: item.path, layer: 'wiki', ...(targetWiki?.path === item.path ? {} : {type:'concept'}), title: item.title, summary: item.summary, tags: item.tags, bodyMarkdown: item.body,
          ...(draft.wikiOnly ? {managementMode:'human_curated',freshnessStatus:'current'} : {sourcePath: raw.path, sourceRevision: snapshot.source_revision, sourceHash: snapshot.source_content_hash})
        };
        const doc = targetWiki?.path === item.path ? store.updateDocRow(db,targetWiki.id,payload,
          item.sizePolicy ? {skipWikiSizeValidation:true} : {}) : store.insertDocRow(db,payload);
        // Attachment ownership and backup reachability survive AI edits without a Source document.
        persistSpans(item,snapshot.id,body,ir,{docId:doc.id});
        for (const ref of db.prepare("SELECT * FROM wiki_blob_refs WHERE doc_id=? AND purpose='image'").all(doc.id)) {
          const analyses = (draft.imageAnalysis || []).filter((record) => record.blobId === ref.blob_id &&
            ir.images.some((image) => image.occurrenceId === record.occurrenceId && sourceRanges(item).some((range) => image.startUtf16 >= ir.blocks[range.first].startUtf16 && image.endUtf16 <= ir.blocks[range.last].endUtf16)));
          if (analyses.length) db.prepare('UPDATE wiki_blob_refs SET metadata_json=? WHERE id=?').run(JSON.stringify({...json(ref.metadata_json,{}),imageAnalysis:analyses}),ref.id);
        }
        return doc;
      });
      const receipt = {kind: 'wiki_batch', requestId, changeSetId: session.change_set_id, sourceId: raw.id,
        sourcePath: raw.path, wikiIds: docs.map((doc) => doc.id), paths: docs.map((doc) => doc.path), appliedAt: now(), coverage};
      db.prepare('INSERT INTO wiki_change_set_apply_requests VALUES(?,?,?,?,?)').run(requestId, session.change_set_id, inputDigest, JSON.stringify(receipt), now());
      db.prepare("UPDATE wiki_change_sets SET status='applied',coverage_json=?,applied_at=?,updated_at=? WHERE id=?")
        .run(JSON.stringify(coverage), now(), now(), session.change_set_id);
      for (const item of draft.items) db.prepare('UPDATE wiki_change_set_items SET status=? WHERE id=?').run(item.included === false ? 'skipped' : 'applied', item.id);
      update(session.id, {state: 'committed', phase: 'committed', receipt_json: JSON.stringify(receipt), revision: current.revision + 1});
      store.rebuildWikiIndex(db);
      store.appendEvent(db, 'knowledge_batch_apply', raw.id, 'Applied reviewed knowledge import', {sessionId: session.id, count: docs.length});
      return receipt;
    });
  }
  function cancel(input) {
    const session = row(input.sessionId);
    if (session.state === 'committed') return publicSession(session.id);
    controllers.get(session.id)?.abort();
    transaction(() => update(session.id, {cancel_requested: 1, revision: session.revision + 1, ...(controllers.has(session.id) ? {} : {state: 'canceled'})}));
    return publicSession(session.id);
  }
  function resume(input) {
    return transaction(() => {
      const session = row(input.sessionId);
      if (controllers.has(session.id) || ['committed','discarded'].includes(session.state)) fail('knowledge_resume_state');
      const nextState = session.change_set_id ? 'reviewing' : session.snapshot_id ? 'paused' : json(session.draft_json).body ? 'input_review' : 'capturing';
      update(session.id, {state: nextState, cancel_requested: 0, error_code: '', revision: session.revision + 1});
      return publicSession(session.id);
    });
  }
  async function updateAsset(input,runtime?) {
    const existing = store.getDocById(db, input.docId);
    if (!existing || existing.layer !== 'wiki') fail('knowledge_wiki_asset_edit_required');
    revision(existing.revision, input.expectedRevision);
    const occurrence = managedImages(existing.body_markdown).find((image) => image.occurrenceId === input.occurrenceId);
    if (!occurrence || occurrence.blobId !== input.blobId) fail('knowledge_asset_occurrence_changed');
    let blobId = occurrence.blobId;
    if (input.capture) {
      if (input.capture.kind !== 'image') fail('knowledge_capture_kind');
      const outputDir = path.join(root, 'wiki_assets', 'staging', id('replacement'));
      try {
        const result = await parse({file: input.capture.file, kind: 'image', outputDir}, null);
        saveImages(null, result.images); blobId = result.images[0].blobId;
      } finally {removeParsed(outputDir);}
    }
    const alt = boundedText(String(input.alt ?? occurrence.alt), 1000, 'image_description').replace(/[\[\]\r\n]/g, ' ');
    const replacement = input.unlink === true ? alt : '![' + alt + '](kb-asset:' + blobId + ')';
    const body = existing.body_markdown.slice(0, occurrence.startUtf16) + replacement + existing.body_markdown.slice(occurrence.endUtf16);
    const sizeContract=require('./wikiStoredSize').storedWikiSize(db,existing.id);
    const measured=sizeContract ? await require('./wikiStoredSize').measureStoredWikiEdit(db,existing,{bodyMarkdown:body},runtime) : null;
    if (!sizeContract && body.length > maxChars) fail('knowledge_page_too_large');
    return transaction(() => {
      revision(store.getDocById(db, input.docId)?.revision, input.expectedRevision);
      const updated = store.updateDocRow(db, input.docId, {bodyMarkdown: body},{wikiSizeValidation:measured});
      return {ok: true, docId: updated.id, revision: updated.revision, path: updated.path};
    });
  }
  function discard(input) {
    const session = row(input.sessionId);
    if (controllers.has(session.id) || session.state === 'committed') fail('knowledge_discard_state');
    return transaction(() => {
      if (session.change_set_id) {
        db.prepare('DELETE FROM wiki_change_set_items WHERE change_set_id=?').run(session.change_set_id);
        db.prepare("UPDATE wiki_change_sets SET status='rejected',updated_at=? WHERE id=?").run(now(), session.change_set_id);
      }
      db.prepare('DELETE FROM wiki_blob_refs WHERE session_id=?').run(session.id);
      update(session.id, {state: 'discarded', snapshot_id: null, draft_json: '{}', revision: session.revision + 1});
      return publicSession(session.id);
    });
  }
  function sourcePreview(input) {
    const session = row(input.sessionId);
    const snapshot = session.snapshot_id ? sourceData(session) : null;
    let body = snapshot ? snapshot.body : json(session.draft_json).body || '';
    if (input.elementId) {
      const draft=json(session.draft_json,{}),item=draft.items?.find(item=>item.id===input.itemId);
      const element=draft.documentElements?.elements?.find(e=>e.id===input.elementId);
      if (!snapshot || !item || !element || ![...(item.primaryElementIds || []),...(item.contextElementIds || [])].includes(element.id)) fail('knowledge_item_not_found');
      body=body.slice(element.startUtf16,element.endUtf16);
    } else if (input.itemId) {
      const item = json(session.draft_json,{}).items?.find((item) => item.id === input.itemId);
      if (!snapshot || !item) fail('knowledge_item_not_found');
      body = sourceText(snapshot.body,snapshot.ir,item);
    }
    const start = Math.max(0, Math.min(body.length, Math.floor(Number(input.offset) || 0)));
    return {body: body.slice(start, start + 20000), offset: start, total: body.length};
  }
  async function shutdown() {
    const activeSessions=[...controllers.keys()];
    for (const controller of controllers.values()) controller.abort();
    for (const controller of reviewControllers.values()) controller.abort();
    await Promise.allSettled([...settlements]);
    db.transaction(() => {
      for (const sessionId of activeSessions) {
        if (row(sessionId).state !== 'committed') update(sessionId, {state: 'paused', cancel_requested: 1, error_code: 'knowledge_interrupted'});
      }
    }).immediate();
    stopped = true; clearInterval(heartbeat);
    db.prepare("DELETE FROM wiki_import_lease WHERE name='writer' AND owner=? AND epoch=?").run(owner, lease);
    return {ok: true};
  }
  return {
    create, createWikiDraft, legacy: {createFromSource}, extract, resolveImage, patchInput, prepareImportSnapshot, plan, review, recheck, reviewHistory, patchDraft, apply, cancel, resume, discard, sourcePreview, updateAsset,
    generateImport: (input,runtime) => require('./importGeneration').generateImportedWiki({get:input=>publicSession(input.sessionId),extract,prepareImportSnapshot,plan,review,resume},input,runtime),
    stageSources: (input) => {
      fence();
      const key=boundedText(input.requestId,100,'request_id'),digest=hash(JSON.stringify(input));
      const current=stagingRequests.get(key);
      if(current) {
        if(current.digest!==digest)fail('knowledge_request_conflict');
        return current.promise;
      }
      const promise=require('./importSources').stageImportSources({root,db,config,create,seedCanonical,transaction},input)
        .finally(()=>stagingRequests.delete(key));
      stagingRequests.set(key,{digest,promise});
      return promise;
    },
    get: (input) => publicSession(input.sessionId,true,input.progressOnly === true),
    list: (input:any={}) => (input.batchId
      ? db.prepare("SELECT id FROM wiki_import_sessions WHERE state!='discarded' AND json_extract(input_json,'$.importBatch.id')=? ORDER BY json_extract(input_json,'$.importBatch.index') LIMIT 200").all(boundedText(input.batchId,100,'batch_id'))
      : db.prepare("SELECT id FROM wiki_import_sessions WHERE state!='discarded' ORDER BY updated_at DESC LIMIT 100").all()).map((value) => {
      const session = publicSession(value.id,false,true); delete session.draft; return session;
    }),
    previewAsset: (input) => previewAsset(root, db, input.owner, input.blobId),
    exportArchive: (input) => require('./kbArchiveV3').exportArchive(root, input, config),
    previewArchive: async (input) => {
      const zipPath=boundedText(input.zipPath,4096,'zip_path');
      const {archiveDigest,verifyArchive}=require('./archivePreview');
      const archiveHash=await archiveDigest(zipPath);
      const result=await wiki.importKbZip(root,{zipPath,previewOnly:true},config);
      await verifyArchive(zipPath,archiveHash);
      return {...result,archiveHash};
    },
    collectAssets: () => { fence(); return require('./assetGc').collectUnusedAssets(root, db); },
    listAssets: (input) => listAssets(db, String(input.docId || ''), Number(input.offset || 0)),
    assetPath: (input) => {
      authorizeAsset(db, input.owner, input.blobId);
      const original = input.owner.sessionId ? json(row(input.owner.sessionId).input_json).root : null;
      return {path: objectPath(root, input.blobId), mime: readyBlob(db, input.blobId).detected_mime,
        name: original?.blobId === input.blobId ? path.basename(original.name.replace(/\\/g, '/')) : ''};
    },
    shutdown, db
  };
}
module.exports = { createImportService };
