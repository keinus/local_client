#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

const DEFAULT_INPUT = '/tmp/enterprise-attack.json';
const DEFAULT_OUTPUT = path.join(process.cwd(), 'mitre');

function parseArgs(argv) {
  const args = {
    input: DEFAULT_INPUT,
    output: DEFAULT_OUTPUT
  };

  for (let index = 2; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--input') {
      args.input = argv[index + 1];
      index += 1;
    } else if (arg === '--output') {
      args.output = argv[index + 1];
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return args;
}

function isActive(object) {
  return object && !object.revoked && !object.x_mitre_deprecated;
}

function getAttackRef(object) {
  const refs = Array.isArray(object.external_references) ? object.external_references : [];
  return refs.find((ref) => ref.source_name === 'mitre-attack' && ref.external_id) || refs.find((ref) => ref.source_name === 'mitre-attack') || {};
}

function getAttackId(object) {
  return getAttackRef(object).external_id || '';
}

function getAttackUrl(object) {
  return getAttackRef(object).url || '';
}

function compareAttackObjects(left, right) {
  return getAttackId(left).localeCompare(getAttackId(right), 'en', { numeric: true, sensitivity: 'base' });
}

function cleanText(value) {
  return String(value || '')
    .replace(/\(Citation:[^)]+\)/g, '')
    .replace(/\[([^\]]+)\]\(https:\/\/attack\.mitre\.org\/[^)]+\)/g, '$1')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function yamlQuote(value) {
  return JSON.stringify(String(value || ''));
}

function yamlScalarList(name, values) {
  if (!values.length) {
    return [`${name}: []`];
  }

  return [
    `${name}:`,
    ...values.map((value) => `  - ${yamlQuote(value)}`)
  ];
}

function markdownCell(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/\r?\n/g, '<br>')
    .replace(/\|/g, '\\|');
}

function firstParagraph(value) {
  const cleaned = cleanText(value);
  return cleaned
    .split(/\n\s*\n/)[0]
    .replace(/\s*This mitigation can be implemented through the following measures:\s*$/i, '')
    .trim();
}

