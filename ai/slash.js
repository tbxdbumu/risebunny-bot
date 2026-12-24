/**
 * Slash komut altyapısı — TEK KAYNAK.
 *
 * NEDEN BU DOSYA
 * --------------
 * Ölçülen sorun (2026-10-26): Botun kodunda slash komut altyapısı HİÇ
 * yoktu — ne `SlashCommandBuilder`, ne `client.application.commands.set`,
 * ne `interaction.isChatInputCommand()`; `events/interactionCreate.js`
 * yalnızca buton/select/modal işliyordu.
 *
 * Buna rağmen Discord'da 8 komut görünüyordu (`/daily`, `/help`,
 * `/language`, `/level`, `/ping`, `/profile`, `/stats`, `/balance`) çünkü
 * eski bir sürüm bunları kaydetmişti. Ama hiçbirinin arkasında işleyici
 * olmadığı için hepsi "Bu komut yüklenemedi" veriyordu.
 *
 * ÇÖZÜM
 * -----
 * 1) Komutlar `SlashCommandBuilder` ile tanımlanır ve bot açılışında
 *    `client.application.commands.set(...)` ile GERÇEK listeyle
 *    ÜZERİNE YAZILIR (eski/stale kayıtlar böylece temizlenir).
 * 2) Her slash komut, mevcut prefix komutunun `run()` fonksiyonuna delege
 *    edilir. Böylece iş mantığı TEK yerde kalır — davet, para, XP, soft-ban
 *    gibi yan etkiler prefix'le birebir aynı çalışır.
 * 3) Mevcut komutlar `message` beklediği için ince bir "sahte message"
 *    nesnesi kurulur ve `channel.send/reply` çağrıları etkileşime yönlenir.
 *
 * KOMUT EŞLEŞMELERİ (hepsi mevcut prefix komutlarına gider)
 * --------------------------------------------------------
 *   /daily     → komutlar/gunluk.js        (r!günlük)
 *   /help      → komutlar/yardım.js        (r!yardım)
 *   /language  → komutlar/dil.js           (r!dil)
 *   /level     → komutlar/seviye.js        (r!seviye)
 *   /ping      → komutlar/ping.js          (r!ping)
 *   /stats     → komutlar/istatistik.js    (r!istatistik)
 *   /balance   → komutlar/param.js         (r!param)
 *   /profile   → burada özel (kayıtlı profil — prefix karşılığı yoktu)
 *
 * VERİ KAYNAĞI (profil için)
 * --------------------------
 * `profil_<id>` anahtarı `ai/handler.js` içindeki profil-kaydetme akışı
 * tarafından yazılıyor. Yoksa uydurmuyoruz: "kayıtlı profil yok" diyoruz.
 */
const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  PermissionFlagsBits,
} = require("discord.js");
const db = require("croxydb");
const path = require("path");
const { KOMUTLAR, KATEGORILER, komutBilgi } = require("../dil");

/* ── Yardımcılar ──────────────────────────────────────────────────── */

/**
 * Prefix komutun `run(client, message, args)` imzasını slash etkileşimine
 * bağlayan ince uyarlayıcı.
 *
 * Komutlar `message.author`, `message.member`, `message.guild`,
 * `message.channel.send/reply` kullanıyor. Etkileşimde mesaj henüz yok
 * (yanıtlanmadı), o yüzden ilk çıktıyı `reply` ile, sonrakileri
 * `followUp` ile gönderiyoruz.
 */
/**
 * Boş bir Discord `Collection` taklidi.
 *
 * Komutlar `message.mentions.members.first()` gibi çağrılar yapıyor; düz
 * `new Map()` bunları karşılamaz ve slash yolu "Komut çalıştırılırken hata
 * oluştu" ile biter. Harita gibi davranır, üstüne sonuç yokken de güvenli
 * dönen Collection metodlarını ekler.
 */
