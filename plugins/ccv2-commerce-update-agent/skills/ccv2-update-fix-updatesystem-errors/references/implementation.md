# Implementation — ccv2-update-fix-updatesystem-errors

**Reference**: `UPDATE_ANALYSIS.md` Section 24 (Updatesystem Error Patterns)

### phase-ccv2-update-fix-updatesystem-errors-1: Parse Updatesystem Output

```javascript
async function parseUpdatesystemOutput(updatesystemResult) {
  const { stdout, stderr, exitCode, logFile } = updatesystemResult;
  
  // Read full log file for detailed errors
  const logContent = await read(logFile);
  
  const errors = [];

  // GUARD: never edit compiled .class files or decompile non-public jars.
  // If a failure references bytecode or an unresolvable/non-public jar, flag it
  // for manual review instead of auto-fixing (see feedback rule).
  const binaryPattern = /([^\s]+\.class)\b|(?:package|class)\s+[^\s]+.*(?:from|in)\s+([^\s]+\.jar)/gi;
  let binMatch;
  while ((binMatch = binaryPattern.exec(logContent)) !== null) {
    errors.push({
      category: 'MANUAL_REVIEW_BINARY',
      artifact: binMatch[1] || binMatch[2],
      rawMessage: binMatch[0],
      severity: 'MANUAL',
      note: 'Root cause is a compiled .class or non-public jar — do NOT auto-fix; comment usage + add TODO for manual review.'
    });
  }

  // Pattern 1: Type system conflicts
  const typeConflictPattern = /Type '(\w+)'.*conflict.*attribute '(\w+)'/gi;
  let match;
  
  while ((match = typeConflictPattern.exec(logContent)) !== null) {
    errors.push({
      category: 'TYPE_SYSTEM_CONFLICT',
      typeName: match[1],
      attributeName: match[2],
      rawMessage: match[0],
      severity: 'CRITICAL'
    });
  }
  
  // Pattern 2: Missing type dependencies
  const missingTypePattern = /Type '(\w+)'.*depends on.*'(\w+)'.*not found/gi;
  
  while ((match = missingTypePattern.exec(logContent)) !== null) {
    errors.push({
      category: 'MISSING_TYPE_DEPENDENCY',
      typeName: match[1],
      dependencyName: match[2],
      rawMessage: match[0],
      severity: 'CRITICAL'
    });
  }
  
  // Pattern 3: Essential data import errors
  const impexErrorPattern = /Essential data import.*failed.*file:([^\s]+).*line:(\d+)/gi;
  
  while ((match = impexErrorPattern.exec(logContent)) !== null) {
    errors.push({
      category: 'ESSENTIAL_DATA_IMPORT_ERROR',
      file: match[1],
      line: parseInt(match[2]),
      rawMessage: match[0],
      severity: 'HIGH'
    });
  }
  
  // Pattern 4: Schema update errors
  const schemaErrorPattern = /Schema.*error.*table:(\w+).*column:(\w+)/gi;
  
  while ((match = schemaErrorPattern.exec(logContent)) !== null) {
    errors.push({
      category: 'SCHEMA_UPDATE_ERROR',
      table: match[1],
      column: match[2],
      rawMessage: match[0],
      severity: 'HIGH'
    });
  }
  
  // Pattern 5: Initialization script errors
  const scriptErrorPattern = /Initialization script.*failed.*file:([^\s]+)/gi;
  
  while ((match = scriptErrorPattern.exec(logContent)) !== null) {
    errors.push({
      category: 'INITIALIZATION_SCRIPT_ERROR',
      file: match[1],
      rawMessage: match[0],
      severity: 'MEDIUM'
    });
  }
  
  // Pattern 6: Circular type dependencies
  const circularPattern = /Circular.*dependency.*type.*'(\w+)'.*'(\w+)'/gi;
  
  while ((match = circularPattern.exec(logContent)) !== null) {
    errors.push({
      category: 'CIRCULAR_TYPE_DEPENDENCY',
      typeA: match[1],
      typeB: match[2],
      rawMessage: match[0],
      severity: 'CRITICAL'
    });
  }
  
  // Sort by severity
  const severityOrder = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
  errors.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);
  
  return errors;
}
```

### phase-ccv2-update-fix-updatesystem-errors-2: Fix Type System Conflicts

