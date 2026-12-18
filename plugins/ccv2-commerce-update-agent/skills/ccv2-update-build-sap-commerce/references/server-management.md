# Build SAP Commerce — Server Management

## phase-ccv2-update-build-sap-commerce-6.5: Update System (Only if Build Succeeded)

**Critical Step**: After successful build, the database schema must be synchronized with code changes. This is essential for in-range release updates due to:
- Type system changes mandated by the release docs
- Framework/configuration updates mandated by the release docs
- Schema changes mandated by the release docs
- New/removed extension tables

**Skip this phase if build failed (exitCode != 0)**

### Database Target: Always `updatesystem` — Never `initialize`

```javascript
// The database target is UNCONDITIONALLY `updatesystem`. `ant initialize` is
// FORBIDDEN (irreversible total data loss) and must never be selected or executed.
// configDir/dataDir come from Path Resolution (passed in, or detected by marker) — do NOT assume hybris/
const configDir = input.configDir;  // e.g. <root>/config or <root>/hybris/config
const dataDir = input.dataDir;       // e.g. <root>/data   or <root>/hybris/data

const updateCommand = 'updatesystem';  // hard-wired; no branching, ever

// If the system looks un-initialized (hybris.properties absent), DO NOT initialize.
// STOP and defer to the user — running `ant initialize` would destroy any existing data.
const propertiesExist = await bash({
  command: `test -f ${configDir}/hybris.properties && echo "exists"`
});

if (!propertiesExist.stdout.includes('exists')) {
  // HARD STOP — report to the user and wait for explicit human direction.
  // Never auto-select a destructive target.
  buildResult.updateSystemExecuted = false;
  buildResult.updateSystemBlocked = true;
  buildResult.updateSystemBlockReason =
    `hybris.properties not found at ${configDir}. The system appears un-initialized. ` +
    `This skill will NOT run 'ant initialize' (irreversible data loss). ` +
    `STOPPING — a human must confirm the environment and decide how to proceed.`;
  return buildResult;  // defer to the user; do not run any DB target
}
```

### Execute Update System

```bash
# Navigate to platform directory
cd {codebasePath}/bin/platform

# Source Ant environment
. ./setantenv.sh

# Execute updatesystem (15-30 minute timeout). NEVER `ant initialize`.
timeout 1800 ant updatesystem 2>&1 | tee updatesystem.log
```

**Implementation:**

```javascript
if (buildResult.success && buildResult.exitCode === 0) {
  const updateStartTime = Date.now();

  // The only permitted DB target. The missing-hybris.properties guard above has
  // already STOPped-and-returned when the system looks un-initialized, so by this
  // point `updateCommand` is unconditionally 'updatesystem'. `ant initialize` is
  // never selected here.
  const updateCommand = 'updatesystem';

  // Execute updatesystem
  const updateResult = await bash({
    command: `cd ${codebasePath}/bin/platform && . ./setantenv.sh && timeout 1800 ant ${updateCommand} 2>&1 | tee updatesystem.log`,
    timeout: 1800000 // 30 minutes
  });
  
  buildResult.updateSystemExecuted = true;
  buildResult.updateSystemCommand = updateCommand;
  buildResult.updateSystemDuration = (Date.now() - updateStartTime) / 1000;
  buildResult.updateSystemSuccess = updateResult.exitCode === 0;
  buildResult.updateSystemLog = `${codebasePath}/bin/platform/updatesystem.log`;
  
  // If updatesystem failed, capture errors
  if (!buildResult.updateSystemSuccess) {
    const updateLog = await read(buildResult.updateSystemLog);
    
    // Check for common updatesystem errors
    const updateErrors = [];
    
    if (updateLog.includes('SQLException')) {
      updateErrors.push({
        type: 'database_error',
        message: 'SQL error during schema update - check database connectivity and permissions'
      });
    }
    
    if (updateLog.includes('TypeSystemException')) {
      updateErrors.push({
        type: 'type_system_error',
        message: 'Type system definition error - check items.xml files for issues'
      });
    }
    
    if (updateLog.includes('essential data')) {
      updateErrors.push({
        type: 'essential_data_error',
        message: 'Essential data import failed - check impex files'
      });
    }
    
    if (updateLog.includes('FlexibleSearchException')) {
      updateErrors.push({
        type: 'flexible_search_error',
        message: 'FlexibleSearch error - possible schema mismatch'
      });
    }
    
    buildResult.updateSystemErrors = updateErrors;
    
    // Don't proceed to server start if updatesystem failed
    return buildResult;
  }
}
```

