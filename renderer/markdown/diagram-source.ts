const STARUML_LANGUAGES = new Set(['staruml', 'star-uml', 'star_uml']);
export const UML_LANGUAGES = new Set(['uml', 'plantuml', 'puml', ...STARUML_LANGUAGES]);

function normalizeWrappedLabel(value) {
  const trimmed = String(value == null ? '' : value).trim();
  if (!trimmed) return '';
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function normalizeLookupKey(value) {
  return normalizeWrappedLabel(value).replace(/\s+/g, ' ').trim().toLowerCase();
}

function escapeMermaidLabel(value) {
  return String(value == null ? '' : value)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;');
}

function makeCompatId(prefix, value, index) {
  const base = normalizeWrappedLabel(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${prefix}_${base || 'node'}_${index}`;
}

function stripUmlEnvelope(source) {
  return String(source || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((line) => {
      const trimmed = line.trim();
      return !/^@startuml\b/i.test(trimmed) && !/^@enduml\b/i.test(trimmed);
    })
    .join('\n')
    .trim();
}

function firstNonEmptyLine(source) {
  return String(source || '')
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean) || '';
}

function isMermaidDiagramHeader(line) {
  return /^(?:graph|flowchart|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|journey|gantt|pie|mindmap|timeline|gitGraph|requirementDiagram|quadrantChart|xychart-beta|block-beta|architecture|packet-beta|kanban|sankey-beta|radar-beta|treemap)\b/i.test(
    String(line || '').trim()
  );
}

function preprocessSequenceUmlSource(source) {
  const body = stripUmlEnvelope(source);
  const lines = body.split('\n');
  const output = ['sequenceDiagram'];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("'") || line.startsWith('//')) continue;
    if (/^(skinparam|hide\b|title\b|caption\b|header\b|footer\b|legend\b|endlegend\b|scale\b|newpage\b)/i.test(line)) continue;

    const declaration = /^(participant|actor|boundary|control|entity|database|collections|queue)\s+(.+)$/i.exec(line);
    if (declaration) {
      const keyword = /^actor$/i.test(declaration[1]) ? 'actor' : 'participant';
      const aliasMatch = /^"(.+?)"\s+as\s+([A-Za-z0-9_]+)$/i.exec(declaration[2]) || /^(.+?)\s+as\s+([A-Za-z0-9_]+)$/i.exec(declaration[2]);
      if (aliasMatch) {
        output.push(`${keyword} ${aliasMatch[2]} as ${normalizeWrappedLabel(aliasMatch[1])}`);
      } else {
        const label = normalizeWrappedLabel(declaration[2]);
        output.push(/\s/.test(label) ? `${keyword} ${makeCompatId('participant', label, output.length)} as ${label}` : `${keyword} ${label}`);
      }
      continue;
    }

    if (/^(autonumber|activate\b|deactivate\b|destroy\b|create\b|loop\b|alt\b|else\b|opt\b|par\b|and\b|break\b|critical\b|option\b|end\b|Note\b|box\b|end box\b)/i.test(line)) {
      output.push(line);
      continue;
    }

    const arrow = /^(.*?)\s+([ox<]*[-.]+[->ox]+)\s+(.*?)(?:\s*:\s*(.+))?$/.exec(line);
    if (arrow) {
      let from = normalizeWrappedLabel(arrow[1]);
      let to = normalizeWrappedLabel(arrow[3]);
      const reverse = arrow[2].startsWith('<');
      if (reverse) {
        [from, to] = [to, from];
      }
      const token = arrow[2];
      const mermaidArrow = token.includes('--') || token.includes('..') ? '-->>' : '->>';
      const label = String(arrow[4] || '').trim();
      output.push(`${from}${mermaidArrow}${to}${label ? `: ${label}` : ''}`);
      continue;
    }

    output.push(line);
  }

  return {
    code: output.join('\n'),
    mode: 'uml-sequence',
    note: 'Compatibility render: UML sequence syntax was rendered via Mermaid.'
  };
}

function preprocessClassUmlSource(source) {
  const body = stripUmlEnvelope(source);
  const output = ['classDiagram'];

  for (const rawLine of body.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith("'") || line.startsWith('//')) continue;
    if (/^(skinparam|hide\b|title\b|caption\b|left to right direction\b)/i.test(line)) continue;

    const interfaceMatch = /^interface\s+(.+)$/i.exec(line);
    if (interfaceMatch) {
      output.push(`class ${normalizeWrappedLabel(interfaceMatch[1])}`);
      continue;
    }

    const abstractMatch = /^abstract\s+class\s+(.+)$/i.exec(line);
    if (abstractMatch) {
      output.push(`class ${normalizeWrappedLabel(abstractMatch[1])}`);
      continue;
    }

    const enumMatch = /^enum\s+(.+)$/i.exec(line);
    if (enumMatch) {
      output.push(`class ${normalizeWrappedLabel(enumMatch[1])}`);
      continue;
    }

    output.push(line);
  }

  return {
    code: output.join('\n'),
    mode: 'uml-class',
    note: 'Compatibility render: UML class syntax was rendered via Mermaid.'
  };
}

function preprocessStateUmlSource(source) {
  const body = stripUmlEnvelope(source);
  const output = ['stateDiagram-v2'];

  for (const rawLine of body.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith("'") || line.startsWith('//')) continue;
    if (/^(skinparam|hide\b|title\b|caption\b|left to right direction\b)/i.test(line)) continue;
    output.push(line);
  }

  return {
    code: output.join('\n'),
    mode: 'uml-state',
    note: 'Compatibility render: UML state syntax was rendered via Mermaid.'
  };
}

function hasSequenceUmlMarkers(body) {
  return (
    /^\s*(participant|actor|boundary|control|entity|database|collections|queue)\b/im.test(body) ||
    /^\s*(autonumber|activate|deactivate|destroy|create|loop|alt|else|opt|par|and|break|critical|option|end|Note|box|end box)\b/im.test(body) ||
    /^\s*.+\s+[ox<]*[-.]+[->ox]+\s+.+?\s*:\s*.+$/m.test(body)
  );
}

function hasClassUmlMarkers(body) {
  return (
    /^\s*(class|interface|enum|abstract\s+class)\b/im.test(body) ||
    /<\|--|--\|>|<\|\.\.|\.\.\|>|--\*|\*--|--o|o--|\.\.>|<\.\./m.test(body)
  );
}

export function preprocessUmlSource(source, language = 'uml') {
  const body = stripUmlEnvelope(source);
  const header = firstNonEmptyLine(body);
  const preferClassForAmbiguousRelations = STARUML_LANGUAGES.has(language);
  const hasArrowRelations = /^\s*.+\s+[ox<]*[-.]+[->ox]+\s+.+?(?:\s*:\s*.+)?$/m.test(body);
  if (!body) {
    return { code: String(source || ''), mode: 'native', note: '' };
  }

  if (isMermaidDiagramHeader(header)) {
    return {
      code: body,
      mode: 'uml-mermaid',
      note: 'UML fenced block rendered via Mermaid.'
    };
  }

  if (/\((.+)\)/.test(body) || /^\s*rectangle\s+.+\{$/im.test(body)) {
    const compat = preprocessMermaidSource(`usecaseDiagram\n${body}`);
    return {
      ...compat,
      mode: 'uml-usecase',
      note: 'Compatibility render: UML use-case syntax was rendered via Mermaid.'
    };
  }

  if (/^\s*state\b/im.test(body) || /^\s*\[\*\]/m.test(body)) {
    return preprocessStateUmlSource(body);
  }

  if (hasClassUmlMarkers(body)) {
    return preprocessClassUmlSource(body);
  }

  if (hasSequenceUmlMarkers(body)) {
    if (preferClassForAmbiguousRelations && /^\s*(class|interface|enum|abstract\s+class)\b/im.test(body)) {
      return preprocessClassUmlSource(body);
    }
    return preprocessSequenceUmlSource(body);
  }

  if (preferClassForAmbiguousRelations && hasArrowRelations) {
    return preprocessClassUmlSource(body);
  }

  if (hasArrowRelations) {
    return preprocessSequenceUmlSource(body);
  }

  return {
    code: body,
    mode: 'uml-raw',
    note: 'UML block could not be typed exactly, so the source was passed to Mermaid as-is.'
  };
}

function unwrapUseCaseRef(value) {
  const trimmed = String(value == null ? '' : value).trim();
  const match = /^\((.+)\)$/.exec(trimmed);
  return match ? normalizeWrappedLabel(match[1]) : '';
}

function splitUseCaseRelation(line) {
  const tokens = ['<--', '-->', '<..', '..>', '==>', '<==', '---', '--', '..'];
  let best = null;
  for (const token of tokens) {
    const idx = line.indexOf(token);
    if (idx < 0) continue;
    if (!best || idx < best.idx || (idx === best.idx && token.length > best.token.length)) {
      best = { token, idx };
    }
  }
  if (!best) return null;

  const left = line.slice(0, best.idx).trim();
  let right = line.slice(best.idx + best.token.length).trim();
  let label = '';

  const labelMatch = /^(.*?)(?:\s+:\s+(.+))?$/.exec(right);
  if (labelMatch) {
    right = labelMatch[1].trim();
    label = String(labelMatch[2] || '').trim();
  }

  if (!left || !right) return null;
  return { left, right, token: best.token, label };
}

export function preprocessMermaidSource(source) {
  const raw = String(source || '').replace(/\r\n?/g, '\n');
  const lines = raw.split('\n');
  const firstNonEmpty = lines.find((line) => line.trim()) || '';
  const header = firstNonEmpty.trim();

  if (!/^usecaseDiagram$/i.test(header) && !/^useCaseDiagram$/i.test(header)) {
    return {
      code: raw,
      mode: 'native',
      note: ''
    };
  }

  const actors = [];
  const useCases = [];
  const groups = [];
  const actorRefs = new Map();
  const useCaseRefs = new Map();
  const groupRefs = new Map();
  const relations = [];
  let currentGroup = null;

  function ensureGroup(label) {
    const normalized = normalizeWrappedLabel(label);
    const key = normalizeLookupKey(normalized);
    if (groupRefs.has(key)) return groupRefs.get(key);
    const group = {
      id: makeCompatId('group', normalized, groups.length + 1),
      label: normalized || `Group ${groups.length + 1}`,
      itemIds: []
    };
    groups.push(group);
    groupRefs.set(key, group);
    return group;
  }

  function ensureActor(label, alias = '') {
    const finalLabel = normalizeWrappedLabel(label) || normalizeWrappedLabel(alias) || `Actor ${actors.length + 1}`;
    const existing = actorRefs.get(normalizeLookupKey(alias || finalLabel)) || actorRefs.get(normalizeLookupKey(finalLabel));
    if (existing) return existing;

    const actor = {
      id: makeCompatId('actor', alias || finalLabel, actors.length + 1),
      label: finalLabel
    };
    actors.push(actor);
    actorRefs.set(normalizeLookupKey(finalLabel), actor);
    if (alias) actorRefs.set(normalizeLookupKey(alias), actor);
    return actor;
  }

  function ensureUseCase(label, alias = '', group = null) {
    const finalLabel = normalizeWrappedLabel(label) || normalizeWrappedLabel(alias) || `Use Case ${useCases.length + 1}`;
    const key = normalizeLookupKey(alias || finalLabel);
    const existing = useCaseRefs.get(key) || useCaseRefs.get(normalizeLookupKey(finalLabel));
    if (existing) {
      if (group && !existing.groupId) {
        existing.groupId = group.id;
        if (!group.itemIds.includes(existing.id)) group.itemIds.push(existing.id);
      }
      return existing;
    }

    const useCase = {
      id: makeCompatId('usecase', alias || finalLabel, useCases.length + 1),
      label: finalLabel,
      groupId: group ? group.id : ''
    };
    useCases.push(useCase);
    useCaseRefs.set(normalizeLookupKey(finalLabel), useCase);
    if (alias) useCaseRefs.set(normalizeLookupKey(alias), useCase);
    if (group) group.itemIds.push(useCase.id);
    return useCase;
  }

  function resolveEndpoint(ref) {
    const useCaseLabel = unwrapUseCaseRef(ref);
    if (useCaseLabel) return ensureUseCase(useCaseLabel);

    const normalizedRef = normalizeWrappedLabel(ref);
    const actor = actorRefs.get(normalizeLookupKey(normalizedRef));
    if (actor) return actor;

    const useCase = useCaseRefs.get(normalizeLookupKey(normalizedRef));
    if (useCase) return useCase;

    return ensureActor(normalizedRef);
  }

  for (const rawLine of lines.slice(lines.indexOf(firstNonEmpty) + 1)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('%%')) continue;

    if (line === '}') {
      currentGroup = null;
      continue;
    }

    const rectangleMatch = /^rectangle\s+(.+?)\s*\{$/i.exec(line);
    if (rectangleMatch) {
      currentGroup = ensureGroup(rectangleMatch[1]);
      continue;
    }

    const actorWithAliasMatch = /^actor\s+(.+?)\s+as\s+([A-Za-z0-9_-]+)$/i.exec(line);
    if (actorWithAliasMatch) {
      ensureActor(actorWithAliasMatch[1], actorWithAliasMatch[2]);
      continue;
    }

    const actorMatch = /^actor\s+(.+)$/i.exec(line);
    if (actorMatch) {
      ensureActor(actorMatch[1]);
      continue;
    }

    const useCaseWithAliasMatch = /^\((.+)\)\s+as\s+([A-Za-z0-9_-]+)$/i.exec(line);
    if (useCaseWithAliasMatch) {
      ensureUseCase(useCaseWithAliasMatch[1], useCaseWithAliasMatch[2], currentGroup);
      continue;
    }

    const useCaseMatch = /^\((.+)\)$/.exec(line);
    if (useCaseMatch) {
      ensureUseCase(useCaseMatch[1], '', currentGroup);
      continue;
    }

    const relation = splitUseCaseRelation(line);
    if (relation) {
      const left = resolveEndpoint(relation.left);
      const right = resolveEndpoint(relation.right);
      const reverse = relation.token.startsWith('<');
      relations.push({
        from: reverse ? right.id : left.id,
        to: reverse ? left.id : right.id,
        label: relation.label
      });
    }
  }

  if (!actors.length && !useCases.length) {
    return {
      code: raw,
      mode: 'native',
      note: ''
    };
  }

  const groupedUseCaseIds = new Set();
  const compatLines = [
    'flowchart LR',
    'classDef actorCompat fill:#eef2ff,stroke:#64748b,stroke-width:1.2px,color:#111827;',
    'classDef usecaseCompat fill:#f8fafc,stroke:#64748b,stroke-width:1.2px,color:#111827;'
  ];

  for (const actor of actors) {
    compatLines.push(`${actor.id}["${escapeMermaidLabel(actor.label)}"]`);
  }

  for (const group of groups) {
    compatLines.push(`subgraph ${group.id}["${escapeMermaidLabel(group.label)}"]`);
    for (const itemId of group.itemIds) {
      const useCase = useCases.find((entry) => entry.id === itemId);
      if (!useCase) continue;
      groupedUseCaseIds.add(useCase.id);
      compatLines.push(`  ${useCase.id}(["${escapeMermaidLabel(useCase.label)}"])`);
    }
    compatLines.push('end');
  }

  for (const useCase of useCases) {
    if (groupedUseCaseIds.has(useCase.id)) continue;
    compatLines.push(`${useCase.id}(["${escapeMermaidLabel(useCase.label)}"])`);
  }

  for (const relation of relations) {
    const label = relation.label ? `|${escapeMermaidLabel(relation.label)}|` : '';
    compatLines.push(`${relation.from} -->${label} ${relation.to}`);
  }

  if (actors.length) {
    compatLines.push(`class ${actors.map((entry) => entry.id).join(',')} actorCompat;`);
  }
  if (useCases.length) {
    compatLines.push(`class ${useCases.map((entry) => entry.id).join(',')} usecaseCompat;`);
  }

  return {
    code: compatLines.join('\n'),
    mode: 'usecase-compat',
    note: 'Compatibility render: usecaseDiagram was converted to Mermaid flowchart.'
  };
}

export function formatMermaidError(errorText, compatMode) {
  const raw = String(errorText || '').trim();
  if (!raw) return 'Mermaid render failed';
  if (compatMode === 'usecase-compat') {
    return `usecaseDiagram compatibility render failed. ${raw}`;
  }
  return raw;
}
