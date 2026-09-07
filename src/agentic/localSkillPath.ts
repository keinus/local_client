const fs = require('node:fs');
const path = require('node:path');

function isLocalSkillPath(base, target) {
  try {
    const relative = path.relative(fs.realpathSync(base), fs.realpathSync(target));
    return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  } catch {
    return false;
  }
}

module.exports = { isLocalSkillPath };