### What ant updatesystem Does

| Step | Action | Duration |
|------|--------|----------|
| 1. Type system check | Validates items.xml definitions | 1-2 min |
| 2. Database schema update | Creates/alters tables, columns, indexes | 5-15 min |
| 3. Essential data import | Imports required system data | 2-5 min |
| 4. Project data import | Imports project-specific data | 1-3 min |
| 5. Validation | Verifies type system consistency | 1-2 min |

### Note on `ant initialize` (prohibited — never performed)

Database initialization from scratch is **out of scope** for this skill and is never
performed. `ant initialize` destroys all existing data irreversibly and is forbidden
by project policy. If a system is genuinely un-initialized, this skill STOPs and the
user decides how to proceed outside of this automated workflow.

### Common updatesystem Errors

| Error | Symptom | Fix |
|-------|---------|-----|
| Database connection failed | `SQLException: Connection refused` | Verify database is running, check credentials in local.properties |
| Type system error | `TypeSystemException` | Check items.xml files for invalid type definitions |
| Essential data import failed | `ImpExException` | Check impex files in essentialdata folders |
| Lock acquisition timeout | `JDBCException: Lock wait timeout` | Stop all other SAP Commerce instances |
| Out of memory | `OutOfMemoryError` | Increase heap size in setenv.sh |

### Verification After updatesystem

```javascript
// Verify updatesystem succeeded by checking key indicators in log
if (buildResult.updateSystemSuccess) {
  const updateLog = await read(buildResult.updateSystemLog);
  
  const successIndicators = [
    'BUILD SUCCESSFUL',
    'Type system initialized successfully',
    'Database update completed'
  ];
  
  const hasSuccess = successIndicators.some(indicator => 
    updateLog.includes(indicator)
  );
  
  if (!hasSuccess) {
    buildResult.updateSystemSuccess = false;
    buildResult.updateSystemErrors = [{
      type: 'unknown_error',
      message: 'updatesystem completed but success indicators not found in log'
    }];
  }
}
```

## phase-ccv2-update-build-sap-commerce-7: Start SAP Commerce Server (Only if Build and UpdateSystem Succeeded)

**Skip this phase if build failed (exitCode != 0) or updatesystem failed**

```bash
# Navigate to platform directory
cd {codebasePath}/bin/platform

# Start server in background
nohup ./hybrisserver.sh start > /dev/null 2>&1 &

# Capture PID for later management
SERVER_PID=$!
echo $SERVER_PID > hybris.pid
```

**Alternative: Use hybrisserver.sh directly**

```bash
cd {codebasePath}/bin/platform
./hybrisserver.sh start

# Server starts in background automatically
```

**Implementation:**

```javascript
if (buildResult.success && buildResult.exitCode === 0 && buildResult.updateSystemSuccess) {
  const serverStartTime = Date.now();
  
  const serverStart = await bash({
    command: `cd ${codebasePath}/bin/platform && ./hybrisserver.sh start`,
    timeout: 300000, // 5 minutes
    run_in_background: true
  });
  
  buildResult.serverStarted = serverStart.exitCode === 0;
  buildResult.serverStartDuration = (Date.now() - serverStartTime) / 1000;
  buildResult.serverLog = `${logDir}/tomcat/console.log`;
}
```

