/* Compatibility command: Source-only UI was retired; verify the current Wiki editor. */
const {main} = require('./smoke-knowledge-kb-lifecycle-ui');
main().catch(error=>{console.error('SMOKE FAIL:',error.stack || error);process.exitCode=1;});
