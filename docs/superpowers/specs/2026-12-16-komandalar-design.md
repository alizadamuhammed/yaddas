# Komandalar: dizayn

Tarix: 2026-12-16. İstifadəçi təsdiq etdi: "belə et, öz əlavələrini də əlavə et". Bir oyunçu bir neçə komandada ola bilər.

## Niyə
İntellektual oyun komandaları (NHN, Xəmsə, Brain Ring) birgə fakt və sual bazası saxlamaq, sualları
kimin oynadığını görmək istəyir. Komanda açmaq yalnız sayt sahibinin (`@muha`) təsdiqi ilə olur.

## Məqsədlər
- **Komanda sorğusu:** istifadəçi komanda adı yazıb sorğu göndərir (gündə ən çox 3). Yalnız admin
  (`muha`) "Komanda sorğuları" siyahısını görür, təsdiq və ya rədd edir. Təsdiq olunanda komanda dərhal
  yaranır, sorğu göndərən **kapitan** olur.
- **Admin:** istifadəçi adına yox, `auth.users` id-sinə bağlıdır (ad dəyişə bilər). SQL faylı
  `profiles.username = 'muha'` ilə id-ni bir dəfə tapıb `app_admins` cədvəlinə yazır. İcazə yalnız serverdə yoxlanır.
- **Üzvlər:** kapitan istifadəçi adı ilə axtarıb dəvət edir (mövcud axtarış). Dəvət olunan qəbul və ya rədd edir,
  razılığı olmadan heç kim salınmır. Kapitan üzvü çıxarır, üzv özü çıxır. Ən çox 30 üzv. Bir oyunçu bir neçə komandada.
- **Komanda səhifəsi:** iki bölmə, Faktlar və Suallar. Bu suallar ana səhifədəki suallardan ayrıdır.
- **Faktlar:**
  - Hər üzv fakt əlavə edir; "öz faktlarıma da yaz" seçimi.
  - Öz faktından komandaya göndərmək (baxış pəncərəsində "Komandaya göndər").
  - Hər kartda müəllif: "@ramazan".
  - "Mənə əlavə et": şəkilləri ilə şəxsi nüsxə (`copyShared`, `site/feed.js`).
  - Qarışdır, sırala, cavabı aç/bağla, bizim faktlar siyahısı kimi.
  - Müəllif öz faktını redaktə və silə bilir, kapitan istənilən faktı silə bilir.
- **Suallar:**
  - NHN, Xəmsə və s. (mövcud sual formatı); qarışdır yoxdur.
  - "Oynadım": hər üzv öz işarəsini qoyur və götürür; hamı görür "Oynayıb: Kərim, Ramazan".
- **Claude-un əlavələri (təsdiqlənib):**
  - "Oynamadıqlarım" filtri suallarda.
  - Müəllifə görə filtr faktlarda.
  - Komandada yeni fakt/sual olanda menyuda "Yeni" nişanı (Lentdəki kimi, cihazda "görülüb" vaxtı).
- Üzv çıxanda onun faktları və sualları komandada qalır.

## Məqsəd olmayanlar
Çat, şərh, komanda reytinqi, push bildirişi, admin üçün ayrıca panel sayt (menyuda bölmə kifayətdir).

## Anti-məqsədlər
- Admin icazəsi saytda düymə gizlətməklə "qorunmamalıdır": RLS və triggerlər.
- Üzv olmayan komanda məlumatını (fakt, sual, üzv siyahısı) görməməlidir.
- Şəxsi sahələr (öz qeydi, SRS, ulduz, təkrar tarixçəsi) komandaya getməməlidir: `items_public_data` ağ siyahısı.

## Yanaşma
Ayrı cədvəllər, `items`-ə toxunulmur (`items` yalnız sahibinindir, RLS sadə qalır).
`supabase/008_teams.sql` (007-dən sonra, təkrar işlətmək təhlükəsiz):
- `app_admins(user_id)`; `is_admin()` security definer.
- `team_requests(id, requester, name, status pending/approved/declined, created_at, decided_at)`;
  insert: özü adına, gündə 3, gözləyən ən çox 1; update yalnız admin; təsdiq trigger-i `teams` sətri və kapitan üzvlüyü yaradır.
- `teams(id, name, captain, created_at)`; `team_members(team_id, user_id, role captain/member, status invited/active, invited_by, created_at)`;
  `is_team_member(team)` security definer.
- `team_items(id uuid, team_id, author, type fact/question, data jsonb (items_public_data ilə təmizlənir), created_at, updated_at, deleted)`.
- `team_plays(team_id, item_id, user_id, at)`: "Oynadım", hər kəs yalnız özününkünü yazır/silir.
- Storage: üzv komanda qeydinin `data.images`-dəki şəkli oxuya bilir (`can_read_team_image`, 007-dəki kimi).
  Komandaya əlavə edərkən şəkillər əvvəl müəllifin Storage-inə yüklənir (`cloudUploadFiles`).
- Limitlər: komanda başına ən çox 5000 qeyd; gündə üzv başına 300 yeni qeyd.

## Sayt
- Yeni `site/teams.js` (skript sırası `index.html`-də, `sw.js` precache, `CACHE` artırılır).
- Menyu: "Komandalar" (siyahı, dəvətlər, "Komanda aç"); admin üçün "Komanda sorğuları".
- Komanda pəncərəsi: Faktlar | Suallar | Üzvlər.
- Fakt kartları `renderItem` üslubunda; sual redaktoru mövcud sual formasından istifadə edir (team rejimi).

## Yoxlama
- SQL: `supabase/test/90_teams_test.sql` + `run.sh`. Hamısı yoxlanır: admin olmayan təsdiq edə bilmir,
  üzv olmayan oxuya bilmir, dəvətsiz üzvlük yoxdur, başqasının "Oynadım"-ını yazmaq olmur, kapitan silə bilir, limitlər işləyir.
- Brauzer: `tests/teams.test.js`, saxta Supabase-ə marşrutlar (`tests/helpers.js`).

## İş qaydası
Ayrı qolda işlə, `main`-ə push etmə: `main` saytı dərhal yeniləyir və 008 real bazada hələ işlədilməyib.
Bitəndə qolu push et; istifadəçi 008-i SQL Editor-da işlədəndən sonra birləşdirilir.