```javascript
async function fixTypeSystemConflict(error, codebasePath) {
  const { typeName, attributeName } = error;
  
  // 1. Find all items.xml files that define this type
  const itemsXmlFiles = await bash({
    command: `find "${codebasePath}" -name "*-items.xml" -type f -exec grep -l "code=\"${typeName}\"" {} \\;`,
    description: `Find items.xml files defining type '${typeName}'`
  });
  
  const files = itemsXmlFiles.stdout.trim().split('\n').filter(Boolean);
  
  if (files.length <= 1) {
    return {
      errorType: 'TYPE_SYSTEM_CONFLICT',
      applied: false,
      reason: `Type '${typeName}' only defined in one place - conflict may be with OOTB type`
    };
  }
  
  // 2. Identify the OOTB type definition vs custom
  // Custom extensions are in /custom, OOTB are in /modules
  const customFile = files.find(f => f.includes('/bin/custom/'));
  const ootbFile = files.find(f => f.includes('/bin/modules/') || f.includes('/bin/platform/'));
  
  if (!customFile) {
    return {
      errorType: 'TYPE_SYSTEM_CONFLICT',
      applied: false,
      reason: `Cannot identify custom type definition for '${typeName}'`
    };
  }
  
  // 3. Read custom items.xml
  const customItemsXml = await read(customFile);
  
  // 4. Find the conflicting attribute definition
  const attrPattern = new RegExp(
    `<attribute\\s+qualifier="${attributeName}"[^>]*>.*?</attribute>`,
    'gs'
  );
  
  const attrMatch = customItemsXml.match(attrPattern);
  
  if (!attrMatch) {
    return {
      errorType: 'TYPE_SYSTEM_CONFLICT',
      applied: false,
      reason: `Attribute '${attributeName}' not found in custom items.xml`
    };
  }
  
  // 5. Strategy: Remove attribute if it's redefining an existing OOTB attribute
  // Check if attribute is marked as "redeclare"
  if (attrMatch[0].includes('redeclare="true"')) {
    // This is intentional redeclaration, check type consistency
    return {
      errorType: 'TYPE_SYSTEM_CONFLICT',
      applied: false,
      requiresManualReview: true,
      reason: `Attribute '${attributeName}' is intentionally redeclared - check type consistency`,
      suggestedFix: `Ensure attribute type matches OOTB definition or remove redeclaration`
    };
  }
  
  // 6. Remove the conflicting attribute definition
  const updated = customItemsXml.replace(attrPattern, '');
  
  await write({
    file_path: customFile,
    content: updated
  });
  
  return {
    errorType: 'TYPE_SYSTEM_CONFLICT',
    error: `Type '${typeName}' has conflicting attribute '${attributeName}'`,
    rootCause: `Custom extension redefines existing OOTB attribute`,
    fix: {
      description: `Remove conflicting attribute '${attributeName}' from ${typeName}`,
      files: [customFile],
      changes: `Removed duplicate attribute definition`,
      strategy: 'type_system_conflict_resolution'
    },
    applied: true
  };
}
```

### phase-ccv2-update-fix-updatesystem-errors-3: Fix Missing Type Dependencies

