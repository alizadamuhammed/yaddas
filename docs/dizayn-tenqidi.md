# Dizayn tənqidi (usta-tenqidci, 2026-12-16)

Bütün sayt yoxlanılıb: mobil (375x812) və desktop ölçüdə, işıqlı və qaranlıq rejimdə. `site/style.css` tam oxunub. Daxil olmuş istifadəçinin ekranları (Dostlar, Lent, Profil) və kart paketi ekranı yoxlanılmayıb.

## Ümumi hökm
- Rəng palitrası səliqəlidir: krem fon, bir mavi accent, düşünülmüş qaranlıq rejim. Konsolda xəta yoxdur.
- Amma sayt "AI görünüşündən" xilas olmayıb. Buna səbəb olanlar:
  - hər yerdə emoji-ikonlar;
  - mavi gradient hero;
  - sol tərəfi rəngli xəttli kartlar;
  - şüşə effektli (glass) alt nav;
  - Tinder üslubunda möhürlər;
  - 🎉/👍 tərifləri.
- Dizayn sistemi yoxdur:
  - 30-dan çox şrift ölçüsü və 13 radius dəyəri;
  - onlarla kodda yazılmış rəng;
  - `:focus-visible` və `prefers-reduced-motion` yoxdur;
  - toxunma hədəfləri 40px-dir.

## Prioritet düzəlişlər
1. **İkonlar.**
   - Bütün emoji-ikonları bir SVG ikon dəsti ilə əvəz et: nav, menyu, başlıqlar, düymələr. İkonlar 1.5px xəttlə, `currentColor` rəngində olsun.
   - Nav ikonlarındakı `filter: grayscale(1)`-i sil (style.css:130). Qaranlıq rejimdə ❓ ikonu görünmür.
2. **Əlçatanlıq.**
   - Ümumi `:focus-visible` qaydası əlavə et.
   - `@media (prefers-reduced-motion: reduce)` bloku əlavə et.
   - Toxunma hədəfləri 44px olsun. Hazırda `.chip`, `.seg`, `.icon-btn`, `button.small` 40px-dir, `.tag` 32px-dir, `.draft-img .remove` 24px-dir.
   - Gizli fayl inputu ilə işləyən `label`-ları `button` et (index.html:126, :188). Hazırda klaviatura ilə onlara çatmaq olmur.
3. **Tokenlər.**
   - Şrift şkalası 6 addımlıq olsun (12/14/16/20/24/32).
   - Radius 3 dəyər olsun: `--r-sm:8px`, `--r-md:12px`, `--r-pill:999px`.
   - Kodda yazılmış hex-ləri dəyişənlərə çıxar. Nümunələr: `#fff`×19, `#111`×5, `#7a4fa0`, `#2e9d57`, `#234a70`, `#fff4d6`/`#5c4400`.
   - `--xemse` üçün qaranlıq rejim variantı lazımdır. Hazırda `#7a4fa0` tünd fonda təxminən 2.4:1 kontrastdadır.
   - Təkrarlanan qaydaları birləşdir: `.pick-nav`, `.acc-pill`, `#tag-cloud`, `.menu-item .mi`, `#pick-list`, `#pick-dialog`, `.card`.
   - `!important`-ları təmizlə: 172, 438, 537, 728.
   - `--nav-h` istifadə olunur, amma heç yerdə təyin olunmayıb.
4. **"Bu gün" ekranı.**
   - Gradient hero-nu düz karta çevir. Fon `var(--card)`, rəqəm `var(--accent)` olsun.
   - Təkrar bitəndə iri rəqəmi gizlət. Hazırda "2" yazılıb, altında isə "hamısı təkrarlanıb".
   - Boş vəziyyətdə 0/0/0/0 statistikasını gizlət.
   - "Fakt əlavə et" üçün 3 ayrı giriş var, birini saxla.
   - "Kart paketi aç"-ı yeni istifadəçinin kartından çıxar. Hazırda birbaşa JSON fayl seçicisini açır.
   - Qaranlıq rejimdə hero-dakı ağ düyməni (`#fff`) `var(--card)` + `var(--accent)` ilə əvəz et.
5. **Təkrar ekranı.**
   - Mobildə seg idarəsi qırılır: "Bilmədiklərim" ikinci sətrə düşür (style.css:500, `flex-wrap: wrap`).
   - 6 ayar blokunu qatlanan "Ayarlar" bölməsinə yığ, "Başla" düyməsi yuxarıda olsun.
   - Söndürülmüş düymə mesaj kimi işlənir (review.js:442), onu mətnə çevir.
   - "BİLİRDİM ✓" möhürlərini və 🎉/👍/💪 təriflərini sil (review.js:525).
   - `confirm()`/`alert()`-i (19+13) saytın sheet dialoqları ilə əvəz et.

## Digər tapıntılar
- **Sheet-lər:** sheet açıq ikən arxadakı səhifə sürüşür. Dialog açılanda `body`-yə `overflow:hidden` ver.
- **Alt nav:** `backdrop-filter: blur(14px)` glass effektidir (style.css:122). Düz fon və üst xətt kifayətdir.
- **Kartlar:** `.item.tinted`-dəki 4px rəngli sol xətt tipik "AI kart" görünüşüdür (style.css:210).
- **`.item`:** sağdan 44px padding alır (style.css:217), 375px-də mətn tez qırılır.
- **"↻ təkrarlanmalı":** `--danger` qırmızısındadır (app.js:451), normal vəziyyət xəta kimi görünür.
- **Siyahıların boş vəziyyəti:** bircə boz cümlədir, mətnlər bir-birindən fərqlidir, toolbar isə yenə də görünür.
- **Fakt formu:**
  - 9 sahə qrupsuz düzülüb, "Yadda saxla" düyməsi yalnız ən aşağıdadır.
  - Əlavə sahələr `<details>`-ə yığılsın, düymələr aşağıda sticky olsun.
  - "Vacib" checkbox-u təxminən 13px-dir.
- **Menyu:**
  - 7 eyni plitə var, qrup yoxdur.
  - Çıxış etmiş istifadəçiyə "GitHub ilə dostlar (köhnə üsul)" göstərilir.
- **Ayarlar:** ilk görünən GitHub token formasıdır, ingiliscə jarqonla yazılıb. Onu "Köhnə sinxronizasiya" kimi qatlanan bölməyə köçür.
- **Başlıq:** "Bu cihazda" həbi köhnə GitHub token pəncərəsini açır (index.html:21).
- **Qeydiyyat:** parol üçün "ən azı 8 simvol" ipucu yoxdur (account.js:210).
- **Şrift:** saytın tipoqrafik kimliyi yoxdur. Yalnız `system-ui` işlənir, `.h-big` isə 800 çəkidədir.
