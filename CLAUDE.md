# Yaddaş dəftəri: Claude üçün qeydlər

## Ünsiyyət
- İstifadəçi ilə həmişə **Azərbaycanca** danış.
- Tokenləri, açarları və parolları **heç vaxt çatda istəmə və yazma**. Server açarları mühitin gizli ayarlarına (network secrets) yazılır.
- `service_role` / `sb_secret_` açarı heç vaxt sayta və repoya düşməməlidir.
- İstifadəçinin şəxsi faktları və kartları bu **açıq** repoya düşmür.

## Nədir
İntellektual oyunlar (NHN, Xəmsə, Brain Ring) üçün PWA: faktlar, materiallar, suallar, aralıqlı təkrar, kart paketləri, dostlar, lent.
- Build addımı yoxdur: vanilla JS, `site/` qovluğu birbaşa yayımlanır.
- Skriptlər ortaq qlobal dəyişənlərlə işləyir; yükləmə sırası `site/index.html`-dədir.

## Harada işləyir
- **Sayt:** https://yaddas.pages.dev. Cloudflare Pages `main` qolunun `site/` qovluğunu yayımlayır, build əmri yoxdur.
- **Köhnə ünvan:** https://alizadamuhammed.github.io/yaddas/. `.github/workflows/deploy.yml` oraya yalnız `redirect/` qovluğunu yayımlayır: `yaddas.pages.dev`-ə yönləndirmə və köhnə service worker-i silən `sw.js`.
- **Backend:** Supabase layihəsi `lqugnykkxpnsjvcyzfdx`, region `eu-west-2`.
  - `site/config.js` faylında yalnız URL və publishable açar var (açıq olmaq üçündür).
  - Auth: e-poçt təsdiqi açıqdır, minimum parol 8 simvoldur. Site URL `https://yaddas.pages.dev`.
- **SQL:** `supabase/001`…`006` sıra ilə işlədilib; `007_sends.sql` (dosta göndər) 006-dan sonra, `008_teams.sql` (komandalar) 007-dən sonra, `009_admin_teams.sql` (admin bütün komandalara baxır) 008-dən sonra, `010_admin_profiles.sql` (admin "Profillər": hamının faktları, yalnız oxumaq) 009-dan sonra işlədilməlidir, `011_no_duplicates.sql` (eyni fakt komandada və dosta göndərişdə bir dəfə) 010-dan sonra işlədilməlidir. 006 artıq işlədildiyi üçün 002, 003 və 005 yenidən işlədilsə özləri dayanır.
  - 008 admini `profiles.username = 'muha'`-nın id-si ilə `app_admins`-ə yazır; admin hüququ yalnız serverdə (RLS, trigger) yoxlanır.
  - ⛔ `supabase/test/` qovluğundakı faylları **real bazada heç vaxt işlətmə**: RLS-i sındırır və məlumatı silir.
- **Köhnə məlumat:** qeydlər artıq Supabase hesablarındadır; saytda GitHub sinxronu və "GitHub ilə dostlar" yoxdur. Köhnə GitHub data reposu `yaddas-data` yalnız arxivdir. Köhnə versiya `kohne-app` qolundadır.

## Yaddaş açarları
- Cihazdakı məlumat `yaddas-online.*` prefiksi ilə saxlanır:
  - IndexedDB: `yaddas-online-data`, `yaddas-online-images`;
  - service worker keşi: `yaddas-online-vN`.
- `site/sw.js`-dəki `CACHE` versiyasını **hər dəyişiklikdə artır**.

## Testlər
```bash
node --test --test-concurrency=1 tests/*.test.js
```
```bash
bash supabase/test/run.sh
```
- Birinci əmr brauzer testləridir (Playwright + Chromium). İkinci əmr yerli PostgreSQL 16 ilə RLS və hücum testlərini işlədir.
- Testlər paralel işləyəndə qeyri-sabitdir, ona görə `--test-concurrency=1` istifadə et.

## Qərarlar və tarixçə
- `docs/gece-plani.md`: mərhələlər.
- `docs/muzakire.md`: qəbul olunmuş qərarlar (SRS birləşməsi, `maskAnswer` qaydaları, "moved" modeli və s.).
- `docs/seher-xulase.md`: quraşdırma addımları və risklər.
- `docs/sessiya-tarixcesi.md`: bulud sessiyasında görülən işlər, hazırkı vəziyyət və gözləyən işlər. **Yeni sessiyada bunu oxu.**

## Kart qaydaları (paket hazırlayanda)
- Bir kartda bir fakt. Bir mövzuya ən çox 2 kart.
- Çox məşhur faktlar, proses xronikaları, mif kartları, ikinci dərəcəli lətifələr və məişət detalları **olmasın**.
- Üstünlük ver:
  - ad və terminlərin mənşəyinə;
  - orijinal adlara;
  - "çəngəli" olan az tanınan şəxslərə;
  - gözlənilməz bağlantılara.
- Şəxs ədəbiyyatçıdırsa, məşhur kitablarını da əlavə et.
- Şəkil yalnız lazım olanda olsun: rəsm əsərləri və s.

## Commit
Mesajlar Azərbaycanca. `main`-ə push saytı dərhal yeniləyir, ona görə əvvəl testləri işlət.
