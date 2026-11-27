'use strict';

const API = () => {
  const configured = process.env.CENDRIA_STATUS_API_URL;
  const base = configured?.replace(/\/api\/integrations\/discord\/(?:status|ask)\/?$/, '').replace(/\/$/, '');
  return { base, key: process.env.CENDRIA_STATUS_API_KEY };
};
async function api(path, method = 'GET', body) {
  const { base, key } = API();
  if (!base || !key) throw new Error('Cendria connection is not configured by the bot administrator.');
  const response = await fetch(`${base}/api/integrations/discord/${path}`, {
    method, headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', ...(body ? {'Content-Type':'application/json'} : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(50000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error?.message || `Cendria API returned HTTP ${response.status}.`);
  return data;
}
const help = `**Cendria Discord commands**\n\`/cendria help\` — show commands\n\`/cendria ask <question>\` — ask Cendria AI anything\n\`/cendria status\` — check app services\n\`/cendria review\` — ask AI to review the app and suggest improvements\n\`/cendria feedback <message>\` — send feedback for AI triage\n\`/cendria portfolio\` — explain portfolio features\n\`/cendria markets\` — explain market-data status\n\`/cendria research <ticker or topic>\` — ask for research guidance\n\`/cendria commands\` — list command examples\n\nPrefix alternative: \`!cendria <command>\`. Mention the bot with a question to ask it directly.`;
const examples = '`/cendria ask What is diversification?`\n`/cendria review`\n`/cendria feedback The portfolio chart is hard to read`\n`/cendria research AAPL`';
async function answer(message, question) {
  const data = await api('ask', 'POST', { question: question.slice(0, 4000), discordUserId: message.author.id, channelId: message.channelId, guildId: message.guildId || '' });
  const reply = String(data.answer || '').trim();
  if (!reply) throw new Error('Cendria AI returned an empty response.');
  await message.reply(reply.length > 1900 ? `${reply.slice(0,1890)}…` : reply);
}
async function handleCendriaQuestion(message) {
  if (!message || message.author?.bot) return false;
  const raw = String(message.cleanContent || message.content || '').trim();
  const match = raw.match(/^!cendria\s*(.*)$/i);
  const mentioned = Boolean(message.mentions?.me);
  if (!match && !mentioned) {
    // Respond to natural-language questions in channels where the bot is explicitly invoked only.
    return false;
  }
  const input = (match ? match[1] : raw.replace(/<@!?\d+>/g, '')).trim();
  const [command = '', ...rest] = input.split(/\s+/);
  const arg = rest.join(' ').trim();
  try {
    switch (command.toLowerCase()) {
      case '': case 'ask': await answer(message, arg || 'Please introduce Cendria and explain how you can help.'); break;
      case 'help': case 'commands': await message.reply(`${help}\n\n**Examples**\n${examples}`); break;
      case 'status': {
        const s = await api('status');
        const lines = Object.entries(s.services || {}).map(([k,v]) => `• **${k}**: ${v}`).join('\n');
        await message.reply(`**Cendria service status** · ${s.status}\n${lines}\nAccounts: ${s.stats?.registeredAccounts ?? '—'} · Reports: ${s.stats?.researchReports ?? '—'}\nChecked: ${s.checkedAt || 'now'}`); break;
      }
      case 'review': await answer(message, 'Review the Cendria financial research web app based on the available app status and feature information. Give actionable feedback on dashboard usability, navigation, accessibility, security, data integrity, and missing features. Clearly distinguish what you can verify from what you cannot inspect. Do not claim you visually browsed the live website.'); break;
      case 'feedback': if (!arg) { await message.reply('Add your feedback after the command. Example: `!cendria feedback The dashboard needs a clearer portfolio chart`.'); break; }
        await answer(message, `A user submitted this Cendria app feedback. Triage it, identify the likely area, explain the impact, and suggest a practical fix. Do not claim it has been saved to an official ticket system. Feedback: ${arg}`); break;
      case 'portfolio': await answer(message, 'Explain Cendria portfolio features, how users add holdings, what calculations use user-entered data, and important limitations.'); break;
      case 'markets': await answer(message, 'Explain Cendria market-data and watchlist features, provider configuration, quote timestamps, delays, and limitations.'); break;
      case 'research': await answer(message, `Help the user research this company or topic using only verifiable information and sources available to you. If live sources are unavailable, say so. Query: ${arg || 'Explain how Cendria research works.'}`); break;
      default: await answer(message, `The user used an unrecognised Cendria command: ${command}. Explain the available commands and then help with their request if possible. Request: ${arg}`);
    }
  } catch (error) {
    await message.reply(`Cendria could not complete that request: ${error.message}`);
  }
  return true;
}
module.exports = { handleCendriaQuestion };