function coll(items = []) {
  const m = new Map();
  for (const it of items) if (it?.id) m.set(it.id, it);
  const dizi = () => [...m.values()];
  m.first = () => dizi()[0] ?? null;
  m.last = () => dizi()[dizi().length - 1] ?? null;
  m.random = () => { const a = dizi(); return a.length ? a[Math.floor(Math.random() * a.length)] : null; };
  m.at = (i) => dizi()[i] ?? null;
  m.array = dizi;
  m.map = (fn) => dizi().map(fn);
  m.filter = (fn) => coll(dizi().filter(fn));
  m.find = (fn) => dizi().find(fn) ?? null;
  m.findIndex = (fn) => dizi().findIndex(fn);
  m.some = (fn) => dizi().some(fn);
  m.every = (fn) => dizi().every(fn);
  m.reduce = (fn, bas) => dizi().reduce(fn, bas);
  return m;
}

function mesajTaklidi(interaction, args, ek = {}) {
  const gonder = async (payload) => {
    const govde = typeof payload === "string" ? { content: payload } : { ...payload };
    try {
      if (interaction.deferred || interaction.replied) return await interaction.followUp({ ...govde, fetchReply: true });
      return await interaction.reply({ ...govde, fetchReply: true });
    } catch (e) {
      console.error("[Slash] yanıt gönderilemedi:", e?.message || e);
      return null;
    }
  };

  const sahte = {
    client: interaction.client,
    author: interaction.user,
    member: interaction.member,
    guild: interaction.guild,
    channel: interaction.channel,
    channelId: interaction.channelId,
    guildId: interaction.guildId,
    id: interaction.id,
    content: ek.canonical ? `r!${ek.canonical} ${args.join(" ")}`.trim() : args.join(" "),
    args,
    createdAt: new Date(interaction.createdTimestamp),
    createdTimestamp: interaction.createdTimestamp,
    system: false,
    webhookId: null,
    pinnable: false,
    partial: false,
    type: 0,
    url: `https://discord.com/channels/${interaction.guildId}/${interaction.channelId}/${interaction.id}`,
    mentions: {
      members: coll(ek.members || []),
      users: coll(ek.users || []),
      roles: coll(ek.roles || []),
      channels: coll(ek.channels || []),
      everyone: false,
      repliedUser: null,
    },
    attachments: coll(),
    embeds: [],
    components: [],
    stickers: coll(),
    flags: { bitfield: 0, has: () => false },
    /* Slash yolundan çağrıldığını komutlar bilsin (yardım menüsü r! yerine
       slash adreslerini göstersin diye). */
    __slash: true,
    __slashYolu: slashKullanimi,
    reply: gonder,
    answer: gonder,
    delete: async () => {},
    edit: async (payload) => interaction.editReply(typeof payload === "string" ? { content: payload } : payload).catch(() => null),
    react: async () => {},
    pin: async () => {},
    unpin: async () => {},
    suppressEmbeds: async () => {},
    removeAttachments: async () => {},
  };
  return sahte;
}

/**
 * `message.channel` erişimini yakalayıp `send`'i etkileşime yönlendiren
 * vekil. Komutlar `message.channel.send(...)` yazdığı için şart.
 */
function kanalVekili(interaction) {
  return new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === "id") return interaction.channelId;
        if (prop === "guild") return interaction.guild;
        if (prop === "isTextBased") return () => true;
        if (prop === "send" || prop === "sendTyping") {
          if (prop === "sendTyping") return () => Promise.resolve();
          return async (payload) => {
            const govde = typeof payload === "string" ? { content: payload } : { ...payload };
            try {
              if (interaction.deferred || interaction.replied) return await interaction.followUp({ ...govde, fetchReply: true });
              return await interaction.reply({ ...govde, fetchReply: true });
            } catch (e) {
              console.error("[Slash] kanal yanıtı gönderilemedi:", e?.message || e);
              return null;
            }
          };
        }
        const gercek = interaction.channel;
        if (gercek && typeof gercek[prop] === "function") return gercek[prop].bind(gercek);
        return gercek?.[prop];
      },
    }
  );
}