### phase-ccv2-update-build-sap-commerce-8: Wait for Server to be Ready

SAP Commerce server takes time to fully initialize. Monitor the log for the startup completion message.

**Startup completion indicators:**

```
INFO: Server startup in [xxxxx] milliseconds
```

Or check for the platform initialization message:

```
INFO [main] [DefaultBootstrap] initialization finished after xxx ms
```

**Implementation:**

```javascript
// Poll server log for startup completion (max 10 minutes)
const maxWaitTime = 600000; // 10 minutes
const pollInterval = 5000; // 5 seconds
const startWait = Date.now();

let serverReady = false;

while (!serverReady && (Date.now() - startWait) < maxWaitTime) {
  try {
    const log = await read(`${logDir}/tomcat/console.log`);
    
    if (log.includes('Server startup in') || 
        log.includes('initialization finished')) {
      serverReady = true;
      break;
    }
    
    // Check for fatal startup errors
    if (log.includes('SEVERE') || 
        log.includes('java.lang.OutOfMemoryError')) {
      buildResult.runtimeErrors.push({
        type: 'startup_failure',
        message: 'Server failed to start - check console.log for details',
        logPath: buildResult.serverLog
      });
      break;
    }
    
    // Wait before next poll
    await new Promise(resolve => setTimeout(resolve, pollInterval));
    
  } catch (e) {
    // Log file not available yet, continue waiting
  }
}

if (!serverReady) {
  buildResult.runtimeErrors.push({
    type: 'startup_timeout',
    message: 'Server did not complete startup within 10 minutes',
    logPath: buildResult.serverLog
  });
}
```

### phase-ccv2-update-build-sap-commerce-9: Verify HAC (Hybris Administration Console)

**Default HAC URL:** `https://localhost:9002` (or `http://localhost:9001` for HTTP)

**What to check:**
- HAC login page loads (HTTP 200)
- Page contains "Administration Console" or "SAP Commerce" text
- No HTTP 500 errors
- SSL certificate works (if HTTPS)

**Implementation:**

```javascript
buildResult.hacStatus = {
  accessible: false,
  url: 'https://localhost:9002',
  responseTime: 0,
  statusCode: 0,
  loginPageLoaded: false
};

try {
  const hacCheckStart = Date.now();
  
  // `-k` is required here to reach SAP Commerce's self-signed hybris dev cert on
  // https://localhost:9002. Scope is localhost only — never used against a remote host,
  // so there is no trust decision to skip.
  const hacCheck = await bash({
    command: `curl -k -s -o /tmp/hac_response.html -w "%{http_code}|%{time_total}" https://localhost:9002`,
    timeout: 30000
  });
  
  const [statusCode, responseTime] = hacCheck.stdout.split('|');
  
  buildResult.hacStatus.statusCode = parseInt(statusCode);
  buildResult.hacStatus.responseTime = Math.round(parseFloat(responseTime) * 1000);
  buildResult.hacStatus.accessible = statusCode === '200';
  
  // Check if login page loaded correctly
  const hacPage = await read('/tmp/hac_response.html');
  buildResult.hacStatus.loginPageLoaded = 
    hacPage.includes('Administration Console') || 
    hacPage.includes('SAP Commerce') ||
    hacPage.includes('hac/login');
  
  if (!buildResult.hacStatus.loginPageLoaded && statusCode === '200') {
    buildResult.runtimeErrors.push({
      type: 'hac_page_error',
      message: 'HAC returned 200 but login page content not found',
      url: buildResult.hacStatus.url
    });
  }
  
} catch (e) {
  buildResult.runtimeErrors.push({
    type: 'hac_connection_error',
    message: `Failed to connect to HAC: ${e.message}`,
    url: buildResult.hacStatus.url
  });
}
```

**Alternative: Check HTTP port 9001**

```javascript
// If HTTPS fails, try HTTP
if (!buildResult.hacStatus.accessible) {
  try {
    const hacCheckHttp = await bash({
      command: `curl -s -o /tmp/hac_response.html -w "%{http_code}" http://localhost:9001`,
      timeout: 30000
    });
    
    if (hacCheckHttp.stdout === '200') {
      buildResult.hacStatus.url = 'http://localhost:9001';
      buildResult.hacStatus.accessible = true;
      buildResult.hacStatus.statusCode = 200;
    }
  } catch (e) {
    // Both HTTPS and HTTP failed
  }
}
```

### phase-ccv2-update-build-sap-commerce-10: Verify Backoffice

**Default Backoffice URL:** `https://localhost:9002/backoffice` (or `http://localhost:9001/backoffice`)

