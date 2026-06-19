const {
  hasAgenticDocsFolder,
  listAgenticDocsFiles,
  readAgenticDocsFile,
  searchAgenticDocs
} = require('../docsFolderStore');

function toolSpec(name, description, parameters) {
  return {
    type: 'function',
    function: {
      name,
      description,
      parameters
    }
  };
}

function createDocsTools(options: any = {}) {
  const dataRoot = options.dataRoot;
  const checkFn = () => hasAgenticDocsFolder(dataRoot);
  return {
    docs_list: {
      toolset: 'docs',
      readOnly: true,
      checkFn,
      spec: toolSpec('docs_list', 'List files from the configured offline Agentic docs folder.', {
        type: 'object',
        properties: {
          limit: { type: 'integer', minimum: 1, maximum: 500 }
        },
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        return listAgenticDocsFiles(dataRoot, input);
      }
    },
    docs_search: {
      toolset: 'docs',
      readOnly: true,
      checkFn,
      spec: toolSpec('docs_search', 'Search Markdown/Text files in the configured offline Agentic docs folder.', {
        type: 'object',
        properties: {
          query: { type: 'string' },
          limit: { type: 'integer', minimum: 1, maximum: 50 }
        },
        required: ['query'],
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        return searchAgenticDocs(dataRoot, input);
      }
    },
    docs_read: {
      toolset: 'docs',
      readOnly: true,
      checkFn,
      spec: toolSpec('docs_read', 'Read one file from the configured offline Agentic docs folder by relative path.', {
        type: 'object',
        properties: {
          path: { type: 'string' },
          docId: { type: 'string' },
          offset: { type: 'integer', minimum: 0 },
          limit: { type: 'integer', minimum: 1000, maximum: 60000 }
        },
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        return readAgenticDocsFile(dataRoot, input);
      }
    }
  };
}

module.exports = {
  createDocsTools
};
