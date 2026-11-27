'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Client, Events, GatewayIntentBits, REST, Routes, SlashCommandBuilder } = require('discord.js');

const root = __dirname;
const envPath = path.join(root, '.env');
if (fs.existsSync(envPath)) process.loadEnvFile(envPath);

const COMMANDS = [
  new SlashCommandBuilder()
    .setName('cendria')
    .setDescription('Cendria tools and Discord AI')
    .addSubcommand((subcommand) => subcommand.setName('help').setDescription('Show bot commands and setup help'))
    .addSubcommand((subcommand) => subcommand.setName('ping').setDescription('Check the bot connection to Cendria'))
    .addSubcommand((subcommand) => subcommand.setName('status').setDescription('Show aggregate Cendria service status'))
    .addSubcommand((subcommand) => subcommand.setName('stats').setDescription('Show aggregate Cendria account and portfolio counts'))
    .addSubcommand((subcommand) => subcommand
      .setName('plan')
      .setDescription('Estimate compound growth; does not place trades')
      .addNumberOption((option) => option.setName('starting_amount').setDescription('Starting balance in dollars').setRequired(true).setMinValue(0).setMaxValue(100000000))
      .addNumberOption((option) => option.setName('monthly_contribution').setDescription('Monthly contribution in dollars').setRequired(true).setMinValue(0).setMaxValue(1000000))
      .addNumberOption((option) => option.setName('annual_return').setDescription('Assumed annual return percentage (estimate only)').setRequired(true).setMinValue(0).setMaxValue(100))
      .addIntegerOption((option) => option.setName('years').setDescription('Projection period in years').setRequired(true).setMinValue(1).setMaxValue(60)))
    .addSubcommand((subcommand) => subcommand
      .setName('ask')
      .setDescription('Ask the Discord AI assistant')
      .addStringOption((option) => option.setName('question').setDescription('Your question').setRequired(true).setMaxLength(4000)))
    .toJSON()
];

function loadConfig(env = process.env) {
  const required = ['DISCORD_BOT_TOKEN', 'DISCORD_CLIENT_ID', 'CENDRIA_STATUS_API_KEY'];
  const missing = required.filter((name) => !env[name]);
  if (missing.length) throw new Error(`Missing required .env settings: ${missing.join(', ')}.`);
  if (env.CENDRIA_STATUS_API_KEY.length < 32) throw new Error('CENDRIA_STATUS_API_KEY must be at least 32 characters.');
  if (!/^\d{5,30}$/.test(env.DISCORD_CLIENT_ID)) throw new Error('DISCORD_CLIENT_ID must be the numeric application ID from Discord Developer Portal.');
  if (env.DISCORD_GUILD_ID && !/^\d{5,30}$/.test(env.DISCORD_GUILD_ID)) throw new Error('DISCORD_GUILD_ID must be a numeric Discord server ID.');

  const apiUrl = new URL(env.CENDRIA_STATUS_API_URL || 'http://127.0.0.1:3000');
  const localHttp = apiUrl.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(apiUrl.hostname);
  if (apiUrl.protocol !== 'https:' && !localHttp) throw new Error('CENDRIA_STATUS_API_URL must use HTTPS except for the local development server.');
  const baseUrl = apiUrl.toString().replace(/\/$/, '').replace(/\/api\/integrations\/discord\/(?:status|ask)\/?$/, '');
  const aiProvider = (env.DISCORD_AI_PROVIDER || (env.CENDRIA_AI_API_KEY ? 'groq' : 'openai')).toLowerCase();
  if (!['openai', 'groq'].includes(aiProvider)) throw new Error('DISCORD_AI_PROVIDER must be openai or groq.');
  return {
    token: env.DISCORD_BOT_TOKEN,
    clientId: env.DISCORD_CLIENT_ID,
    guildId: env.DISCORD_GUILD_ID || null,
    apiBaseUrl: baseUrl,
    apiKey: env.CENDRIA_STATUS_API_KEY,
    aiProvider,
    aiKey: aiProvider === 'groq' ? env.GROQ_API_KEY || env.CENDRIA_AI_API_KEY || '' : env.OPENAI_API_KEY || '',
    aiModel: env.DISCORD_AI_MODEL || (aiProvider === 'groq' ? 'openai/gpt-oss-20b' : 'gpt-4o-mini')
  };
}