function inlineText(value) {
  return cleanText(value)
    .replace(/\s*\n\s*/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function markdownTable(headers, rows, emptyText) {
  if (!rows.length) {
    return `${emptyText}\n`;
  }

  const lines = [
    `| ${headers.map(markdownCell).join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`
  ];

  for (const row of rows) {
    lines.push(`| ${row.map(markdownCell).join(' | ')} |`);
  }

  return `${lines.join('\n')}\n`;
}

function safeFileBase(name) {
  const base = String(name || 'unnamed')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' - ')
    .replace(/\s+/g, ' ')
    .replace(/\s+-\s+/g, ' - ')
    .replace(/[. ]+$/g, '')
    .trim();

  return base || 'unnamed';
}

function truncateFileBase(base, suffix) {
  const maxBaseLength = 180 - suffix.length;
  if (base.length <= maxBaseLength) {
    return base;
  }

  return base.slice(0, maxBaseLength).replace(/[. -]+$/g, '');
}

function buildFileNames(techniques) {
  const baseCounts = new Map();
  const safeBases = new Map();

  for (const technique of techniques) {
    const safeBase = safeFileBase(technique.name);
    safeBases.set(technique.id, safeBase);
    baseCounts.set(safeBase.toLowerCase(), (baseCounts.get(safeBase.toLowerCase()) || 0) + 1);
  }

  const used = new Set();
  const fileNames = new Map();

  for (const technique of techniques) {
    const attackId = getAttackId(technique);
    const safeBase = safeBases.get(technique.id);
    const needsId = baseCounts.get(safeBase.toLowerCase()) > 1;
    const suffix = needsId && attackId ? ` - ${attackId}` : '';
    let fileBase = `${truncateFileBase(safeBase, suffix)}${suffix}`;
    let fileName = `${fileBase}.md`;
    let dedupe = 2;

    while (used.has(fileName.toLowerCase())) {
      const dedupeSuffix = attackId ? ` - ${attackId}-${dedupe}` : ` - ${dedupe}`;
      fileBase = `${truncateFileBase(safeBase, dedupeSuffix)}${dedupeSuffix}`;
      fileName = `${fileBase}.md`;
      dedupe += 1;
    }

    used.add(fileName.toLowerCase());
    fileNames.set(technique.id, fileName);
  }

  return fileNames;
}

function mapTactics(bundleObjects) {
  const tacticsByShortname = new Map();
  const tactics = bundleObjects
    .filter((object) => object.type === 'x-mitre-tactic' && isActive(object))
    .sort(compareAttackObjects);

  for (const tactic of tactics) {
    if (tactic.x_mitre_shortname) {
      tacticsByShortname.set(tactic.x_mitre_shortname, tactic);
    }
  }

  return tacticsByShortname;
}

function getTechniqueTactics(technique, tacticsByShortname) {
  const phases = Array.isArray(technique.kill_chain_phases) ? technique.kill_chain_phases : [];
  return phases
    .filter((phase) => phase.kill_chain_name === 'mitre-attack')
    .map((phase) => {
      const tactic = tacticsByShortname.get(phase.phase_name);
      return {
        id: tactic ? getAttackId(tactic) : '',
        name: tactic ? tactic.name : phase.phase_name,
        shortname: phase.phase_name
      };
    })
    .sort((left, right) => left.id.localeCompare(right.id, 'en', { numeric: true, sensitivity: 'base' }));
}

function buildRelationshipMaps(bundleObjects, byId) {
  const mitigationsByTechnique = new Map();
  const parentBySubtechnique = new Map();
  const subtechniquesByParent = new Map();

  const relationships = bundleObjects.filter((object) => object.type === 'relationship' && isActive(object));
  for (const relationship of relationships) {
    if (relationship.relationship_type === 'mitigates') {
      const mitigation = byId.get(relationship.source_ref);
      const technique = byId.get(relationship.target_ref);
      if (mitigation && technique && mitigation.type === 'course-of-action' && technique.type === 'attack-pattern') {
        const entries = mitigationsByTechnique.get(technique.id) || [];
        entries.push({
          mitigation,
          relationship,
          note: cleanText(relationship.description)
        });
        mitigationsByTechnique.set(technique.id, entries);
      }
    }

    if (relationship.relationship_type === 'subtechnique-of') {
      const subtechnique = byId.get(relationship.source_ref);
      const parent = byId.get(relationship.target_ref);
      if (subtechnique && parent && subtechnique.type === 'attack-pattern' && parent.type === 'attack-pattern') {
        parentBySubtechnique.set(subtechnique.id, parent);
        const children = subtechniquesByParent.get(parent.id) || [];
        children.push(subtechnique);
        subtechniquesByParent.set(parent.id, children);
      }
    }
  }

  for (const entries of mitigationsByTechnique.values()) {
    entries.sort((left, right) => compareAttackObjects(left.mitigation, right.mitigation));
  }

  for (const children of subtechniquesByParent.values()) {
    children.sort(compareAttackObjects);
  }

  return {
    mitigationsByTechnique,
    parentBySubtechnique,
    subtechniquesByParent
  };
}

function frontMatterForTechnique(context) {
  const {
    collection,
    technique,
    techniqueType,
    tactics,
    mitigations,
    parent,
    subtechniques,
    generatedAt
  } = context;

  const lines = [
    '---',
    'source: "MITRE ATT&CK Enterprise STIX 2.1"',
    `collection_version: ${yamlQuote(collection.x_mitre_version || '')}`,
    `attack_spec_version: ${yamlQuote(collection.x_mitre_attack_spec_version || '')}`,
    'domain: "enterprise-attack"',
    `generated_at: ${yamlQuote(generatedAt)}`,
    `attack_id: ${yamlQuote(getAttackId(technique))}`,
    `stix_id: ${yamlQuote(technique.id)}`,
    `type: ${yamlQuote(techniqueType)}`,
    `name: ${yamlQuote(technique.name)}`,
    `url: ${yamlQuote(getAttackUrl(technique))}`,
    `parent_attack_id: ${yamlQuote(parent ? getAttackId(parent) : '')}`,
    `parent_name: ${yamlQuote(parent ? parent.name : '')}`,
    `mitigation_count: ${mitigations.length}`,
    `subtechnique_count: ${subtechniques.length}`,
    ...yamlScalarList('platforms', Array.isArray(technique.x_mitre_platforms) ? technique.x_mitre_platforms : []),
    'tactics:'
  ];

  if (tactics.length) {
    for (const tactic of tactics) {
      lines.push(`  - id: ${yamlQuote(tactic.id)}`);
      lines.push(`    name: ${yamlQuote(tactic.name)}`);
      lines.push(`    shortname: ${yamlQuote(tactic.shortname)}`);
    }
  } else {
    lines.push('  []');
  }

  lines.push('mitigations:');
  if (mitigations.length) {
    for (const entry of mitigations) {
      lines.push(`  - id: ${yamlQuote(getAttackId(entry.mitigation))}`);
      lines.push(`    name: ${yamlQuote(entry.mitigation.name)}`);
    }
  } else {
    lines.push('  []');
  }

  lines.push('---');
  return lines.join('\n');
}

function techniqueLink(technique, fileNames) {
  const fileName = fileNames.get(technique.id);
  return fileName ? `[[${fileName}|${getAttackId(technique)} ${technique.name}]]` : `${getAttackId(technique)} ${technique.name}`;
}

function renderTechniquePage(context) {
  const {
    collection,
    technique,
    techniqueType,
    tactics,
    mitigations,
    parent,
    subtechniques,
    fileNames,
    generatedAt
  } = context;

  const attackId = getAttackId(technique);
  const attackUrl = getAttackUrl(technique);
  const platforms = Array.isArray(technique.x_mitre_platforms) ? technique.x_mitre_platforms : [];
  const permissions = Array.isArray(technique.x_mitre_permissions_required) ? technique.x_mitre_permissions_required : [];
  const dataSources = Array.isArray(technique.x_mitre_data_sources) ? technique.x_mitre_data_sources : [];
  const description = cleanText(technique.description);
  const detection = cleanText(technique.x_mitre_detection);

  const lines = [
    frontMatterForTechnique(context),
    '',
    `# ${technique.name}`,
    '',
    '## ATT&CK Identity',
    '',
    `- ATT&CK ID: \`${attackId || 'unknown'}\``,
    `- STIX ID: \`${technique.id}\``,
    `- Type: \`${techniqueType}\``,
    '- Domain: `enterprise-attack`',
    `- Collection version: \`${collection.x_mitre_version || 'unknown'}\``,
    `- ATT&CK spec version: \`${collection.x_mitre_attack_spec_version || 'unknown'}\``,
    attackUrl ? `- URL: <${attackUrl}>` : '- URL: none',
    parent ? `- Parent technique: ${techniqueLink(parent, fileNames)}` : '- Parent technique: none',
    '',
    '## Tactics',
    '',
    markdownTable(
      ['Tactic ID', 'Tactic', 'Shortname'],
      tactics.map((tactic) => [tactic.id, tactic.name, `\`${tactic.shortname}\``]),
      '_No tactic mapping was present in the STIX object._'
    ).trim(),
    '',
    '## Technique Description',
    '',
    description || '_No description was present in the STIX object._',
    '',
    '## Platforms And Requirements',
    '',
    markdownTable(
      ['Field', 'Values'],
      [
        ['Platforms', platforms.length ? platforms.join(', ') : 'None listed'],
        ['Permissions required', permissions.length ? permissions.join(', ') : 'None listed'],
        ['Data sources', dataSources.length ? dataSources.join(', ') : 'None listed']
      ],
      '_No platform metadata was present in the STIX object._'
    ).trim(),
    '',
    '## Mitigations',
    '',
    markdownTable(
      ['Mitigation ID', 'Mitigation', 'Technique-specific note'],
      mitigations.map((entry) => [
        getAttackId(entry.mitigation),
        entry.mitigation.name,
        entry.note || 'No relationship note listed'
      ]),
      '_No mitigation mapping was present in the STIX data._'
    ).trim()
  ];

  if (mitigations.length) {
    lines.push('', '## Mitigation Details', '');
    for (const entry of mitigations) {
      const mitigation = entry.mitigation;
      const mitigationId = getAttackId(mitigation);
      const mitigationUrl = getAttackUrl(mitigation);
      const mitigationDescription = firstParagraph(mitigation.description);

      lines.push(`### ${mitigationId} ${mitigation.name}`, '');
      if (entry.note) {
        lines.push(`- Technique-specific note: ${inlineText(entry.note)}`);
      }
      if (mitigationDescription) {
        lines.push(`- General mitigation description: ${mitigationDescription}`);
      }
      if (mitigationUrl) {
        lines.push(`- URL: <${mitigationUrl}>`);
      }
      lines.push('');
    }
  }

  lines.push('## Related Sub-techniques', '');
  lines.push(markdownTable(
    ['Sub-technique ID', 'Sub-technique'],
    subtechniques.map((subtechnique) => [getAttackId(subtechnique), techniqueLink(subtechnique, fileNames)]),
    '_No child sub-techniques are mapped to this technique._'
  ).trim());

  if (detection) {
    lines.push('', '## Detection Notes', '', detection);
  }

  lines.push(
    '',
    '## Source',
    '',
    '- Source dataset: MITRE ATT&CK Enterprise STIX 2.1',
    `- Collection version: \`${collection.x_mitre_version || 'unknown'}\``,
    `- Collection modified: \`${collection.modified || 'unknown'}\``,
    `- Generated at: \`${generatedAt}\``,
    '- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>',
    attackUrl ? `- Technique URL: <${attackUrl}>` : '- Technique URL: none',
    ''
  );

  return `${lines.join('\n')}\n`;
}

function renderIndex(context) {
  const {
    collection,
    techniques,
    fileNames,
    tacticsByShortname,
    mitigationsByTechnique,
    generatedAt
  } = context;

  const topLevelCount = techniques.filter((technique) => !technique.x_mitre_is_subtechnique).length;
  const subtechniqueCount = techniques.length - topLevelCount;
  const tacticCounts = new Map();

  for (const technique of techniques) {
    for (const tactic of getTechniqueTactics(technique, tacticsByShortname)) {
      tacticCounts.set(tactic.name, (tacticCounts.get(tactic.name) || 0) + 1);
    }
  }

  const lines = [
    '---',
    'source: "MITRE ATT&CK Enterprise STIX 2.1"',
    `collection_version: ${yamlQuote(collection.x_mitre_version || '')}`,
    `attack_spec_version: ${yamlQuote(collection.x_mitre_attack_spec_version || '')}`,
    'domain: "enterprise-attack"',
    `generated_at: ${yamlQuote(generatedAt)}`,
    `technique_count: ${techniques.length}`,
    `top_level_technique_count: ${topLevelCount}`,
    `subtechnique_count: ${subtechniqueCount}`,
    '---',
    '',
    '# MITRE ATT&CK Enterprise Technique Index',
    '',
    '## Dataset',
    '',
    `- Collection version: \`${collection.x_mitre_version || 'unknown'}\``,
    `- Collection modified: \`${collection.modified || 'unknown'}\``,
    `- Generated at: \`${generatedAt}\``,
    '- Source: <https://github.com/mitre-attack/attack-stix-data>',
    '',
    '## Counts',
    '',
    `- Technique and sub-technique files: ${techniques.length}`,
    `- Top-level techniques: ${topLevelCount}`,
    `- Sub-techniques: ${subtechniqueCount}`,
    '',
    '## Tactic Coverage',
    '',
    markdownTable(
      ['Tactic', 'Technique files'],
      Array.from(tacticCounts.entries()).sort((left, right) => left[0].localeCompare(right[0])).map(([name, count]) => [name, count]),
      '_No tactic coverage found._'
    ).trim(),
    '',
    '## Technique Files',
    '',
    markdownTable(
      ['ATT&CK ID', 'Technique', 'Type', 'Tactics', 'Mitigations', 'File'],
      techniques.map((technique) => [
        getAttackId(technique),
        technique.name,
        technique.x_mitre_is_subtechnique ? 'sub-technique' : 'technique',
        getTechniqueTactics(technique, tacticsByShortname).map((tactic) => tactic.name).join(', ') || 'None listed',
        (mitigationsByTechnique.get(technique.id) || []).length,
        `[[${fileNames.get(technique.id)}]]`
      ]),
      '_No technique files generated._'
    ).trim(),
    ''
  ];

  return `${lines.join('\n')}\n`;
}

function main() {
  const args = parseArgs(process.argv);
  const raw = fs.readFileSync(args.input, 'utf8');
  const bundle = JSON.parse(raw);
  const objects = Array.isArray(bundle.objects) ? bundle.objects : [];
  const collection = objects.find((object) => object.type === 'x-mitre-collection') || {};
  const activeObjects = objects.filter(isActive);
  const byId = new Map(activeObjects.map((object) => [object.id, object]));
  const tacticsByShortname = mapTactics(activeObjects);
  const {
    mitigationsByTechnique,
    parentBySubtechnique,
    subtechniquesByParent
  } = buildRelationshipMaps(activeObjects, byId);

  const techniques = activeObjects
    .filter((object) => object.type === 'attack-pattern')
    .sort(compareAttackObjects);
  const fileNames = buildFileNames(techniques);
  const generatedAt = new Date().toISOString();

  fs.mkdirSync(args.output, { recursive: true });

  for (const technique of techniques) {
    const mitigations = mitigationsByTechnique.get(technique.id) || [];
    const page = renderTechniquePage({
      collection,
      technique,
      techniqueType: technique.x_mitre_is_subtechnique ? 'sub-technique' : 'technique',
      tactics: getTechniqueTactics(technique, tacticsByShortname),
      mitigations,
      parent: parentBySubtechnique.get(technique.id) || null,
      subtechniques: subtechniquesByParent.get(technique.id) || [],
      fileNames,
      generatedAt
    });

    fs.writeFileSync(path.join(args.output, fileNames.get(technique.id)), page);
  }

  fs.writeFileSync(path.join(args.output, 'index.md'), renderIndex({
    collection,
    techniques,
    fileNames,
    tacticsByShortname,
    mitigationsByTechnique,
    generatedAt
  }));

  console.log(`Generated ${techniques.length} technique pages in ${args.output}`);
}

main();
