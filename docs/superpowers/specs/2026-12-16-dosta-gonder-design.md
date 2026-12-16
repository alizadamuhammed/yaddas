# Dosta göndər, Gələnlər və "Sına" rejimi: dizayn

Tarix: 2026-12-16. İstifadəçi təsdiq etdi: "Bomba kimi, öz əlavənlə birgə düzəld".

## Niyə
İstifadəçi öz qeydlərinə yazdığı faktı konkret bir dosta göndərmək istəyir. Dost onu
qəbul edə (öz qeydlərinə düşür) və ya rədd edə bilməlidir. Lent artıq "Dostlar"
görünüşlü qeydləri bütün dostlara göstərir və "Mənə əlavə et" ilə köçürür. Çatışmayan:
ünvanlı göndərmə, rədd etmə, cavab və göndərənin görəcəyi status.

## Məqsədlər
- Fakt, material və sualı bir və ya bir neçə dosta göndərmək; istəyə görə qısa qeyd (≤300 simvol).
- Bir neçə qeydi birdən göndərmək: filtrdə göstərilənlər (ən çox 50), bir "dəstə" kimi.
- Alan: menyuda "Gələnlər (N)", hər kart üçün Qəbul et / Rədd et, dəstə üçün "Hamısını qəbul et".
- Qəbul edilən: nüsxə, şəkilləri ilə öz fayllarına köçür, mənbə `@ad`, `copiedFrom`.
- Səndə eyni mətnli qeyd varsa kartda "Səndə artıq var" işarəsi.
- Göndərən: "Göndərdiklərim" siyahısı, status: gözləyir / qəbul etdi / rədd etdi; gözləyəni geri çəkmək.
- **Sına** (Claude-un əlavəsi): cavab gizli gedir. Alan əvvəl cavabı açır, "Bilirdim / Bilmədim"
  deyir, nəticə göndərənə görünür. "Bilmədim" deyib qəbul edilən kart dərhal təkrara düşür (`learn: true`).

## Məqsəd olmayanlar
- Çat, şərh, push bildirişi, e-poçt.
- Dost olmayana göndərmə.
- Cavabı serverdə alandan gizlətmək: "Sına" dostlar arası oyundur, cavab API-də görünə bilər.

## Anti-məqsədlər
- Göndərən şəxsi sahələri (öz qeydi, SRS, ulduz, təkrar tarixçəsi) heç vaxt getməməlidir.
- Alan başqasının qeydinə yaza bilməməlidir; göndərən alanın cavabını saxtalaşdıra bilməməlidir.
- Spam: gündəlik limit olmadan göndərmə.

## Yanaşmalar
1. **Yeni `sends` cədvəli, nüsxə (snapshot) ilə** — seçilən. Göndərmə anında ağ siyahıdan keçən
   məlumat saxlanır; göndərən sonra qeydi dəyişsə/silsə də alanınkı qalır. RLS sadədir.
2. Yalnız istinad (owner, id) göndərmək və alan üçün `items`-i açmaq: göndərən qeydi silsə
   göndərmə itir, `items` RLS-i mürəkkəbləşir. Rədd.
3. Lenti filtrləmək ("yalnız X üçün" görünüşü): rədd/status yoxdur, `items` sxemi dəyişir. Rədd.

## Server (`supabase/007_sends.sql`, 006-dan sonra, təkrar işlətmək təhlükəsiz)
- `public.sends`: `id uuid pk`, `sender uuid default auth.uid()`, `recipient uuid`, `batch uuid`,
  `type` (fact/quote/question), `data jsonb`, `message text`, `quiz bool`, `status`
  (pending/accepted/declined), `result` (knew/missed/null), `created_at`, `answered_at`.
  `sender <> recipient`; profillərə `on delete cascade`.
- Insert trigger: `data := items_public_data(data)` (Lentdəki ağ siyahı); `status = pending`,
  `result/answered_at = null`; ölçü limiti; şəkil ≤ 50; `are_friends` yoxlanır; gündə 200
  göndərmə (`send_log`, silmək limiti sıfırlamır); göndərənin 30 gündən köhnə cavablanmış
  sətirləri silinir.
- RLS: oxu — göndərən və alan. Insert — `sender = auth.uid()` və dostdur. Update — yalnız alan,
  trigger yalnız `status` (pending → accepted/declined, bir dəfə), `result` (yalnız quiz,
  null → dəyər, bir dəfə) və `answered_at` (server qoyur) dəyişməyə icazə verir.
  Delete — göndərən öz sətirlərini (geri çəkmə/təmizləmə), alan cavablanmışları.
- Dostluq silinəndə aradakı gözləyən göndərmələr silinir.
- Storage: alan, ona gözləyən göndərmənin `data.images`-də olan `<sender>/images/<ad>` faylını oxuya bilir
  (`can_read_sent_image`, security invoker, `sends` RLS-indən keçir).

## Sayt
- Yeni `site/sends.js`. Lentdəki `sharedRecord` və köçürmə məntiqi təkrar istifadə olunur
  (köçürmə funksiyası ortaq edilir).
- Göndərmədən əvvəl şəkillər Storage-ə yüklənir (`cloudUploadFiles`).
- "Dosta göndər": qeydin baxış pəncərəsində (fakt, material, sual) və filtr pəncərəsində
  "Göstərilənləri göndər (N)".
- Göndər pəncərəsi: dostların siyahısı (checkbox), qeyd sahəsi, "Sına kimi göndər" (cavabı
  olan fakt və suallar üçün).
- "Gələnlər" pəncərəsi: iki bölmə, Gələnlər və Göndərdiklərim. Menyu nişanı gözləyən gələnlərin sayıdır.
- Sınaqda fakt `maskAnswer` ilə göstərilir (təkrarda olduğu kimi), sualda cavab gizlənir.

## Yoxlama
- SQL: `supabase/test/80_sends_test.sql`, `run.sh`-a əlavə (WSL Ubuntu-da PostgreSQL 16).
- Brauzer: `tests/sends.test.js`, saxta Supabase-ə `sends` marşrutu (`tests/helpers.js`).

## Qurucuya qalan
Pəncərələrin görünüşü mövcud Lent/Dostlar üslubunda; mətnlər Azərbaycanca; SW versiyası artırılır.
