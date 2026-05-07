const FRAME_SEPARATOR_RE = /\r?\n\r?\n/;

function shiftSseFrames(buffer) {
  let remaining = String(buffer || '');
  const frames = [];

  while (true) {
    const match = FRAME_SEPARATOR_RE.exec(remaining);
    if (!match) break;
    frames.push(remaining.slice(0, match.index));
    remaining = remaining.slice(match.index + match[0].length);
  }

  return { frames, remaining };
}

function extractSseDataLines(frame) {
  return String(frame || '')
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trimStart());
}

module.exports = {
  shiftSseFrames,
  extractSseDataLines
};