/** Prefix komut dosyasını yükler; yoksa null. */
function komutYukle(dosya) {
  try {
    return require(path.join(__dirname, "..", "komutlar", dosya));
  } catch (e) {
    console.error(`[Slash] ${dosya} yüklenemedi:`, e?.message || e);
    return null;
  }
}

/** Prefix komutunu (dosya adı veya komut nesnesi) slash etkileşimi üzerinden çalıştırır. */
async function prefixCagir(interaction, hedef, args = [], ek = {}) {
  const komut = typeof hedef === "string" ? komutYukle(hedef) : hedef;
  if (!komut?.run) {
    const msg = interaction.locale?.startsWith("tr")
      ? "Bu komut şu an kullanılamıyor."
      : "This command is currently unavailable.";
    return interaction.reply({ content: msg, ephemeral: true }).catch(() => {});
  }

  const sahte = mesajTaklidi(interaction, args, ek);
  sahte.channel = kanalVekili(interaction);
  /* Prefix komutları `message.args` beklemiyor; `args` dizisi ile çağrılır. */
  try {
    await komut.run(interaction.client, sahte, args);
  } catch (e) {
    console.error(`[Slash] ${komut.help?.name || "?"} hatası:`, e?.message || e);
    const msg = interaction.locale?.startsWith("tr")
      ? "Komut çalıştırılırken hata oluştu."
      : "Something went wrong while running the command.";
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp({ content: msg, ephemeral: true }).catch(() => {});
    } else {
      await interaction.reply({ content: msg, ephemeral: true }).catch(() => {});
    }
  }
}

/** Botun verdiği dile göre TR/EN metin. */
function dil(interaction) {
  let lang = null;
  try {
    /* Önce kullanıcı dili, sonra sunucu dili. */
    const { getLangSync } = require("../dil");
    lang = getLangSync(interaction.user.id);
  } catch {}
  if (!lang) lang = String(interaction.locale || "").startsWith("tr") ? "tr" : "en";
  return lang === "en" ? "en" : "tr";
}
const ceviri = (interaction) => {
  const L = dil(interaction);
  return (tr, en) => (L === "en" ? en : tr);
};

/* ── Komut tanımları ──────────────────────────────────────────────── */

