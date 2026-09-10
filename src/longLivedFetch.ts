const { Agent, fetch: undiciFetch } = require('undici');

const longLivedDispatcher = new Agent({
  bodyTimeout: 0,
  headersTimeout: 0,
  pipelining: 0
});

async function longLivedFetch(url, options: any = {}) {
  return await undiciFetch(url, {
    ...options,
    dispatcher: options.dispatcher || longLivedDispatcher
  });
}

module.exports = {
  longLivedFetch
};
