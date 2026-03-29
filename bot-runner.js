/**
 * bot-runner.js
 *
 * Manages spawned Discord bot child processes.
 * Each bot runs in its own Node.js process with the generated code
 * written to a temporary file and executed via child_process.spawn.
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

// Map of botId -> { process, logs, status, startedAt }
const bots = new Map();

const MAX_LOG_LINES = 200;
const BOTS_TMP_DIR = path.join(os.tmpdir(), 'discord-bot-maker');

// Ensure temp directory exists
if (!fs.existsSync(BOTS_TMP_DIR)) {
  fs.mkdirSync(BOTS_TMP_DIR, { recursive: true });
}

/**
 * Start a bot process.
 * @param {string} botId - Unique identifier
 * @param {string} token  - Discord bot token (never logged)
 * @param {string} code   - Generated JS code
 */
async function start(botId, token, code) {
  if (bots.has(botId)) {
    stop(botId);
  }

  // Write the generated code to a temp file
  const botFile = path.join(BOTS_TMP_DIR, `${botId}.js`);
  fs.writeFileSync(botFile, code, 'utf8');

  const entry = {
    process: null,
    logs: [],
    status: 'starting',
    startedAt: new Date().toISOString(),
    file: botFile,
  };
  bots.set(botId, entry);

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [botFile], {
      env: {
        ...process.env,
        DISCORD_BOT_TOKEN: token,
        // Ensure discord.js can be found from the project root
        NODE_PATH: path.join(__dirname, 'node_modules'),
      },
      cwd: __dirname,
    });

    entry.process = child;

    const appendLog = (source, data) => {
      const lines = data.toString().split('\n').filter(Boolean);
      for (const line of lines) {
        const logLine = `[${source}] ${line}`;
        entry.logs.push(logLine);
        if (entry.logs.length > MAX_LOG_LINES) entry.logs.shift();

        // Detect "ready" signal from the bot
        if (source === 'stdout' && /ready|logged in|online/i.test(line)) {
          entry.status = 'online';
        }
      }
    };

    child.stdout.on('data', (d) => appendLog('stdout', d));
    child.stderr.on('data', (d) => appendLog('stderr', d));

    child.on('error', (err) => {
      appendLog('error', err.message);
      entry.status = 'error';
      reject(new Error(`Failed to spawn bot process: ${err.message}`));
    });

    child.on('exit', (code, signal) => {
      entry.status = code === 0 ? 'stopped' : 'crashed';
      appendLog('system', `Process exited with code ${code}, signal ${signal}`);
      // Clean up temp file on exit
      try { fs.unlinkSync(botFile); } catch (_) {}
    });

    // Give the process 2 seconds to error out before resolving
    setTimeout(() => {
      if (entry.status === 'starting') entry.status = 'running';
      if (child.exitCode !== null && child.exitCode !== 0) {
        reject(new Error(`Bot exited immediately. Logs:\n${entry.logs.join('\n')}`));
      } else {
        resolve({ status: entry.status, startedAt: entry.startedAt });
      }
    }, 2000);
  });
}

/**
 * Stop a running bot.
 */
function stop(botId) {
  const entry = bots.get(botId);
  if (!entry) return { success: false, error: 'Bot not found' };

  if (entry.process && !entry.process.killed) {
    entry.process.kill('SIGTERM');
  }

  // Clean up temp file if still present
  try { if (entry.file) fs.unlinkSync(entry.file); } catch (_) {}

  bots.delete(botId);
  return { success: true };
}

/**
 * Stop all running bots.
 */
function stopAll() {
  for (const [id] of bots) {
    stop(id);
  }
}

/**
 * List all bots and their statuses.
 */
function list() {
  const result = [];
  for (const [id, entry] of bots) {
    result.push({
      botId: id,
      status: entry.status,
      startedAt: entry.startedAt,
      logCount: entry.logs.length,
    });
  }
  return result;
}

/**
 * Return logs for a bot, or null if not found.
 */
function getLogs(botId) {
  const entry = bots.get(botId);
  return entry ? entry.logs : null;
}

module.exports = { start, stop, stopAll, list, getLogs };