const TANIMLAR = [
  {
    ad: "daily",
    yerel: { tr: "günlük", en: "daily" },
    aciklama: { tr: "Günlük coin ödülünü al.", en: "Claim your daily coin reward." },
    dosya: "gunluk.js",
  },
  {
    ad: "help",
    yerel: { tr: "yardım", en: "help" },
    aciklama: { tr: "Tüm bot komutlarını göster.", en: "Show all bot commands." },
    dosya: "yardım.js",
  },
  {
    ad: "language",
    yerel: { tr: "dil", en: "language" },
    aciklama: { tr: "Bot dilini ayarla.", en: "Set your language." },
    dosya: "dil.js",
    secenek: {
      ad: "kod",
      aciklama: { tr: "Dil kodu (tr/en)", en: "Language code (tr/en)" },
      secimler: [
        { ad: "tr", tr: "Türkçe", en: "Turkish" },
        { ad: "en", tr: "İngilizce", en: "English" },
      ],
    },
  },
  {
    ad: "level",
    yerel: { tr: "seviye", en: "level" },
    aciklama: { tr: "XP ve seviyeni göster.", en: "Show your XP and level." },
    dosya: "seviye.js",
  },
  {
    ad: "ping",
    yerel: { tr: "ping", en: "ping" },
    aciklama: { tr: "Bot gecikmesini göster.", en: "Show bot latency." },
    dosya: "ping.js",
  },
  {
    ad: "stats",
    yerel: { tr: "istatistik", en: "stats" },
    aciklama: { tr: "Kullanım istatistiklerini göster.", en: "Show your usage statistics." },
    dosya: "istatistik.js",
  },
  {
    ad: "balance",
    yerel: { tr: "bakiye", en: "balance" },
    aciklama: { tr: "Coin bakiyeni göster.", en: "Show your coin balance." },
    dosya: "param.js",
  },
  {
    ad: "profile",
    yerel: { tr: "profil", en: "profile" },
    aciklama: { tr: "Kayıtlı profilini göster.", en: "Show your saved profile." },
    ozel: "profil",
    kullaniciSecenegi: { ad: "kullanıcı", aciklama: { tr: "Profili gösterilecek kullanıcı", en: "User whose profile to show" } },
  },
  {
    ad: "tgbagla",
    yerel: { tr: "tgbagla", en: "tgbagla" },
    aciklama: { tr: "Telegram'dan aldığın kodla Discord hesabını bağla.", en: "Link your Discord account with a code from Telegram." },
    dosya: "tgbagla.js",
    secenek: {
      ad: "kod",
      aciklama: { tr: "Telegram'da /dcbagla ile gelen kod", en: "Code from /dcbagla on Telegram" },
      zorunlu: true,
    },
  },
  {
    ad: "tgbaslat",
    yerel: { tr: "tgbaslat", en: "tgbaslat" },
    aciklama: { tr: "Telegram hesabını bağlamak için DM'ine kod gönder.", en: "Send a Telegram link code to your DMs." },
    dosya: "tgbaslat.js",
  },
  {
    ad: "tgsil",
    yerel: { tr: "tgsil", en: "tgsil" },
    aciklama: { tr: "Discord hesabına bağlı Telegram hesabını ayır.", en: "Unlink the Telegram account linked to your Discord account." },
    dosya: "tgsil.js",
  },
];

/* ── Prefix komutlarını slash'a taşıyan genel katalog ────────────────
   Discord bir uygulamaya en fazla 100 üst düzey komut veriyor; 180+
   komutu tek tek kaydetmek mümkün değil. Bu yüzden kalan komutlar
   kategorilere (dil/komutlar.js → KOMUTLAR[ad].kat) göre gruplanır ve
   her kategori `/kategori alt-komut` şeklinde kaydedilir. 25'ten büyük
   kategoriler `/kategori-2` gibi parçalanır. Her alt komut yine aynı
   prefix komut dosyasının run() fonksiyonunu çağırır: iş mantığı tektir. */
const KAPSANAN = new Set(["günlük", "yardım", "dil", "seviye", "ping", "istatistik", "param", "tgbagla", "tgbaslat", "tgsil"]);
const ALT_ESLESTIRME = new Map();
const TANIM_SLASH = {
  "günlük": "/daily", "yardım": "/help", "dil": "/language", "seviye": "/level",
  "ping": "/ping", "istatistik": "/stats", "param": "/balance",
  "tgbagla": "/tgbagla", "tgbaslat": "/tgbaslat", "tgsil": "/tgsil",
};
/* Prefix'i olmayan, yalnızca slash olarak var olan komutlar. */
const SADECE_SLASH = new Map([["profil", "/profile"], ["profile", "/profile"]]);
/* SLASH_ONLY: ayarlar/slash.json -> sadeceSlash listesi veya
   SLASH_ONLY=afk,ban ortam değişkeniyle işaretlenen komutlar prefix'ten
   çağrılırsa çalıştırılmaz, slash adresi söylenir. */
const SLASH_ONLY = new Set();
try {
  const cfg = require("../ayarlar/slash.json");
  for (const ad of cfg.sadeceSlash || []) SLASH_ONLY.add(String(ad).toLowerCase());
} catch {}
for (const ad of String(process.env.SLASH_ONLY || "").split(",")) {
  const s = ad.trim().toLowerCase();
  if (s) SLASH_ONLY.add(s);
}

