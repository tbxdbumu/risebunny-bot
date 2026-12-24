/**
 * r!tgsil
 * Discord tarafı: mesajı yazanın Discord hesabına bağlı Telegram hesabını ayırır.
 */
const { getLangSync } = require("../dil");
const bridge = require("../util/riseid-bridge");

exports.run = async (client, message) => {
  const lang = bridge.normalizeLang(getLangSync(message.author.id));
  const tr = lang === "tr";
  const res = await bridge.call("POST", "/api/bot/link/unlink-discord", {
    discordId: message.author.id,
    lang,
  });
  if (!res?.ok) {
    return message.channel.send(`❌ ${res?.message || (tr ? "Bağlantı kaldırılamadı." : "Could not unlink.")}`);
  }
  const removed = Boolean(res.removed);
  return message.channel.send(
    tr
      ? removed
        ? "✅ Telegram bağlantısı kaldırıldı."
        : "ℹ️ Bağlı Telegram hesabı yoktu."
      : removed
        ? "✅ Telegram link removed."
        : "ℹ️ There was no linked Telegram account."
  );
};

exports.conf = {
  enabled: true,
  guildOnly: false,
  aliases: ["tgsil", "telegramsil", "tgunlink", "dckaldir"],
  permLevel: 0,
};

exports.help = {
  name: "tgsil",
  description: "Discord hesabına bağlı Telegram hesabını ayırır.",
  usage: "tgsil",
};
