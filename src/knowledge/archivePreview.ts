const fs=require('node:fs');
const crypto=require('node:crypto');
async function archiveDigest(file) {
  const digest=crypto.createHash('sha256');
  for await (const bytes of fs.createReadStream(file)) digest.update(bytes);
  return digest.digest('hex');
}
async function verifyArchive(file,expected) {
  if (expected && (!/^[a-f0-9]{64}$/.test(expected) || await archiveDigest(file)!==expected)) throw new Error('knowledge_archive_changed');
}
function previewDocuments(docs,find) {
  const conflicts=docs.filter(doc=>find(doc.path));
  return {preview:true,scanned:docs.length,newCount:docs.length-conflicts.length,conflictCount:conflicts.length,
    wikiCount:docs.filter(doc=>doc.layer==='wiki').length,sourceCount:docs.filter(doc=>doc.layer==='raw').length,
    conflictPaths:conflicts.slice(0,20).map(doc=>doc.path)};
}
module.exports={archiveDigest,verifyArchive,previewDocuments};
