const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const rootDir = path.resolve(__dirname, '..');

test('plugin manifest describes the idle timing plugin', () => {
  const manifestPath = path.join(rootDir, '.claude-plugin', 'plugin.json');

  assert.ok(fs.existsSync(manifestPath), 'expected plugin manifest to exist');

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.name, 'idle-timing');
  assert.match(manifest.description, /timing context/i);
  assert.equal(typeof manifest.version, 'string');
  assert.notEqual(manifest.version, '');
});

test('hook config registers UserPromptSubmit, Stop, and PreCompact handlers', () => {
  const hooksPath = path.join(rootDir, 'hooks', 'hooks.json');
  const userPromptScriptPath = path.join(rootDir, 'scripts', 'user-prompt-submit.js');
  const stopScriptPath = path.join(rootDir, 'scripts', 'stop.js');
  const preCompactScriptPath = path.join(rootDir, 'scripts', 'pre-compact.js');

  assert.ok(fs.existsSync(hooksPath), 'expected hook config to exist');
  assert.ok(fs.existsSync(userPromptScriptPath), 'expected UserPromptSubmit hook script to exist');
  assert.ok(fs.existsSync(stopScriptPath), 'expected Stop hook script to exist');
  assert.ok(fs.existsSync(preCompactScriptPath), 'expected PreCompact hook script to exist');

  const config = JSON.parse(fs.readFileSync(hooksPath, 'utf8'));
  const userPromptHook = config.hooks.UserPromptSubmit[0].hooks[0];
  const stopHook = config.hooks.Stop[0].hooks[0];
  const preCompactHook = config.hooks.PreCompact[0].hooks[0];

  assert.equal(userPromptHook.type, 'command');
  assert.equal(stopHook.type, 'command');
  assert.equal(preCompactHook.type, 'command');

  assert.equal(
    userPromptHook.command,
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/user-prompt-submit.js"'
  );
  assert.equal(stopHook.command, 'node "${CLAUDE_PLUGIN_ROOT}/scripts/stop.js"');
  assert.equal(
    preCompactHook.command,
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/pre-compact.js"'
  );
});

test('repo can act as a local marketplace for installing this plugin', () => {
  const marketplacePath = path.join(rootDir, '.claude-plugin', 'marketplace.json');

  assert.ok(fs.existsSync(marketplacePath), 'expected marketplace manifest to exist');

  const marketplace = JSON.parse(fs.readFileSync(marketplacePath, 'utf8'));
  assert.equal(marketplace.name, 'idle-info');
  assert.equal(marketplace.owner.name, 'clankercode');
  assert.ok(marketplace.plugins.length >= 1, 'expected at least one plugin entry');
  const entry = marketplace.plugins[0];
  assert.equal(entry.name, 'idle-timing');
  assert.equal(entry.source, './');
});

test('statusline fragment script exists and is directly invocable', () => {
  const fragmentPath = path.join(rootDir, 'scripts', 'statusline-fragment.js');
  assert.ok(fs.existsSync(fragmentPath), 'expected statusline fragment script to exist');

  const source = fs.readFileSync(fragmentPath, 'utf8');
  assert.match(source, /loadSessionState/);
  assert.match(source, /formatElapsed/);
});

test('/idle-time-setup slash command is registered', () => {
  const commandPath = path.join(rootDir, 'commands', 'idle-time-setup.md');
  assert.ok(fs.existsSync(commandPath), 'expected slash command to exist');

  const contents = fs.readFileSync(commandPath, 'utf8');
  assert.match(contents, /^---/, 'expected frontmatter');
  assert.match(contents, /description:/);
  assert.match(contents, /statusline-fragment\.js/);
  assert.match(contents, /refreshInterval/);
});

test('hook commands run when the plugin is installed under a path with a space', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'idle-timing-install-'));
  const pluginRoot = path.join(tempDir, 'First Last', 'plugin');
  for (const dir of ['scripts', 'src']) {
    fs.cpSync(path.join(rootDir, dir), path.join(pluginRoot, dir), { recursive: true });
  }
  const { hooks } = JSON.parse(fs.readFileSync(path.join(rootDir, 'hooks', 'hooks.json'), 'utf8'));

  for (const [event, [{ hooks: [hook] }]] of Object.entries(hooks)) {
    const result = spawnSync('sh', ['-c', hook.command], {
      input: JSON.stringify({ session_id: 'session-1' }),
      encoding: 'utf8',
      env: {
        ...process.env,
        CLAUDE_PLUGIN_ROOT: pluginRoot,
        CLAUDE_PLUGIN_DATA: path.join(tempDir, 'data')
      }
    });
    assert.equal(result.status, 0, `${event}: ${result.stderr}`);
  }
});

test('shell scripts are checked out with LF line endings', () => {
  const scriptsDir = path.join(rootDir, 'scripts');
  for (const name of fs.readdirSync(scriptsDir).filter((entry) => entry.endsWith('.sh'))) {
    const source = fs.readFileSync(path.join(scriptsDir, name), 'utf8');
    assert.ok(!source.includes('\r'), `${name} has CRLF line endings`);
  }
});