```javascript
async function fixMissingTypeDependency(error, codebasePath) {
  const { typeName, dependencyName } = error;
  
  // 1. Find items.xml defining the type with missing dependency
  const itemsXmlFiles = await bash({
    command: `find "${codebasePath}" -name "*-items.xml" -type f -exec grep -l "code=\"${typeName}\"" {} \\;`,
    description: `Find items.xml for type '${typeName}'`
  });
  
  const files = itemsXmlFiles.stdout.trim().split('\n').filter(Boolean);
  
  if (files.length === 0) {
    return {
      errorType: 'MISSING_TYPE_DEPENDENCY',
      applied: false,
      reason: `Type '${typeName}' definition not found`
    };
  }
  
  const itemsXmlFile = files[0];
  const itemsXml = await read(itemsXmlFile);
  
  // 2. Check if dependency type exists
  const depFiles = await bash({
    command: `find "${codebasePath}" -name "*-items.xml" -type f -exec grep -l "code=\"${dependencyName}\"" {} \\;`,
    description: `Find items.xml for dependency '${dependencyName}'`
  });
  
  if (!depFiles.stdout.trim()) {
    // Dependency type doesn't exist - need to create it
    return {
      errorType: 'MISSING_TYPE_DEPENDENCY',
      applied: false,
      requiresManualReview: true,
      reason: `Dependency type '${dependencyName}' not defined anywhere`,
      suggestedFix: `Define type '${dependencyName}' in items.xml or change type hierarchy`
    };
  }
  
  // 3. Check deployment order in extensioninfo.xml
  // The extension defining dependencyName must load before the extension defining typeName
  
  const typeExtension = extractExtensionFromPath(itemsXmlFile);
  const depExtension = extractExtensionFromPath(depFiles.stdout.trim().split('\n')[0]);
  
  if (typeExtension === depExtension) {
    // Same extension - check type definition order within items.xml
    const depIndex = itemsXml.indexOf(`code="${dependencyName}"`);
    const typeIndex = itemsXml.indexOf(`code="${typeName}"`);
    
    if (depIndex > typeIndex) {
      // dependencyName is defined AFTER typeName - reorder
      // This is complex - better to flag for manual review
      return {
        errorType: 'MISSING_TYPE_DEPENDENCY',
        applied: false,
        requiresManualReview: true,
        reason: `Type '${dependencyName}' defined after '${typeName}' in same items.xml`,
        suggestedFix: `Move '${dependencyName}' definition before '${typeName}' in items.xml`
      };
    }
  } else {
    // Different extensions - check extensioninfo.xml dependencies
    const typeExtInfoPath = `${codebasePath}/${typeExtension}/extensioninfo.xml`;
    const typeExtInfo = await read(typeExtInfoPath);
    
    if (!typeExtInfo.includes(`name="${depExtension}"`)) {
      // Missing extension dependency - add it
      const updated = typeExtInfo.replace(
        '<requires-extension',
        `<requires-extension name="${depExtension}"/>\n\t<requires-extension`
      );
      
      await write({
        file_path: typeExtInfoPath,
        content: updated
      });
      
      return {
        errorType: 'MISSING_TYPE_DEPENDENCY',
        error: `Type '${typeName}' depends on '${dependencyName}' not found`,
        rootCause: `Extension '${typeExtension}' missing dependency on '${depExtension}'`,
        fix: {
          description: `Add extension dependency '${depExtension}' to ${typeExtension}`,
          files: [typeExtInfoPath],
          changes: `<requires-extension name="${depExtension}"/>`,
          strategy: 'extension_dependency_fix'
        },
        applied: true
      };
    }
  }
  
  // 4. If we get here, dependency exists and extension dependency is declared
  // The issue might be with type deployment
  return {
    errorType: 'MISSING_TYPE_DEPENDENCY',
    applied: false,
    requiresManualReview: true,
    reason: `Type dependency exists but not resolved - check deployment attribute`,
    suggestedFix: `Add deployment="table" to type '${typeName}' or check type hierarchy`
  };
}
```

### phase-ccv2-update-fix-updatesystem-errors-4: Fix Essential Data Import Errors

```javascript
async function fixEssentialDataImportError(error, codebasePath) {
  const { file, line } = error;
  
  // 1. Read the impex file
  const impexPath = file.startsWith('/') ? file : `${codebasePath}/${file}`;
  
  let impexContent;
  try {
    impexContent = await read(impexPath);
  } catch (e) {
    return {
      errorType: 'ESSENTIAL_DATA_IMPORT_ERROR',
      applied: false,
      reason: `Impex file not found: ${impexPath}`
    };
  }
  
  // 2. Get the specific line with error
  const lines = impexContent.split('\n');
  const errorLine = lines[line - 1];
  
  if (!errorLine) {
    return {
      errorType: 'ESSENTIAL_DATA_IMPORT_ERROR',
      applied: false,
      reason: `Line ${line} not found in impex file`
    };
  }
  
  // 3. Analyze common impex errors
  
  // Pattern 1: Syntax error - missing semicolon
  if (!errorLine.startsWith(';') && !errorLine.startsWith('#') && !errorLine.startsWith('INSERT')) {
    // Data line without leading semicolon
    const fixed = `;${errorLine}`;
    lines[line - 1] = fixed;
    
    await write({
      file_path: impexPath,
      content: lines.join('\n')
    });
    
    return {
      errorType: 'ESSENTIAL_DATA_IMPORT_ERROR',
      error: `Impex syntax error at ${file}:${line}`,
      rootCause: `Missing leading semicolon in data line`,
      fix: {
        description: `Fix impex syntax error at line ${line}`,
        files: [impexPath],
        changes: `Added leading semicolon`,
        strategy: 'impex_syntax_fix'
      },
      applied: true
    };
  }
  
  // Pattern 2: Encoding issue - non-ASCII characters
  if (/[^\x00-\x7F]/.test(errorLine)) {
    return {
      errorType: 'ESSENTIAL_DATA_IMPORT_ERROR',
      applied: false,
      requiresManualReview: true,
      reason: `Non-ASCII characters in impex at line ${line}`,
      suggestedFix: `Use proper encoding or escape special characters`
    };
  }
  
  // Pattern 3: Missing required attribute value
  const semicolonCount = (errorLine.match(/;/g) || []).length;
  const headerLine = lines.find(l => l.startsWith('INSERT_UPDATE') || l.startsWith('INSERT'));
  
  if (headerLine) {
    const headerSemicolons = (headerLine.match(/;/g) || []).length;
    
    if (semicolonCount < headerSemicolons) {
      return {
        errorType: 'ESSENTIAL_DATA_IMPORT_ERROR',
        applied: false,
        requiresManualReview: true,
        reason: `Missing attribute values at line ${line} (expected ${headerSemicolons}, got ${semicolonCount})`,
        suggestedFix: `Add missing values or empty semicolons`
      };
    }
  }
  
  // Cannot auto-fix
  return {
    errorType: 'ESSENTIAL_DATA_IMPORT_ERROR',
    applied: false,
    requiresManualReview: true,
    reason: `Complex impex error at line ${line}: ${errorLine}`,
    suggestedFix: `Manually review impex syntax and data`
  };
}
```

