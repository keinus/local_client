const { createHarness, waitFor, click, viewport, assert, sleep } = require('./chat-usability-smoke-utils');

async function checkKnowledgeSurfaces() {
  const harness = await createHarness('knowledge-surfaces');
  const client = harness.client;
  const snapshots = [];
  try {
    await click(client, '[data-view="knowledge"]');
    await waitFor(client, "document.querySelector('#view-knowledge:not(.hidden) .knowledge-stage-body')");
    for (const theme of ['dark', 'light']) {
      await client.evaluate(`document.documentElement.dataset.theme = '${theme}'; true;`);
      for (const width of [1440, 760]) {
        await viewport(client, width, 900);
        await sleep(180);
        const snapshot = await client.evaluate(`(() => {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 1;
          const context = canvas.getContext('2d', { willReadFrequently: true });
          const background = (element) => {
            for (let current = element; current; current = current.parentElement) {
              context.clearRect(0, 0, 1, 1);
              context.fillStyle = getComputedStyle(current).backgroundColor;
              context.fillRect(0, 0, 1, 1);
              const rgba = [...context.getImageData(0, 0, 1, 1).data];
              if (rgba[3] >= 250) return rgba.slice(0, 3);
            }
            return null;
          };
          const selectors = ['#view-knowledge', '.knowledge-shell-header', '.knowledge-stage-body'];
          return {
            url: location.href, title: document.title,
            textLength: document.querySelector('#view-knowledge')?.textContent.trim().length || 0,
            overflow: document.documentElement.scrollWidth > innerWidth + 1,
            errors: window.__usabilityErrors || [],
            surfaces: selectors.map(selector => {
              const element = document.querySelector(selector);
              return { selector, visible: Boolean(element?.getClientRects().length), background: element ? background(element) : null };
            })
          };
        })()`);
        assert(snapshot.url.includes('/build/renderer/index.html') && snapshot.title.length > 0, 'Knowledge page identity changed');
        assert(snapshot.textLength > 20, 'Knowledge rendered an empty page');
        assert(!snapshot.overflow, `Knowledge page overflow at ${width}px`);
        assert(snapshot.errors.length === 0, `Knowledge runtime errors: ${JSON.stringify(snapshot.errors)}`);
        for (const surface of snapshot.surfaces) {
          assert(surface.visible && surface.background, `Knowledge surface missing: ${surface.selector}`);
          const brightness = surface.background.reduce((sum, channel) => sum + channel, 0) / 3;
          assert(theme === 'dark' ? brightness < 128 : brightness > 128,
            `Knowledge ${theme} surface mismatch at ${width}px: ${JSON.stringify(surface)}`);
        }
        await harness.capture(`knowledge-${theme}-${width}`);
        snapshots.push({ theme, width, surfaces: snapshot.surfaces });
      }
    }
    return { checks: snapshots.length, screenshotDirectory: harness.outputDir };
  } finally {
    await harness.close();
  }
}

module.exports = { checkKnowledgeSurfaces };
