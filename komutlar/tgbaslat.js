/**
 * /tgbaslat
 * Discord tarafı: Discord hesabı için tek kullanımlık kod üretir ve DM'e gönderir.
 * Kod Telegram'da /dcbagla <KOD> ile onaylanır. Kod kanala açıkça yazılmaz;
 * aksi halde başka bir Telegram kullanıcısı kodu kullanıp hesabı ele geçirebilir.
 */
const { getLangSync } = require("../dil");
const bridge = require("../util/riseid-bridge");

exports.run = async (client, message) => {
  const lang = bridge.normalizeLang(getLangSync(message.author.id));
  const tr = lang === "tr";
  const res = await bridge.call("POST", "/api/bot/link/start-discord", {
    discordId: message.author.id,
    discordTag: message.author.tag || message.author.username || "",
    lang,
  });
  if (!res?.ok) {
    return message.channel.send(`❌ ${res?.message || (tr ? "Kod oluşturulamadı." : "Could not create a code.")}`);
  }

  const minutes = Number(res.expiresInMinutes || 10);
  const code = String(res.code || "");
  const dmText = tr
    ? `🔐 Telegram bağlama kodun: **${code}**\n\nTelegram'da @RiseBrawlBot'a şu komutu yaz:\n\`/dcbagla ${code}\`\n\nKod ${minutes} dakika geçerli ve tek kullanımlıktır. Kodu kimseyle paylaşma.`
    : `🔐 Your Telegram link code: **${code}**\n\nSend this to @RiseBrawlBot on Telegram:\n\`/dcbagla ${code}\`\n\nThis code is valid for ${minutes} minutes and single-use. Do not share it.`;

  /* Etkileşim 3 saniyede yanıtlanmalı: önce kısa onay gönder, DM'i sonra at. */
  await message.channel.send(
    tr ? "📨 Bağlama kodunu DM'ine gönderiyorum..." : "📨 Sending your link code to your DMs..."
  );

  try {
    await message.author.send(dmText);
    await message.channel.send(
      tr
        ? "📬 Bağlama kodunu DM'den gönderdim. Telegram'da @RiseBrawlBot'a `/dcbagla KOD` yaz."
        : "📬 I sent the link code to your DMs. Send `/dcbagla CODE` to @RiseBrawlBot on Telegram."
    );
  } catch {
    await message.channel.send(
      tr
        ? "❌ Sana DM gönderemedim (DM'lerin kapalı olabilir). Telegram'da @RiseBrawlBot'a `/dcbagla` yaz; kod oraya gelir, sonra burada `/tgbagla` komutuyla onayla."
        : "❌ I couldn't DM you (your DMs may be closed). Send `/dcbagla` to @RiseBrawlBot on Telegram; the code arrives there, then confirm here with `/tgbagla`."
    );
  }
};

exports.conf = {
  enabled: true,
  guildOnly: false,
  aliases: ["tgbaslat", "tgkod", "telegramkod"],
  permLevel: 0,
};

exports.help = {
  name: "tgbaslat",
  description: "Telegram hesabı bağlamak için DM'e tek kullanımlık kod gönderir.",
  usage: "tgbaslat",
};
