/**
 * /tgbagla kod:<KOD>
 * Discord tarafı: Telegram'da /dcbagla ile üretilen tek kullanımlık kodu onaylar.
 * Bağlama daima mesajı yazanın Discord hesabına (message.author.id) yapılır;
 * başkasının Discord ID'si/etiketi yazılarak hesap sahiplenilemez.
 */
const { getLangSync } = require("../dil");
const bridge = require("../util/riseid-bridge");

exports.run = async (client, message, args) => {
  const lang = bridge.normalizeLang(getLangSync(message.author.id));
  const tr = lang === "tr";
  const code = String(args?.[0] || "").trim();
  if (!code) {
    return message.channel.send(
      tr
        ? "Kullanım: `/tgbagla` komutunu açıp `kod` seçeneğine kodu yaz.\nKodu Telegram'da @RiseBrawlBot'a `/dcbagla` yazarak al (kod Telegram sohbetine gelir)."
        : "Usage: use `/tgbagla` and enter the code in the `kod` option.\nGet the code by sending `/dcbagla` to @RiseBrawlBot on Telegram (the code arrives in your Telegram chat)."
    );
  }

  const res = await bridge.call("POST", "/api/bot/link/confirm-discord", {
    discordId: message.author.id,
    discordTag: message.author.tag || message.author.username || "",
    code,
    lang,
  });
  if (!res?.ok) {
    return message.channel.send(`❌ ${res?.message || (tr ? "Bağlama başarısız." : "Linking failed.")}`);
  }
  const fmt = new Intl.NumberFormat(tr ? "tr-TR" : "en-US");
  const text = tr
    ? `✅ Telegram hesabı bağlandı!\nTelegram ID: **${res.telegramId}**\n💵 RiseBunny Cash: **${fmt.format(Number(res.riseCash || 0))}**\n⭐ Star Cash: **${fmt.format(Number(res.starCash || 0))}**`
    : `✅ Telegram account linked!\nTelegram ID: **${res.telegramId}**\n💵 RiseBunny Cash: **${fmt.format(Number(res.riseCash || 0))}**\n⭐ Star Cash: **${fmt.format(Number(res.starCash || 0))}**`;
  return message.channel.send(text);
};

exports.conf = {
  enabled: true,
  guildOnly: false,
  aliases: ["tgbagla", "telegrambagla", "tgekle", "dcekle"],
  permLevel: 0,
};

exports.help = {
  name: "tgbagla",
  description: "Telegram'da /dcbagla ile alınan kodla Discord hesabını bağlar.",
  usage: "tgbagla <kod>",
};