function formatStatus(status) {
  const services = Object.entries(status.services || {}).map(([name, value]) => `• **${name}**: ${value}`).join('\n');
  const stats = status.stats || {};
  const counts = [
    `Accounts: ${stats.registeredAccounts ?? '—'}`,
    `Reports: ${stats.researchReports ?? '—'}`,
    `Portfolio positions: ${stats.portfolioPositions ?? '—'}`,
    `Watchlist symbols: ${stats.watchlistSymbols ?? '—'}`
  ].join(' · ');
  return [`**${status.name || 'Cendria'} status** · ${status.status || 'unknown'}`, services || 'No service details returned.', counts, `Checked: ${status.checkedAt || 'unknown'}`].join('\n');
}

function truncateReply(value, limit = 1900) {
  const text = String(value || '').trim();
  if (!text) return 'Cendria returned an empty response.';
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

function formatStats(status) {
  const stats = status.stats || {};
  return [
    `**${status.name || 'Cendria'} aggregate stats**`,
    `Registered accounts: ${stats.registeredAccounts ?? '—'}`,
    `Verified active accounts: ${stats.verifiedAccounts ?? '—'}`,
    `Research reports: ${stats.researchReports ?? '—'}`,
    `Portfolio positions: ${stats.portfolioPositions ?? '—'}`,
    `Watchlist symbols: ${stats.watchlistSymbols ?? '—'}`,
    '',
    'These are totals across Cendria, not your personal account data.'
  ].join('\n');
}

function calculatePlan({ startingAmount, monthlyContribution, annualReturnPercent, years }) {
  const monthlyRate = annualReturnPercent / 100 / 12;
  const months = years * 12;
  const factor = (1 + monthlyRate) ** months;
  const endingValue = startingAmount * factor + (monthlyRate === 0 ? monthlyContribution * months : monthlyContribution * (factor - 1) / monthlyRate);
  const totalContributed = startingAmount + monthlyContribution * months;
  return { endingValue, totalContributed, estimatedGrowth: endingValue - totalContributed };
}

function createApi(config, fetchImpl = fetch) {
  return async function api(endpoint, body) {
    const response = await fetchImpl(`${config.apiBaseUrl}/api/integrations/discord/${endpoint}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(endpoint === 'ask' ? 45000 : 10000)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = typeof data.error?.message === 'string' ? data.error.message : `Cendria API returned HTTP ${response.status}.`;
      throw new Error(message);
    }
    return data;
  };
}

function createAi(config, fetchImpl = fetch) {
  return async function answer(question) {
    if (!config.aiKey) throw new Error(`Discord AI is not configured. Add ${config.aiProvider === 'groq' ? 'GROQ_API_KEY' : 'OPENAI_API_KEY'} to the bot .env file.`);
    const providerUrl = config.aiProvider === 'groq' ? 'https://api.groq.com/openai/v1/chat/completions' : 'https://api.openai.com/v1/chat/completions';
    let response;
    try {
      response = await fetchImpl(providerUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: ['Bearer', config.aiKey].join(' ') },
        body: JSON.stringify({ model: config.aiModel, messages: [{ role: 'user', content: question }] }),
        signal: AbortSignal.timeout(45000)
      });
    } catch {
      throw new Error(`The ${config.aiProvider} service could not be reached. Try again shortly.`);
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`${config.aiProvider} request failed (HTTP ${response.status}). Check the bot API key and account usage.`);
    const answerText = data.choices?.[0]?.message?.content;
    if (typeof answerText !== 'string' || !answerText.trim()) throw new Error('OpenAI returned an empty answer.');
    return answerText.trim();
  };
}

function handleInteraction(interaction, api, answer = async () => { throw new Error('Discord AI is not configured.'); }) {
  if (!interaction.isChatInputCommand() || interaction.commandName !== 'cendria') return Promise.resolve(false);
  return (async () => {
    let deferred = false;
    try {
      const requestedSubcommand = interaction.options.data?.[0]?.name;
      await interaction.deferReply({ ephemeral: requestedSubcommand !== 'ask' });
      deferred = true;
      const subcommand = interaction.options.getSubcommand();
      if (subcommand === 'help') {
        await interaction.editReply('**Cendria Discord bot**\n`/cendria ask question:` — ask the Discord AI in-channel\n`/cendria stats` — view aggregate account and portfolio counts\n`/cendria plan` — estimate compound growth; no trades are placed\n`/cendria status` — view Cendria service status\n`/cendria ping` — test the Cendria API connection\n\nStats and plans are private to you. Discord AI uses the bot’s separate OpenAI or Groq API key.');
      } else if (subcommand === 'ping') {
        const status = await api('status');
        await interaction.editReply(`Cendria API reachable. Service status: **${status.status || 'unknown'}**. This confirms the API responded, not that every integration is healthy.`);
      } else if (subcommand === 'status') {
        await interaction.editReply(truncateReply(formatStatus(await api('status'))));
      } else if (subcommand === 'stats') {
        await interaction.editReply(truncateReply(formatStats(await api('status'))));
      } else if (subcommand === 'plan') {
        const result = calculatePlan({
          startingAmount: interaction.options.getNumber('starting_amount', true),
          monthlyContribution: interaction.options.getNumber('monthly_contribution', true),
          annualReturnPercent: interaction.options.getNumber('annual_return', true),
          years: interaction.options.getInteger('years', true)
        });
        const dollars = (amount) => amount.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
        await interaction.editReply([
          '**Illustrative compound-growth estimate**',
          `Projected balance: ${dollars(result.endingValue)}`,
          `Contributions: ${dollars(result.totalContributed)}`,
          `Estimated growth: ${dollars(result.estimatedGrowth)}`,
          '',
          'Hypothetical only—not a forecast or investment advice. Returns are not guaranteed; excludes taxes, fees, and inflation. This does not place trades or move money.'
        ].join('\n'));
      } else if (subcommand === 'ask') {
        const question = interaction.options.getString('question', true).trim();
        if (!question) throw new Error('Enter a question to ask Cendria.');
        const response = await answer(question);
        await interaction.editReply(truncateReply(response));
      } else {
        await interaction.editReply('Unknown command. Use `/cendria help`.');
      }
    } catch (error) {
      console.warn('Discord interaction failed:', error.name || 'Error', error.message);
      const message = truncateReply(`The Discord bot could not complete that request: ${error.message || 'An unexpected error occurred.'}`);
      if (deferred || interaction.deferred) await interaction.editReply(message);
      else if (!interaction.replied) await interaction.reply({ content: message, ephemeral: true });
      else await interaction.followUp({ content: message, ephemeral: true });
    }
    return true;
  })();
}

async function registerCommands(config, rest = new REST({ version: '10' }).setToken(config.token)) {
  const route = config.guildId
    ? Routes.applicationGuildCommands(config.clientId, config.guildId)
    : Routes.applicationCommands(config.clientId);
  await rest.put(route, { body: COMMANDS });
  return config.guildId ? 'guild' : 'global';
}

async function startBot() {
  const config = loadConfig();
  const scope = await registerCommands(config);
  console.log(`Registered Cendria slash commands (${scope}).`);
  if (process.argv.includes('--register-only')) return;

  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  const api = createApi(config);
  const answer = createAi(config);
  client.once(Events.ClientReady, (readyClient) => {
    console.log(`Cendria bot connected as ${readyClient.user.tag}.`);
  });
  client.on(Events.InteractionCreate, (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    console.log(`Received Discord command /${interaction.commandName}${interaction.options.data?.[0]?.name ? ` ${interaction.options.data[0].name}` : ''}.`);
    handleInteraction(interaction, api, answer).catch(async (error) => {
      console.error('Could not complete Discord interaction:', error.name || 'Error', error.message);
      const message = 'Cendria could not complete that command. Check the local bot log for details.';
      try {
        if (interaction.deferred) await interaction.editReply(message);
        else if (!interaction.replied) await interaction.reply({ content: message, ephemeral: true });
        else await interaction.followUp({ content: message, ephemeral: true });
      } catch (replyError) {
        console.error('Could not send Discord interaction error reply:', replyError.name || 'Error', replyError.message);
      }
    });
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      client.destroy();
      process.exit(0);
    });
  }
  await client.login(config.token);
}

if (require.main === module) {
  startBot().catch((error) => {
    if (error.status === 401 || /401: Unauthorized/i.test(error.message)) {
      console.error('Cendria Discord bot could not start: Discord rejected the bot token. Generate a new token in Discord Developer Portal > Application > Bot, update DISCORD_BOT_TOKEN in the private .env, and confirm DISCORD_CLIENT_ID belongs to that same application. Never paste the token into chat.');
    } else {
      console.error('Cendria Discord bot could not start:', error.message);
    }
    process.exitCode = 1;
  });
}

module.exports = { COMMANDS, calculatePlan, createAi, createApi, formatStats, formatStatus, handleInteraction, loadConfig, registerCommands, truncateReply };