function slug(metin) {
  const harita = { "ç": "c", "ğ": "g", "ı": "i", "ö": "o", "ş": "s", "ü": "u", "â": "a", "î": "i", "û": "u" };
  let s = String(metin || "").toLowerCase().replace(/[çğıöşüâîû]/g, (h) => harita[h] || h);
  s = s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  s = s.replace(/[^a-z0-9-_\s]/g, " ").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return (s.slice(0, 32) || "komut");
}

function kategoriAciklama(kat, lang) {
  const k = KATEGORILER.find((x) => x.id === kat);
  if (k) return lang === "en" ? `${k.en} commands` : `${k.tr} komutları`;
  return lang === "en" ? "Other commands" : "Diğer komutlar";
}

function kisalt(metin, n = 100) { return String(metin || "").slice(0, n); }

/** Slash açıklamalarında `r!komut` atıfları kalmasın (slash menüsünden görünür). */
function temizAciklama(metin) {
  return String(metin || "")
    .replace(/`?r!\s*/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Discord'a kaydedilecek komut listesini üretir. */
function build(client) {
  const out = [];
  for (const t of TANIMLAR) {
    const b = new SlashCommandBuilder()
      .setName(t.ad)
      .setDescription(t.aciklama.en)
      .setDescriptionLocalizations({
        tr: t.aciklama.tr,
        "en-US": t.aciklama.en,
      })
      .setNameLocalizations({ tr: t.yerel.tr });

    if (t.secenek) {
      b.addStringOption((o) => {
        o.setName(t.secenek.ad)
          .setDescription(t.secenek.aciklama.en)
          .setDescriptionLocalizations({ tr: t.secenek.aciklama.tr })
          .setRequired(Boolean(t.secenek.zorunlu));
        if (Array.isArray(t.secenek.secimler) && t.secenek.secimler.length) {
          o.addChoices(...t.secenek.secimler.map((s) => ({ name: s.en, value: s.ad, name_localizations: { tr: s.tr } })));
        }
        return o;
      });
    }
    if (t.kullaniciSecenegi) {
      b.addUserOption((o) =>
        o
          .setName(t.kullaniciSecenegi.ad)
          .setDescription(t.kullaniciSecenegi.aciklama.en)
          .setDescriptionLocalizations({ tr: t.kullaniciSecenegi.aciklama.tr })
          .setRequired(false)
      );
    }
    out.push(b);
  }

  if (!client?.commands?.size) return out;

  ALT_ESLESTIRME.clear();
  const mevcutAdlar = new Set(TANIMLAR.map((t) => t.ad));
  const gruplar = new Map();
  for (const cmd of client.commands.values()) {
    const canonical = String(cmd.help?.name || "").toLowerCase();
    if (!canonical || KAPSANAN.has(canonical)) continue;
    const kat = KOMUTLAR[canonical]?.kat || "diger";
    if (!gruplar.has(kat)) gruplar.set(kat, []);
    gruplar.get(kat).push(cmd);
  }

  for (const [kat, komutlar] of gruplar) {
    komutlar.sort((a, b) => String(a.help.name).localeCompare(String(b.help.name), "tr"));
    for (let i = 0; i < komutlar.length; i += 25) {
      const parca = komutlar.slice(i, i + 25);
      const parcaNo = Math.floor(i / 25);
      let ad = slug(kat) + (parcaNo ? `-${parcaNo + 1}` : "");
      while (mevcutAdlar.has(ad)) ad = `${ad.slice(0, 28)}-rb`;
      mevcutAdlar.add(ad);

      const b = new SlashCommandBuilder()
        .setName(ad)
        .setDescription(kategoriAciklama(kat, "en"))
        .setDescriptionLocalizations({ tr: kategoriAciklama(kat, "tr") })
        .setDMPermission(false);

      const kullanilan = new Set();
      for (const cmd of parca) {
        const canonical = String(cmd.help.name).toLowerCase();
        let alt = slug(KOMUTLAR[canonical]?.en || canonical);
        while (kullanilan.has(alt)) alt = `${alt.slice(0, 27)}-2`;
        kullanilan.add(alt);

        const trBilgi = komutBilgi("tr", canonical);
        const enBilgi = komutBilgi("en", canonical);
        b.addSubcommand((sc) => {
          sc.setName(alt)
            .setDescription(kisalt(temizAciklama(enBilgi.aciklama) || `Runs the ${canonical} command.`))
            .setDescriptionLocalizations({ tr: kisalt(temizAciklama(trBilgi.aciklama) || `${canonical} komutunu çalıştırır.`) });
          sc.addUserOption((o) => o.setName("kullanici").setDescription("Target user")
            .setDescriptionLocalizations({ tr: "Hedef kullanıcı" }).setRequired(false));
          sc.addRoleOption((o) => o.setName("rol").setDescription("Target role")
            .setDescriptionLocalizations({ tr: "Hedef rol" }).setRequired(false));
          sc.addChannelOption((o) => o.setName("kanal").setDescription("Target channel")
            .setDescriptionLocalizations({ tr: "Hedef kanal" }).setRequired(false));
          sc.addStringOption((o) => o.setName("metin").setDescription("Extra arguments, exactly as after the prefix command")
            .setDescriptionLocalizations({ tr: "Fazladan argümanlar (r!komut ... gibi aynen)" }).setRequired(false));
          return sc;
        });
        ALT_ESLESTIRME.set(`${ad}|${alt}`, { canonical, komut: cmd });
      }
      out.push(b);
    }
  }
  return out;
}

/* ── /profile özel işleyicisi ─────────────────────────────────────── */

async function profilIsle(interaction) {
  const L = ceviri(interaction);
  const hedef = interaction.options.getUser("kullanıcı") || interaction.user;
  const uid = hedef.id;

  /* ai/handler.js'in yazdığı profil kaydı. */
  let p = null;
  try { p = db.fetch(`profil_${uid}`); } catch {}

  const embed = new EmbedBuilder()
    .setAuthor({ name: hedef.username, iconURL: hedef.displayAvatarURL() })
    .setColor(p ? "Blue" : "Grey")
    .setThumbnail(hedef.displayAvatarURL({ size: 256 }))
    .setFooter({ text: "RiseBunny" })
    .setTimestamp();

  if (!p || typeof p !== "object") {
    embed.setDescription(
      L(
        "Bu kullanıcı için kayıtlı profil yok.\nAI sohbette profilinizi kaydettiğinizde burada görünür.",
        "No saved profile for this user.\nSave one through the AI chat and it will appear here."
      )
    );
    return interaction.reply({ embeds: [embed] });
  }

  const alanlar = [];
  const ekle = (ad, deger) => {
    if (deger === undefined || deger === null || deger === "") return;
    alanlar.push({ name: ad, value: String(deger).slice(0, 1024), inline: true });
  };

  ekle(L("İsim", "Name"), p.isim || p.ad || p.name);
  ekle(L("Yaş", "Age"), p.yas || p.yash || p.age);
  ekle(L("Cinsiyet", "Gender"), p.cinsiyet || p.gender);
  ekle(L("Minecraft", "Minecraft"), p.minecraft || p.mc);
  ekle(L("Sunucu", "Server"), p.sunucu || p.server);
  ekle(L("Sürüm", "Version"), p.surum || p.version);
  ekle(L("İşletim Sistemi", "OS"), p.os || p.isletim || p.platform);
  ekle(L("Hile", "Cheat"), p.hile || p.cheat);
  if (p.not || p.notlar || p.notes) {
    alanlar.push({ name: L("Notlar", "Notes"), value: String(p.not || p.notlar || p.notes).slice(0, 1024), inline: false });
  }

  if (alanlar.length) embed.addFields(alanlar.slice(0, 25));
  else embed.setDescription(L("Profil kaydedilmiş ama boş görünüyor.", "A profile exists but appears empty."));

  return interaction.reply({ embeds: [embed] });
}

/* ── Genel işleyici ───────────────────────────────────────────────── */

/**
 * Slash komut çağrısını işler.
 * @returns {Promise<boolean>} işlendiyse true
 */
async function isle(interaction) {
  const t = TANIMLAR.find((x) => x.ad === interaction.commandName);
  if (t) return tanimIsle(interaction, t);
  return genelIsle(interaction);
}

/** Onay kapısı: onay verilmemişse komut çalışmaz. @returns işlenebilir mi */
async function onayKapisi(interaction) {
  try {
    const { hasConsent, t: tr } = require("../dil");
    if (!hasConsent(interaction.user.id)) {
      await interaction.reply({ content: tr(dil(interaction), "onay.gerekli"), ephemeral: true });
      return false;
    }
  } catch {}
  return true;
}

/** Elle tanımlanmış (TANIMLAR) slash komutları. */
async function tanimIsle(interaction, t) {
  if (!(await onayKapisi(interaction))) return true;

  if (t.ozel === "profil") {
    await profilIsle(interaction);
    return true;
  }

  /* Seçenekli komutlarda seçenek değerini argümana çevir. */
  const args = [];
  if (t.secenek) {
    const deger = interaction.options.getString(t.secenek.ad);
    if (deger) args.push(deger);
  }

  await prefixCagir(interaction, t.dosya, args);
  return true;
}

/** Elle tanımlanmış komutların yetki seviyesi (bot.js -> client.elevation ile aynı kural). */
function yetkiSeviyesi(interaction) {
  let lvl = 0;
  try {
    const m = interaction.member;
    if (m.permissions.has(PermissionFlagsBits.ManageMessages)) lvl = 1;
    if (m.permissions.has(PermissionFlagsBits.KickMembers)) lvl = 2;
    if (m.permissions.has(PermissionFlagsBits.BanMembers)) lvl = 3;
    if (m.permissions.has(PermissionFlagsBits.Administrator)) lvl = 4;
    const { SAHIP_ID } = require("../utils");
    if (interaction.user.id === SAHIP_ID) lvl = 5;
  } catch {}
  return lvl;
}

/** Kategoriden üretilen gruplardaki alt komut çağrıları. */
async function genelIsle(interaction) {
  let alt = null;
  try { alt = interaction.options.getSubcommand(false) || null; } catch {}
  if (!alt) return false;

  const es = ALT_ESLESTIRME.get(`${interaction.commandName}|${alt}`);
  if (!es) return false;

  const L = ceviri(interaction);
  const cmd = es.komut || interaction.client.commands.get(es.canonical);
  if (!cmd) {
    await interaction.reply({ content: L("Komut yüklenemedi.", "Command failed to load."), ephemeral: true }).catch(() => {});
    return true;
  }
  if (cmd.conf?.enabled === false) {
    let sahip = false;
    try { const { SAHIP_ID } = require("../utils"); sahip = interaction.user.id === SAHIP_ID; } catch {}
    if (!sahip) {
      await interaction.reply({ content: L(`**${cmd.help.name}** şu anda kapalı!`, `**${cmd.help.name}** is currently disabled!`), ephemeral: true }).catch(() => {});
      return true;
    }
  }
  if (!interaction.guild) {
    await interaction.reply({ content: L("Bu komut yalnızca sunucularda çalışır.", "This command only works in servers."), ephemeral: true }).catch(() => {});
    return true;
  }

  if (!(await onayKapisi(interaction))) return true;

  try {
    const { SAHIP_ID, bakimSebebi } = require("../utils");
    if (interaction.user.id !== SAHIP_ID) {
      const bakim = bakimSebebi();
      if (bakim) {
        await interaction.reply({ content: L(`🔧 Bakım modu: ${bakim}`, `🔧 Maintenance: ${bakim}`), ephemeral: true }).catch(() => {});
        return true;
      }
    }
  } catch {}

  try {
    const k = db.fetch(`karalist_${interaction.user.id}`);
    if (k === "aktif" || k === true) {
      await interaction.reply({ content: L("⛔ Kara listedesin.", "⛔ You are blacklisted."), ephemeral: true }).catch(() => {});
      return true;
    }
  } catch {}

  const gereken = cmd.conf?.permLevel || 0;
  if (gereken > 0) {
    let muaf = false;
    try {
      const { modMuafKomut, isMod } = require("./executor");
      muaf = modMuafKomut(cmd.help.name) && isMod(interaction.user.id);
    } catch {}
    if (!muaf && yetkiSeviyesi(interaction) < gereken) {
      await interaction.reply({ content: L("❌ Bu komut için yetkin yok.", "❌ You don't have permission for this command."), ephemeral: true }).catch(() => {});
      return true;
    }
  }

  const args = [];
  const ek = { canonical: es.canonical, members: [], users: [], roles: [], channels: [] };
  const u = interaction.options.getUser("kullanici");
  if (u) {
    const m = (interaction.options.getMember("kullanici")) || (await interaction.guild.members.fetch(u.id).catch(() => null));
    if (m) ek.members.push(m);
    ek.users.push(u);
    args.push(`<@${u.id}>`);
  }
  const r = interaction.options.getRole("rol");
  if (r) { ek.roles.push(r); args.push(`<@&${r.id}>`); }
  const c = interaction.options.getChannel("kanal");
  if (c) { ek.channels.push(c); args.push(`<#${c.id}>`); }
  const metin = interaction.options.getString("metin");
  if (metin) args.push(...metin.trim().split(/\s+/).filter(Boolean));

  await prefixCagir(interaction, cmd, args, ek);
  return true;
}

/** Bir prefix komutunun slash karşılığı (varsa): "/kategori alt-komut". */
function slashKullanimi(canonical) {
  const c = String(canonical || "").toLowerCase();
  if (TANIM_SLASH[c]) return TANIM_SLASH[c];
  for (const [anahtar, es] of ALT_ESLESTIRME) {
    if (es.canonical !== c) continue;
    const [grup, alt] = anahtar.split("|");
    return `/${grup} ${alt}`;
  }
  return null;
}

/** SLASH_ONLY ile işaretlenmiş komut mu? */
function slashZorunluMu(canonical) {
  return SLASH_ONLY.has(String(canonical || "").toLowerCase());
}

/** Prefix'i hiç olmayan, yalnızca slash olan komut önerisi (örn. profil → /profile). */
function slashOneri(girdi) {
  return SADECE_SLASH.get(String(girdi || "").toLowerCase()) || null;
}

/**
 * Komutları Discord'a kaydeder. Bot her açılışta çağırır; `.set()` eski
 * kayıtların ÜZERİNE yazdığı için stale komutlar kendiliğinden temizlenir.
 */
async function kaydet(client) {
  if (!client?.application) return false;
  try {
    const govde = build(client);
    const sonuc = await client.application.commands.set(govde);
    let altSayi = 0;
    for (const c of sonuc.values()) altSayi += c.options?.length || 0;
    console.log(`[Slash] ${sonuc.size} üst düzey komut (${altSayi} alt komut) kaydedildi: ${[...sonuc.values()].map((c) => "/" + c.name).join(", ")}`);
    return true;
  } catch (e) {
    console.error("[Slash] Kayıt başarısız:", e?.message || e);
    return false;
  }
}

module.exports = {
  TANIMLAR, build, isle, kaydet, prefixCagir,
  slashKullanimi, slashZorunluMu, slashOneri,
};
