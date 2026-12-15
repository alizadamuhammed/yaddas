# Yaddaş dəftəri

İntellektual oyunlar üçün şəxsi qeyd dəftəri:

- **Faktlar**: yadda saxlamaq istədiyiniz faktlar, mənbə və teqlərlə.
- **Sual materialı**: kitablardan və başqa mənbələrdən cümlələr və parçalar. Müəllif, səhifə, sual ideyası yazmaq və "sualda istifadə olunub" işarəsi qoymaq olur.
- Axtarış mətndə, mənbədə, qeyddə və teqlərdə işləyir. Azərbaycan hərflərinə həssas deyil: `seher` yazsanız, `şəhər` də tapılır.
- Teqə klikləyəndə siyahı həmin teqə görə süzülür. Bir neçə teq seçəndə hamısı olan qeydlər qalır.
- Qısayollar: `/` axtarış, `n` yeni qeyd, `Ctrl+Enter` yadda saxla.

## Məlumatlar harada saxlanılır

Hamısı brauzerin daxili yaddaşında (`localStorage`) saxlanılır, GitHub-a göndərilmir. Repo public olsa da qeydləriniz görünmür.
Bunun mənası: başqa brauzer və ya cihazda qeydlər görünmür, brauzer məlumatlarını silsəniz qeydlər də gedir.
Ona görə **“Yedəklə”** düyməsi ilə vaxtaşırı JSON faylı yükləyin. **“Yedəkdən bərpa et”** həmin faylı geri yükləyir və mövcud qeydlərlə birləşdirir.

## Deploy

`site/` qovluğu GitHub Pages-də yayımlanır. `main` budağına hər push-da `.github/workflows/deploy.yml` saytı avtomatik yeniləyir.
Bir dəfəlik ayar: **Settings → Pages → Source: GitHub Actions**.