### phase-ccv2-update-fix-updatesystem-errors-5: Fix Schema Update Errors

```javascript
async function fixSchemaUpdateError(error, codebasePath) {
  const { table, column } = error;
  
  // Schema update errors are typically:
  // 1. Column type mismatch (e.g., VARCHAR vs TEXT)
  // 2. Missing column
  // 3. Column constraint violation
  
  // Strategy: Find the type definition and check attribute persistence
  
  // 1. Find items.xml defining the table (type)
  const itemsXmlFiles = await bash({
    command: `find "${codebasePath}" -name "*-items.xml" -type f`,
    description: 'Find all items.xml files'
  });
  
  const files = itemsXmlFiles.stdout.trim().split('\n').filter(Boolean);
  
  // 2. Search for the attribute definition
  for (const file of files) {
    const content = await read(file);
    
    // Table name is usually the type code in lowercase
    const typePattern = new RegExp(`<itemtype\\s+code="(\\w+)"[^>]*>.*?</itemtype>`, 'gs');
    const types = content.matchAll(typePattern);
    
    for (const typeMatch of types) {
      const typeCode = typeMatch[0].match(/code="(\w+)"/)[1];
      
      // Check if this type corresponds to the table
      if (typeCode.toLowerCase() === table.toLowerCase()) {
        // Found the type - check the attribute
        const attrPattern = new RegExp(
          `<attribute\\s+qualifier="${column}"[^>]*>.*?</attribute>`,
          'gs'
        );
        
        const attrMatch = content.match(attrPattern);
        
        if (attrMatch) {
          // Check persistence type
          if (attrMatch[0].includes('persistence type="property"')) {
            return {
              errorType: 'SCHEMA_UPDATE_ERROR',
              applied: false,
              requiresManualReview: true,
              reason: `Schema error for ${table}.${column} - column type mismatch`,
              suggestedFix: `Check attribute type in items.xml matches database column type`
            };
          }
          
          if (attrMatch[0].includes('persistence type="jalo"')) {
            return {
              errorType: 'SCHEMA_UPDATE_ERROR',
              applied: false,
              requiresManualReview: true,
              reason: `Schema error for jalo-persisted attribute ${column}`,
              suggestedFix: `Jalo attributes don't create database columns - check type system consistency`
            };
          }
        } else {
          return {
            errorType: 'SCHEMA_UPDATE_ERROR',
            applied: false,
            requiresManualReview: true,
            reason: `Column '${column}' not found in type definition for ${typeCode}`,
            suggestedFix: `Check if column inherited from parent type or manually added to database`
          };
        }
      }
    }
  }
  
  return {
    errorType: 'SCHEMA_UPDATE_ERROR',
    applied: false,
    requiresManualReview: true,
    reason: `Type definition not found for table '${table}'`,
    suggestedFix: `Check database schema matches items.xml type definitions`
  };
}
```

### phase-ccv2-update-fix-updatesystem-errors-6: Fix Circular Type Dependencies

```javascript
async function fixCircularTypeDependency(error, codebasePath) {
  const { typeA, typeB } = error;
  
  // Circular type dependencies occur when:
  // Type A has attribute of type B
  // Type B has attribute of type A
  
  // Strategy: Find the dependency and mark one as lazy-loaded
  
  // 1. Find items.xml files for both types
  const filesA = await bash({
    command: `find "${codebasePath}" -name "*-items.xml" -type f -exec grep -l "code=\"${typeA}\"" {} \\;`,
    description: `Find items.xml for type '${typeA}'`
  });
  
  const filesB = await bash({
    command: `find "${codebasePath}" -name "*-items.xml" -type f -exec grep -l "code=\"${typeB}\"" {} \\;`,
    description: `Find items.xml for type '${typeB}'`
  });
  
  if (!filesA.stdout.trim() || !filesB.stdout.trim()) {
    return {
      errorType: 'CIRCULAR_TYPE_DEPENDENCY',
      applied: false,
      reason: `Cannot find type definitions for circular dependency`
    };
  }
  
  // 2. Read type A definition
  const itemsXmlA = await read(filesA.stdout.trim().split('\n')[0]);
  
  // 3. Find attribute that references type B
  const attrPattern = new RegExp(
    `<attribute\\s+qualifier="(\\w+)"\\s+type="${typeB}"[^>]*>.*?</attribute>`,
    'gs'
  );
  
  const attrMatch = itemsXmlA.match(attrPattern);
  
  if (attrMatch) {
    // Found the circular reference - add lazy-loaded flag
    const updated = attrMatch[0].replace(
      '<persistence',
      '<modifiers read="true" write="true" optional="true"/>\n\t\t\t<persistence'
    );
    
    const finalContent = itemsXmlA.replace(attrMatch[0], updated);
    
    await write({
      file_path: filesA.stdout.trim().split('\n')[0],
      content: finalContent
    });
    
    return {
      errorType: 'CIRCULAR_TYPE_DEPENDENCY',
      error: `Circular dependency between '${typeA}' and '${typeB}'`,
      rootCause: `Type ${typeA} references ${typeB} which references back to ${typeA}`,
      fix: {
        description: `Make attribute optional to break circular dependency`,
        files: [filesA.stdout.trim().split('\n')[0]],
        changes: `Added optional modifier to break cycle`,
        strategy: 'circular_type_dependency_fix'
      },
      applied: true
    };
  }
  
  return {
    errorType: 'CIRCULAR_TYPE_DEPENDENCY',
    applied: false,
    requiresManualReview: true,
    reason: `Cannot identify circular reference between ${typeA} and ${typeB}`,
    suggestedFix: `Manually review type definitions and add optional modifiers or lazy-loading`
  };
}
```

### phase-ccv2-update-fix-updatesystem-errors-7: Commit Fixes & Re-run Updatesystem

```javascript
async function commitUpdatesystemFixes(fixes, runId, iteration) {
  const appliedFixes = fixes.filter(f => f.applied);
  
  if (appliedFixes.length === 0) {
    return null;
  }
  
  // Generate commit message
  const summary = appliedFixes
    .map(f => f.errorType.toLowerCase().replace(/_/g, ' '))
    .join(', ');
  
  const details = appliedFixes
    .map(f => `- ${f.fix.description}`)
    .join('\n');
  
  const message = `[Commerce Update run-${runId}] Updatesystem fix ${iteration}: ${summary}

Changes:
${details}

Files modified: ${new Set(appliedFixes.flatMap(f => f.fix.files)).size}`;

  // Stage ONLY the files this skill changed plus the fix log — never `git add -A`,
  // which would sweep unrelated/sensitive working-tree files into the update commit.
  const changedFiles = [...new Set(
    appliedFixes.flatMap(f => f.fix.files).filter(Boolean)
  )];
  const logPath = `${input.commerceRoot}/update-artifacts/UPDATESYSTEM_FIX_LOG.md`;
  const toStage = [...changedFiles, logPath]
    .map(p => `'${p.replace(/'/g, `'\\''`)}'`)   // shell-quote each path
    .join(' ');

  // Commit
  await bash({
    command: `git add -- ${toStage}`,
    description: `Stage updatesystem fixes + log (iteration ${iteration})`
  });
  await bash({
    command: `git commit -m "${message}"`,
    description: `Commit updatesystem fixes (iteration ${iteration})`
  });
  
  const commitHash = await bash({
    command: 'git rev-parse HEAD',
    description: 'Get commit hash'
  });
  
  return commitHash.trim();
}

async function rerunUpdatesystem(platformHome, logDir) {
  const result = await bash({
    command: `cd "${platformHome}" && . ./setantenv.sh && ant updatesystem -Dtenant=master`,
    description: 'Re-run ant updatesystem',
    timeout: 600000  // 10 minutes
  });
  
  return {
    success: result.exitCode === 0,
    stdout: result.stdout,
    stderr: result.stderr,
    exitCode: result.exitCode,
    logFile: `${logDir}/ant-updatesystem-${Date.now()}.log`
  };
}
```
