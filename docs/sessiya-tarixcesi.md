# Bulud sessiyasının tarixçəsi (yeni sessiya üçün)

Bu fayl bulud sessiyasında görülən işləri yeni Claude sessiyasına ötürmək üçündür. Əvvəlcə `CLAUDE.md`-ni oxu, sonra bunu.

## Görülən işlər (xronoloji)
1. **Gecə işi.** Agentlər yeni versiyanı (əvvəl ayrıca repo idi: `yaddas-online`, `gece-isi` qolu) tənqid etdilər, analiz etdilər və düzəltdilər.
   - Bütün brauzer testləri keçdi.
   - Ətraflı xülasə: `docs/seher-xulase.md`.
2. **Köçürmə.** Yeni versiya `yaddas` reposunun `main` qoluna köçürüldü.
   - Köhnə tətbiq `kohne-app` qolunda saxlanır. Lazım olsa geri qayıtmaq olar.
   - Köhnə tətbiqin cihazdakı məlumatına toxunulmur, çünki yenisi `yaddas-online.*` açarlarından istifadə edir.
3. **Pulsuz deploy.**
   - Sayt: Cloudflare Pages, https://yaddas.pages.dev (`site/` qovluğu, build yoxdur).
   - Backend: Supabase, layihə `lqugnykkxpnsjvcyzfdx` (eu-west-2). SQL fayllarından `001`…`006` işlədilib.
   - Auth ayarları:
     - e-poçt təsdiqi açıqdır;
     - minimum parol 8 simvoldur;
     - Site URL `https://yaddas.pages.dev`;
     - Redirect: `https://yaddas.pages.dev/**` və `https://alizadamuhammed.github.io/yaddas/**`.
   - `site/config.js`-də yalnız publishable açar var.
4. **Supabase Management API.** Bulud mühitinə şəxsi token (PAT) gizli ayar kimi verilib. Token heç vaxt çatda yazılmayıb.
   - Lokal sessiyada belə token yoxdur. Lazım olsa, istifadəçi onu öz kompüterində mühit dəyişəni kimi qoymalıdır, çata yazmamalıdır.
5. **Pluginlər.** superpowers quruldu. caveman, claude-mem və freellmapi üçün izahat verildi: bunlar lokal işləyir.
6. **Kompüterə köçürmə.**
   - `CLAUDE.md` yazıldı.
   - Şəxsi kart faylları istifadəçiyə ayrıca fayl kimi göndərildi; repoda yoxdur.
7. **GitHub yolu saytdan silindi** (sahibin qərarı: hamı qeydlərini hesablara köçürüb).
   - "GitHub sinxronu" (`site/sync.js`-in şəbəkə hissəsi, repo/token forması) və "GitHub ilə dostlar" (`site/friends.js`) silindi.
   - Status düyməsi (`#btn-sync`) yalnız hesabın sinxronunu və cihazın yaddaş xətasını göstərir. Hesabsız "Bu cihazda" yazır və toxunanda hesaba giriş açılır.
   - Hesabsız qeydlərin hesaba köçürülməsi qalır (GitHub hissəsi olmadan).
   - Açılışda köhnə GitHub ayarları cihazdan silinir: `yaddas-online[.u.<uid>].sync`, `.sync.last`, `.friends` (localStorage) və `yaddas-online.moved` (IndexedDB).
   - SW `yaddas-online-v22`.

## Hazırkı vəziyyət
- Supabase-də 1 istifadəçi var (sahib), e-poçtu təsdiqlənib.
- Sahibin dediyinə görə hamı qeydlərini Supabase hesablarına köçürüb. Saytda GitHub sinxronu artıq yoxdur, ona görə köhnə köçürmə yolu (GitHub → hesabsız rejim → hesab) işləmir.
  - `yaddas-data` reposu yalnız köhnə arxiv kimi qalır.
- Dostlar hesablarını **özləri** açır (yaddas.pages.dev → qeydiyyat).
  - Claude başqaları üçün parol təyin etmir və onların tokenlərini qəbul etmir.

## Gözləyən işlər
- [ ] `supabase/007_sends.sql`-i real bazada SQL Editor-da işlət (dosta göndər, Gələnlər, Sına). Sayt kodu `sends.js`-dədir, dizayn: `docs/superpowers/specs/2026-12-16-dosta-gonder-design.md`.
- [ ] İstifadəçinin məlumatı hesaba köçəndən sonra Supabase-də `items` sayını yoxla.
- [x] Köhnə "GitHub sinxron" və "GitHub ilə dostlar" üsullarını sil (yuxarıda 7-ci bənd).
- [x] GitHub Pages: köhnə ünvan `redirect/` ilə `yaddas.pages.dev`-ə yönləndirilir (köhnə service worker özünü silir).
- [ ] İstəyə bağlı:
  - öz SMTP (məs. Resend), Supabase-in pulsuz poçt limiti azdır;
  - gecəlik DB ehtiyat nüsxəsi.
- [ ] İstifadəçinin cavab verməli olduğu suallar:
  - "Təkrar sualı" (`prompt`) dostlarla paylaşılsınmı?
  - Dostun `note` sahəsi kopyalansınmı?
  - Paylaşım qeydi (shareNote) üçün UI və maksimum uzunluq nə olsun?

## Təhlükəsizlik qaydaları (dəyişməz)
- Token, açar və parollar çatda istənmir və yazılmır.
- `service_role` / `sb_secret_` açarı və DB parolu heç yerə yazılmır.
- `supabase/test/*` fayllarını real bazada işlətmə.
- Şəxsi faktlar və kartlar açıq repoya düşmür.