**What to check:**
- Backoffice login page loads (HTTP 200)
- Page contains "backoffice" or Backoffice assets loaded
- No HTTP 500 errors
- Application initialized correctly

**Implementation:**

```javascript
buildResult.backofficeStatus = {
  accessible: false,
  url: 'https://localhost:9002/backoffice',
  responseTime: 0,
  statusCode: 0,
  loginPageLoaded: false
};

try {
  const backofficeCheckStart = Date.now();
  
  // `-k` is required here to reach the self-signed hybris dev cert on
  // https://localhost:9002. Scope is localhost only — never used against a remote host.
  const backofficeCheck = await bash({
    command: `curl -k -s -o /tmp/backoffice_response.html -w "%{http_code}|%{time_total}" https://localhost:9002/backoffice`,
    timeout: 30000
  });
  
  const [statusCode, responseTime] = backofficeCheck.stdout.split('|');
  
  buildResult.backofficeStatus.statusCode = parseInt(statusCode);
  buildResult.backofficeStatus.responseTime = Math.round(parseFloat(responseTime) * 1000);
  buildResult.backofficeStatus.accessible = statusCode === '200';
  
  // Check if Backoffice page loaded correctly
  const backofficePage = await read('/tmp/backoffice_response.html');
  buildResult.backofficeStatus.loginPageLoaded = 
    backofficePage.includes('backoffice') || 
    backofficePage.includes('cng-login') ||
    backofficePage.includes('zk-desktop');
  
  if (!buildResult.backofficeStatus.loginPageLoaded && statusCode === '200') {
    buildResult.runtimeErrors.push({
      type: 'backoffice_page_error',
      message: 'Backoffice returned 200 but login page content not found',
      url: buildResult.backofficeStatus.url
    });
  }
  
} catch (e) {
  buildResult.runtimeErrors.push({
    type: 'backoffice_connection_error',
    message: `Failed to connect to Backoffice: ${e.message}`,
    url: buildResult.backofficeStatus.url
  });
}

// Try HTTP if HTTPS failed
if (!buildResult.backofficeStatus.accessible) {
  try {
    const backofficeCheckHttp = await bash({
      command: `curl -s -o /tmp/backoffice_response.html -w "%{http_code}" http://localhost:9001/backoffice`,
      timeout: 30000
    });
    
    if (backofficeCheckHttp.stdout === '200') {
      buildResult.backofficeStatus.url = 'http://localhost:9001/backoffice';
      buildResult.backofficeStatus.accessible = true;
      buildResult.backofficeStatus.statusCode = 200;
    }
  } catch (e) {
    // Both failed
  }
}
```

### phase-ccv2-update-build-sap-commerce-11: Check for Runtime Errors

Scan the console log for common runtime errors that indicate update issues:

```javascript
const consoleLog = await read(`${logDir}/tomcat/console.log`);

