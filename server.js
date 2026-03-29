require('dotenv').config();
const express = require('express');
const path = require('path');
const Anthropic = require('@anthropic-ai/sdk');
const botRunner = require('./bot-runner');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});

// Generate bot code using Claude
app.post('/api/generate', async (req, res) => {
  const { description, features } = req.body;

  if (!description) {
    return res.status(400).json({ error: 'Bot description is required' });
  }

  if (!process.env.ANTHROPIC_API_KEY) {
    return res.status(500).json({ error: 'ANTHROPIC_API_KEY is not configured on the server' });
  }

  try {
    const prompt = buildPrompt(description, features);

    const message = await anthropic.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 4096,
      messages: [{ role: 'user', content: prompt }],
    });

    const rawText = message.content[0].text;
    const code = extractCode(rawText);

    res.json({ code, explanation: rawText });
  } catch (err) {
    console.error('Generation error:', err);
    res.status(500).json({ error: err.message || 'Failed to generate bot code' });
  }
});

// Start a bot with the provided token and generated code
app.post('/api/bots/start', async (req, res) => {
  const { token, code, botId } = req.body;

  if (!token || !code) {
    return res.status(400).json({ error: 'token and code are required' });
  }

  // Basic token format validation (Discord tokens are not empty and contain dots)
  if (typeof token !== 'string' || token.trim().length < 20) {
    return res.status(400).json({ error: 'Invalid Discord bot token format' });
  }

  try {
    const id = botId || `bot_${Date.now()}`;
    const result = await botRunner.start(id, token.trim(), code);
    res.json({ botId: id, ...result });
  } catch (err) {
    console.error('Bot start error:', err);
    res.status(500).json({ error: err.message || 'Failed to start bot' });
  }
});

// Stop a running bot
app.post('/api/bots/:botId/stop', (req, res) => {
  const { botId } = req.params;
  const result = botRunner.stop(botId);
  res.json(result);
});

// Get status of all bots
app.get('/api/bots', (req, res) => {
  res.json(botRunner.list());
});

// Get logs for a specific bot
app.get('/api/bots/:botId/logs', (req, res) => {
  const { botId } = req.params;
  const logs = botRunner.getLogs(botId);
  if (logs === null) {
    return res.status(404).json({ error: 'Bot not found' });
  }
  res.json({ logs });
});

// Cleanup all bots on server shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down — stopping all bots...');
  botRunner.stopAll();
  process.exit(0);
});

app.listen(PORT, () => {
  console.log(`Discord Bot Maker running at http://localhost:${PORT}`);
  if (!process.env.ANTHROPIC_API_KEY) {
    console.warn('WARNING: ANTHROPIC_API_KEY is not set. Bot generation will not work.');
  }
});

// ─── Helpers ────────────────────────────────────────────────────────────────

function buildPrompt(description, features = []) {
  const featureList = features.length
    ? `\nInclude these specific features:\n${features.map((f) => `- ${f}`).join('\n')}`
    : '';

  return `You are an expert Discord bot developer. Generate a complete, working Discord.js v14 bot based on the following description.

Bot description: ${description}${featureList}

Requirements:
- Use Discord.js v14 with the latest API (discord.js package)
- The bot token will be injected via the DISCORD_BOT_TOKEN environment variable — do NOT hardcode any token
- Use slash commands (not prefix commands) with proper command registration via REST API
- Handle the "interactionCreate" event for slash commands
- Handle the "ready" event and log when the bot is online
- Include proper error handling
- The code must be a single self-contained Node.js file
- Do NOT include require('dotenv') or any .env loading — the token is already in process.env.DISCORD_BOT_TOKEN
- Do NOT include any installation instructions or markdown explanations inside the code block

Respond with ONLY the JavaScript code inside a single \`\`\`javascript code block, followed by a brief plain-text explanation of what the bot does and its commands.`;
}

function extractCode(text) {
  const match = text.match(/```(?:javascript|js)?\n([\s\S]*?)```/);
  return match ? match[1].trim() : text.trim();
}
