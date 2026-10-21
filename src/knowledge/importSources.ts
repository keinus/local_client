const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {fromMarkdown} = require('mdast-util-from-markdown');
const {LIMITS, boundedText, fail, hash, managedImages, json} = require('./contracts');
const {prepareImage} = require('./documentParser');
const wiki = require('../wikiStore');

const MAX_IMPORT_DOCUMENTS = 200;
function documentKind(name) {
  if (/\.pdf$/i.test(name)) return 'pdf';
  if (/\.docx$/i.test(name)) return 'docx';
  if (/\.html?$/i.test(name)) return 'html';
  if (/\.(png|jpe?g|webp|gif)$/i.test(name)) return 'image';
  return 'text';
}
function validateBatch(value) {
  const id = boundedText(value.id,100,'batch_id');
  const label = boundedText(value.label,600,'batch_label');
  const targetPath = boundedText(value.targetPath,1000,'import_path');
  if (!id || !Number.isSafeInteger(value.index) || value.index < 0 || value.index >= MAX_IMPORT_DOCUMENTS ||
      !targetPath.startsWith('wiki/') || !targetPath.endsWith('.md') || /[\\\x00-\x1f:*?"<>|]/.test(targetPath) ||
      targetPath.split('/').some(part=>!part || part==='.' || part==='..')) fail('knowledge_invalid_import_batch');
  return {id,label,index:value.index,targetPath};
}
function inside(root,file) {
  const relative = path.relative(root,file);
  return relative !== '' && !relative.startsWith('..'+path.sep) && relative !== '..' && !path.isAbsolute(relative);
}
function markdownNodes(body) {
  const nodes = [], definitions = new Map();
  const visit = node => {
    if (node.type === 'definition') definitions.set(node.identifier,node);
    if (['image','imageReference','link','linkReference'].includes(node.type)) nodes.push(node);
    for (const child of node.children || []) visit(child);
  };
  visit(fromMarkdown(body));
  return nodes.map(node=>({...node,url:node.url || definitions.get(node.identifier)?.url || '',title:node.title || definitions.get(node.identifier)?.title || ''}));
}
function markdownTitle(title) {
  return title ? ' "'+String(title).replace(/\\/g,'\\\\').replace(/"/g,'\\"').replace(/[\r\n]/g,' ')+'"' : '';
}
function linkLabel(body,node,edits=[]) {
  if(!node.children?.length)return node.url;
  const start=node.children[0].position.start.offset,end=node.children.at(-1).position.end.offset;
  let label=body.slice(start,end);
  // A clickable figure has both image and link nodes. Incorporate the image
  // rewrite into its enclosing link before replacing that link's full span.
  for(const edit of edits.filter(edit=>edit.start>=start && edit.end<=end).sort((a,b)=>b.start-a.start)) {
    label=label.slice(0,edit.start-start)+edit.text+label.slice(edit.end-start);
    edits.splice(edits.indexOf(edit),1);
  }
  return label;
}
function readUtf8(file) {
  return new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(file));
}
function localTarget(root,file,url) {
  if (!url || /^(?:[a-z][a-z\d+.-]*:|\/|#)/i.test(url)) return null;
  let decoded;
  try {decoded = decodeURIComponent(url.split(/[?#]/)[0]);} catch {return null;}
  const target = path.resolve(path.dirname(file),decoded);
  if (!inside(root,target)) return null;
  try {const real=fs.realpathSync(target);return inside(root,real) && fs.statSync(real).isFile() ? real : null;} catch {return null;}
}
async function prepareMarkdown(body,file,root,targets,stage) {
  if (/kb-asset:/i.test(body)) fail('knowledge_untrusted_asset_reference');
  const edits = [], images = [], warnings = [], unresolved = [], seen = new Set();
  for (const node of markdownNodes(body).sort((a,b)=>Number(b.type.startsWith('image'))-Number(a.type.startsWith('image')))) {
    const target = localTarget(root,file,node.url);
    if (node.type.startsWith('image')) {
      if (!target || documentKind(target) !== 'image') {
        warnings.push('이미지를 가져오지 못했습니다: '+node.url);
        continue;
      }
      if (fs.statSync(target).size > LIMITS.imageBytes) fail('knowledge_image_size_limit');
      const image = await prepareImage(fs.readFileSync(target),stage);
      if (!seen.has(image.blobId)) {images.push(image);seen.add(image.blobId);}
      if (images.length > LIMITS.images) fail('knowledge_image_count_limit');
      const alt=[...new Set([node.alt,node.title].filter(Boolean))].join(' · ').replace(/[\[\]\r\n]/g,' ');
      edits.push({start:node.position.start.offset,end:node.position.end.offset,text:'!['+alt+'](kb-asset:'+image.blobId+')'});
    } else if (target && targets.has(target)) {
      const label=linkLabel(body,node,edits);
      const fragment=node.url.includes('#') ? '#'+node.url.split('#').slice(1).join('#') : '';
      edits.push({start:node.position.start.offset,end:node.position.end.offset,text:'['+label+'](wiki:'+targets.get(target)+fragment+markdownTitle(node.title)+')'});
    }
  }
  for (const edit of edits.sort((a,b)=>b.start-a.start)) body=body.slice(0,edit.start)+edit.text+body.slice(edit.end);
  return {body,images,extraction:{imageCount:managedImages(body).length,unresolved,warnings:[...new Set(warnings)],accepted:false,parserVersion:'markdown-folder-v1'}};
}
function sourceFiles(root) {
  const rows = [];
  let visited=0,total=0;
  const visit = directory => {
    for (const entry of fs.readdirSync(directory,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
      if (++visited > LIMITS.entries) fail('knowledge_import_entry_limit');
      if (entry.isSymbolicLink()) continue;
      const file=path.join(directory,entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile() && /\.(md|markdown|txt|pdf|docx|html?|png|jpe?g|webp|gif)$/i.test(entry.name)) {
        const real=fs.realpathSync(file);
        if (!inside(root,real)) fail('knowledge_import_path');
        const size=fs.statSync(real).size;
        if (size > LIMITS.documentBytes) fail('knowledge_document_size_limit',entry.name);
        total+=size;
        if (total > LIMITS.expandedBytes) fail('knowledge_import_size_limit');
        rows.push({file:real,name:path.relative(root,real).split(path.sep).join('/'),size});
      }
    }
  };
  visit(root);
  const referenced=new Set();
  for (const row of rows.filter(row=>/\.(md|markdown)$/i.test(row.name))) {
    if (row.size > LIMITS.textBytes) fail('knowledge_input_limit','text');
    for (const node of markdownNodes(readUtf8(row.file)).filter(node=>node.type.startsWith('image'))) {
      const target=localTarget(root,row.file,node.url);if(target)referenced.add(target);
    }
  }
  return rows.filter(row=>documentKind(row.name)!=='image' || !referenced.has(row.file));
}

async function stageImportSources(context,input) {
  const {root,db,create,seedCanonical,transaction}=context;
  const requestId=boundedText(input.requestId,100,'request_id');
  if (input.kind==='archive') fail('knowledge_archive_restore_required');
  if (!requestId || input.kind!=='folder') fail('knowledge_invalid_import_batch');
  const collection=boundedText(String(input.collectionPath || 'wiki').replace(/\/+$/,''),400,'collection_path');
  if (collection!=='wiki' && !collection.startsWith('wiki/')) fail('knowledge_invalid_collection_path');
  const sourcePath=fs.realpathSync(boundedText(input.path,4096,'source_path'));
  const batchId='batch_'+hash(requestId).slice(0,32);
  const label=path.basename(sourcePath);
  const bucket=collection+'/'+wiki.slugify(label).slice(0,60)+'-'+batchId.slice(-12);
  const prior=db.prepare("SELECT id,input_json FROM wiki_import_sessions WHERE json_extract(input_json,'$.importBatch.id')=? ORDER BY json_extract(input_json,'$.importBatch.index')").all(batchId);
  // Reopening a completed staging request must not reread a changed source or
  // replace an already generated draft. Resume uses the persisted originals.
  if (prior.length) {
    if (prior.some(row=>json(row.input_json).importSourceIdentity !== hash(JSON.stringify([input.kind,sourcePath,collection])))) fail('knowledge_request_conflict');
    if(prior.every(row=>json(row.input_json).importStagingComplete))return {batchId,label,sessions:prior.map(row=>({id:row.id})),warnings:[]};
  }
  const stagingRoot=path.resolve(root,'wiki_assets','staging');
  fs.mkdirSync(stagingRoot,{recursive:true});
  const stage=fs.mkdtempSync(path.join(stagingRoot,'source-import-'));
  const sessions=[];
  try {
    if (!fs.statSync(sourcePath).isDirectory()) fail('knowledge_import_folder_required');
    const rows=sourceFiles(sourcePath);
    if (!rows.length) fail('knowledge_import_empty');
    if (rows.length > MAX_IMPORT_DOCUMENTS) fail('knowledge_import_document_limit');
    const targets=new Map();
    for (const [index,row] of rows.entries()) {
      const parts=row.name.replace(/\.[^.]+$/,'').split('/').map(part=>wiki.slugify(part).slice(0,60) || 'document');
      row.targetPath=bucket+'/'+parts.slice(0,-1).join('/')+(parts.length>1?'/':'')+parts.at(-1)+'-'+(index+1)+'.md';
      targets.set(row.file,row.targetPath);
    }
    if(prior.length>rows.length)fail('knowledge_request_conflict');
    for (const [index,row] of rows.entries()) {
      const importBatch=validateBatch({id:batchId,label,index,targetPath:row.targetPath});
      const file=row.file;
      const canonical=/\.(md|markdown)$/i.test(row.name) ? await prepareMarkdown(readUtf8(file),file,sourcePath,targets,stage) : null;
      const created=create({requestId:batchId+'-'+index,title:path.basename(row.name).replace(/\.[^.]+$/,''),
        collectionPath:path.posix.dirname(row.targetPath),importBatch,
        capture:{file,size:row.size,name:row.name,kind:documentKind(row.name),source:{requestedUrl:pathToFileURL(file).href}}});
      sessions.push({id:created.id});
      transaction(()=>db.prepare('UPDATE wiki_import_sessions SET input_json=json_set(input_json,\'$.importSourceIdentity\',?) WHERE id=?')
        .run(hash(JSON.stringify([input.kind,sourcePath,collection])),created.id));
      if(canonical && created.state==='capturing')seedCanonical(created.id,canonical);
    }
    transaction(()=>db.prepare("UPDATE wiki_import_sessions SET input_json=json_set(input_json,'$.importStagingComplete',json('true')) WHERE json_extract(input_json,'$.importBatch.id')=?").run(batchId));
    return {batchId,label,sessions,warnings:[]};
  } catch (error) {
    // A failed staging pass cannot masquerade as a complete import. Already
    // captured documents remain in the drafts list for explicit recovery.
    if(sessions.length) error.message+='; '+sessions.length+'개 원문이 초안에 보관되었습니다.';
    throw error;
  } finally {
    if(!inside(stagingRoot,path.resolve(stage)))throw new Error('knowledge_staging_path');
    fs.rmSync(stage,{recursive:true,force:true});
  }
}

module.exports={stageImportSources,validateBatch,documentKind,MAX_IMPORT_DOCUMENTS};