// Check for common update-related errors
const errorPatterns = [
  {
    pattern: /NoClassDefFoundError/,
    type: 'missed_import',
    message: 'Class not found at runtime — likely a missed namespace/import rewrite that the fix skill should recover from the plan'
  },
  {
    pattern: /ClassNotFoundException/,
    type: 'class_not_found',
    message: 'Missing class - possible dependency issue'
  },
  {
    pattern: /BeanCreationException/,
    type: 'spring_bean_error',
    message: 'Spring bean creation failed - check Spring configuration'
  },
  {
    pattern: /java.lang.NoSuchMethodError/,
    type: 'method_not_found',
    message: 'Method signature mismatch - possible API version issue'
  },
  {
    pattern: /OutOfMemoryError/,
    type: 'memory_error',
    message: 'Server ran out of memory during startup'
  }
];

for (const errorDef of errorPatterns) {
  const matches = consoleLog.match(new RegExp(errorDef.pattern, 'g'));
  if (matches && matches.length > 0) {
    buildResult.runtimeErrors.push({
      type: errorDef.type,
      message: errorDef.message,
      occurrences: matches.length,
      logPath: buildResult.serverLog
    });
  }
}
```

## Server Management Commands

| Command | Purpose |
|---------|---------|
| `./hybrisserver.sh start` | Start server in background |
| `./hybrisserver.sh stop` | Stop server gracefully |
| `./hybrisserver.sh restart` | Restart server |
| `./hybrisserver.sh status` | Check if server is running |
| `tail -f ../log/tomcat/console.log` | Monitor server logs |

## Common Server Issues

| Issue | Symptom | Fix |
|-------|---------|-----|
| Port already in use | `Address already in use: bind` | Stop other server or change port in local.properties |
| Out of memory | `OutOfMemoryError` | Increase heap size in setenv.sh or wrapper.conf |
| Server won't start | No startup message after 10 min | Check console.log for errors |
| HAC 404 | Page not found | Server not fully started or wrong URL |
| Backoffice 500 | Internal server error | Check for Spring/bean initialization errors |
| SSL certificate error | `curl` fails with cert error | `-k` is safe only for the local self-signed dev cert on localhost; otherwise fix the certificate |

## Updated Success Criteria

- ✅ Build executed successfully (command ran)
- ✅ Build output captured to file
- ✅ All errors parsed and extracted
- ✅ All errors categorized (8 categories)
- ✅ Exit code captured
- ✅ Duration calculated
- ✅ Auto-fixability determined per error
- ✅ Structured JSON output generated
- ✅ Server started successfully (if build succeeded)
- ✅ HAC endpoint accessible and responding
- ✅ Backoffice endpoint accessible and responding
- ✅ Runtime errors captured from server logs

## Output for Skill 7 (ccv2-update-fix-build-errors)

This skill's output is the primary input for ccv2-update-fix-build-errors skill. Ensure:

1. **Errors array** has all required fields:
   - `file`: Absolute path
   - `line`: Line number
   - `message`: Error message
   - `category`: One of 8 categories
   - `autoFixable`: Boolean

2. **Categorized errors** has counts for all 8 categories

3. **Build log path** saved for reference

4. **Server status** (if build succeeded):
   - `serverStarted`: Boolean indicating if server was started
   - `hacStatus`: HAC accessibility check results
   - `backofficeStatus`: Backoffice accessibility check results
   - `runtimeErrors`: Array of errors found in server logs

## Notes

- Build duration varies: 5-30 minutes depending on codebase size
- First build after transformations typically has most errors
- Errors should decrease with each iteration
- Save full build log for debugging manual review items
- **Updatesystem is critical**: Always runs after successful build, before server start
- Updatesystem duration: 5-30 minutes depending on database size and changes
- Total workflow time: Build (5-30 min) + Updatesystem (5-30 min) + Server startup (3-10 min) = 13-70 minutes
- HAC and Backoffice checks run in parallel for efficiency
- Runtime errors indicate issues that only appear at runtime (not compile-time)
- If server fails to start, check console.log for initialization errors
- When a release's docs mandate a type-system / namespace schema change, updatesystem is what applies it to the database
- If updatesystem fails, do not proceed to server start - fix database issues first
