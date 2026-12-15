# Yaddaş dəftəri

İntellektual oyunlar üçün şəxsi qeyd dəftəri:

- **Faktlar**: yadda saxlamaq istədiyiniz faktlar, mənbə və teqlərlə.
- **Sual materialı**: kitablardan və başqa mənbələrdən cümlələr və parçalar. Müəllif, səhifə, sual ideyası yazmaq və "sualda istifadə olunub" işarəsi qoymaq olur.
- Axtarış mətndə, mənbədə, qeyddə və teqlərdə işləyir. Azərbaycan hərflərinə həssas deyil: `seher` yazsanız, `şəhər` də tapılır.
- Teqə klikləyəndə siyahı həmin teqə görə süzülür. Bir neçə teq seçəndə hamısı olan qeydlər qalır.
- Qısayollar: `/` axtarış, `n` yeni qeyd, `Ctrl+Enter` yadda saxla.

## Məlumatlar harada saxlanılır

Qeydlər əvvəlcə brauzerin öz yaddaşında saxlanılır, ona görə internet olmasa da işləyir.

**Sinxronizasiya:** telefon və kompüterdə eyni qeydləri görmək üçün qeydlər sizin ayrıca **private** GitHub reponuzda `data.json` faylında saxlanılır.
Bu sayt public repoda olsa da, qeydləriniz o private repodadır və başqaları onları görmür.

Qurmaq üçün:
1. Yeni **private** repo yaradın, məsələn `yaddas-data`. Yaradanda "Add a README file" seçin.
2. Token yaradın: GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token.
   - Repository access: **Only select repositories** → `yaddas-data`
   - Permissions → Repository permissions → **Contents: Read and write**
   - Expiration: istədiyiniz müddət. Müddət bitəndə yeni token yaradıb saytda yeniləyirsiniz.
3. Saytda yuxarı sağdakı **"Sinxron deyil"** düyməsinə basın, repo adını və tokeni yazın.
4. Eyni addımı digər cihazda da edin, eyni token işləyir.

Proqram açılanda, ona qayıdanda və hər dəyişiklikdən 1–2 saniyə sonra öz-özünə sinxronlaşır.
Sildiyiniz qeyd digər cihazdan da silinir. `data.json`-un tarixçəsi GitHub-da qalır, yəni hər dəyişikliyin köhnə versiyasına qayıtmaq olar.

**Yedəklə / Yedəkdən bərpa et** düymələri JSON faylı ilə əl ilə yedək üçündür.

## Telefona proqram kimi qoymaq

- **iPhone (Safari):** Paylaş düyməsi → **Add to Home Screen**.
- **Android (Chrome):** ⋮ menyusu → **Add to Home screen / Install app**.

Ana ekrandan ayrıca proqram kimi açılır və internetsiz də işləyir.

## Deploy

`site/` qovluğu GitHub Pages-də yayımlanır. `main` budağına hər push-da `.github/workflows/deploy.yml` saytı avtomatik yeniləyir.
Bir dəfəlik ayar: **Settings → Pages → Source: GitHub Actions**.
